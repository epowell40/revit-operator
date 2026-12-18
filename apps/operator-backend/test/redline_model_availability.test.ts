import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildRedlineModelAvailabilityReport } from "../src/benchmark/redline_model_availability.js";

test("model discovery starts with discipline terms and honors a supplied search", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "availability-"));
  const files = ["Alpha_Mechanical.rvt", "Beta_Mechanical.rvt", "Other-ZX715.rvt", "Other-ZX715.txt"];
  try {
    for (const file of files) fs.writeFileSync(path.join(root, file), "", { flag: "wx" });
    const report = buildRedlineModelAvailabilityReport({ roots: [root] });
    assert.deepEqual(report.patterns, ["Mechanical", "Mech", "Plumb"]);
    const mechanical = report.matches.filter(m => m.file_name.endsWith("_Mechanical.rvt"));
    assert.equal(mechanical.length, 2);
    assert.equal(mechanical[0].score, mechanical[1].score);
    const custom = buildRedlineModelAvailabilityReport({ roots: [root], patterns: ["other-zx715"] });
    assert.deepEqual(custom.matches.map(m => m.file_name), ["Other-ZX715.rvt"]);
  } finally {
    for (const file of files) fs.rmSync(path.join(root, file), { force: true });
    fs.rmdirSync(root);
  }
});
