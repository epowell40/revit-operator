import { lstat, opendir, readdir, readFile, mkdtemp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";

const testDirectory = path.join("dist", "test");
const args = process.argv.slice(2);
const jobOptions = args.filter((value) => value.startsWith("--jobs="));
if (jobOptions.length > 1) throw new Error("Specify --jobs only once.");
const jobs = jobOptions.length ? Number(jobOptions[0].slice("--jobs=".length)) : 1;
if (!Number.isInteger(jobs) || jobs < 1 || jobs > 8) throw new Error("--jobs must be an integer from 1 to 8.");
const frontierOptions = args.filter(value => value.startsWith("--frontier-manifest="));
if (frontierOptions.length > 1) throw new Error("Specify --frontier-manifest only once.");
const selected = args.filter((value) => !value.startsWith("--jobs=") && !value.startsWith("--frontier-manifest="));
if (frontierOptions.length && selected.length) throw new Error("Do not combine --frontier-manifest with individual test files.");
if (frontierOptions.length) {
  const manifestPath = frontierOptions[0].slice("--frontier-manifest=".length);
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (manifest.schema !== "revit-operator.release-frontier/v1" || !Array.isArray(manifest.backend_tests)) {
    throw new Error("Invalid release-frontier manifest.");
  }
  for (const name of manifest.backend_tests) {
    if (typeof name !== "string" || !/^[a-zA-Z0-9._-]+\.test\.ts$/.test(name)) {
      throw new Error("Invalid release-frontier backend test name.");
    }
    selected.push(path.join(testDirectory, name.replace(/\.ts$/, ".js")));
  }
}
const files = selected.length ? selected : (await readdir(testDirectory))
  .filter((name) => name.endsWith(".test.js"))
  .sort()
  .map((name) => path.join(testDirectory, name));

for (const file of files) {
  const relative = path.relative(path.resolve(testDirectory), path.resolve(file));
  if (relative.startsWith("..") || path.isAbsolute(relative) || !relative.endsWith(".test.js")) {
    throw new Error(`Expected a compiled test beneath ${testDirectory}: ${file}`);
  }
}

if (files.length === 0) {
  console.error(`No compiled test files found in ${testDirectory}. Run npm run build first.`);
  process.exit(1);
}

const tempParent = path.resolve(os.tmpdir());
const batchRoot = await mkdtemp(path.join(tempParent, "operator-test-batch-"));
const original = await lstat(batchRoot, { bigint: true });
// A workstation's .env.local can enable a real provider and V2. Tests start
// from the legacy baseline; fixtures opt into their intended provider/kernel
// explicitly. Never launch a real model merely to warm an HTTP test server.
const baselineEnv = { ...process.env, OPERATOR_BRAIN: "rule", OPERATOR_ASSIGNMENT_KERNEL_V2: "0" };
// Many fixtures (and subprocesses) allocate through os.tmpdir() independently
// of OPERATOR_WORKSPACE_ROOT. Keep them in this batch's cleanup boundary too.
async function testEnvironment(workspaceRoot) {
  const scratch = path.join(workspaceRoot, "tmp");
  await mkdir(scratch);
  return { ...baselineEnv, OPERATOR_WORKSPACE_ROOT: workspaceRoot, TMPDIR: scratch, TMP: scratch, TEMP: scratch };
}

// Estimate retained logical bytes only on failure. Avoid following fixture
// symlinks/junctions or spending unbounded time measuring a broken run.
async function reportRetainedWorkspace() {
  let entries = 0, bytes = 0, partial = false;
  const pending = [batchRoot];
  while (pending.length && !partial) {
    try {
      for await (const entry of await opendir(pending.pop())) {
        if (++entries > 50_000) { partial = true; break; }
        const file = path.join(entry.parentPath, entry.name);
        if (entry.isDirectory()) pending.push(file);
        else if (entry.isFile()) bytes += (await lstat(file)).size;
      }
    } catch { partial = true; }
  }
  console.error(`Failed test workspace retained: ${batchRoot}`);
  console.error(`TEST_SCRATCH logical_bytes=${bytes} partial=${partial}`);
}

let code;
if (jobs === 1) {
  const result = spawnSync(process.execPath, ["--test", "--test-concurrency=1", ...files], {
    stdio: "inherit",
    env: await testEnvironment(batchRoot)
  });
  code = result.status ?? 1;
} else {
  // Node isolates test files in processes, but the Operator also writes into
  // OPERATOR_WORKSPACE_ROOT. Give each file a different root before allowing
  // bounded parallel execution; a shared test database would make this unsafe.
  let next = 0;
  let failures = 0;
  async function runFile(file, index) {
    const workspaceRoot = path.join(batchRoot, String(index).padStart(4, "0"));
    await mkdir(workspaceRoot);
    const env = await testEnvironment(workspaceRoot);
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, ["--test", file], {
        env,
        stdio: ["ignore", "pipe", "pipe"]
      });
      let output = "";
      let settled = false;
      child.stdout.on("data", (chunk) => { output += chunk; });
      child.stderr.on("data", (chunk) => { output += chunk; });
      child.on("error", (error) => {
        if (settled) return;
        settled = true;
        process.stderr.write(`TEST_FILE_FAILED ${file}: ${error.message}\n`);
        resolve(1);
      });
      child.on("close", (status) => {
        if (settled) return;
        settled = true;
        process.stdout.write(`\n== TEST_FILE ${file} ==\n${output}`);
        resolve(status ?? 1);
      });
    });
  }
  await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, async () => {
    while (next < files.length) {
      const index = next++;
      if (await runFile(files[index], index) !== 0) failures++;
    }
  }));
  code = failures ? 1 : 0;
  process.stdout.write(`\nTEST_BATCH files=${files.length} jobs=${jobs} failures=${failures}\n`);
}
const current = await lstat(batchRoot, { bigint: true });
if (path.dirname(batchRoot) !== tempParent || !/^operator-test-batch-[a-zA-Z0-9]{6}$/.test(path.basename(batchRoot)) ||
    !current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino) {
  throw new Error("Refusing cleanup outside the owned test workspace.");
}
if (code === 0) await rm(batchRoot, { recursive: true, force: true, maxRetries: 3 });
else await reportRetainedWorkspace();
process.exit(code);
