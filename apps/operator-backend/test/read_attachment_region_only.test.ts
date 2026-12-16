import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import { READ_ATTACHMENT_TOOL, readRegisteredPdfAttachment as read, renderPdfPages } from "../src/attachments/read_attachment.js";
import { readOutputPdf, READ_OUTPUT_PDF_TOOL } from "../src/attachments/read_output_pdf.js";
import { storeAttachmentUpload } from "../src/attachments/upload_store.js";
import { handleCodexDynamicToolCall } from "../src/brains/codex_dynamic_tool_handler.js";
import { CodexMcpToolRuntime } from "../src/codex/mcp_tool_runtime.js";
import { McpInputValidator } from "../src/codex/mcp_input_validation.js";
import { createOperatorBackendAuth } from "../src/operator_backend_auth.js";
import { beginTeammateLoopOwner, bindTeammateLoopOwnerTurn, endTeammateLoopOwner } from "../src/teammate_loop_runtime.js";

const session = "fixture-document", turn = "fixture-turn";
const region = { min_u: .02, min_v: .04, max_u: .45, max_v: .32 };
const forbidden = /CLOCK|ZX-923|NOTE-OUTSIDE|HIDDEN-LABEL/;
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

// Invented sheet with a local heading and unrelated page text, label, sheet reference and annotation.
function sheet(extra = "", rotation = 0) {
  const stream = "BT /F1 9 Tf 22 176 Td (HEADER) Tj ET\n" +
    "BT /F1 9 Tf 220 28 Td (CLOCK) Tj ET\nBT /F1 9 Tf 270 18 Td (ZX-923) Tj ET\n" +
    "1 0 0 RG 1 w 20 160 m 100 160 l S\n" + extra;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /PageLabels << /Nums [0 << /P (HIDDEN-LABEL) >>] >> >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 200] /Rotate ${rotation} /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
    "<< /Type /Annot /Subtype /Text /Rect [208 50 225 67] /Contents (NOTE-OUTSIDE) >>"
  ];
  let pdf = "%PDF-1.7\n", table = "0000000000 65535 f \n";
  objects.forEach((object, i) => {
    table += `${String(Buffer.byteLength(pdf)).padStart(10, "0")} 00000 n \n`;
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const offset = Buffer.byteLength(pdf);
  return Buffer.from(pdf + `xref\n0 7\n${table}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
}

function fixture(t: test.TestContext, data = sheet()) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "regional-pdf-"));
  const prior = process.env.OPERATOR_WORKSPACE_ROOT;
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  t.after(() => {
    if (prior === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT = prior;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const record = storeAttachmentUpload({ session_id: session, filename: "demo.pdf", data_base64: data.toString("base64") });
  const plain = { attachment_id: record.id, pages: [1], region, mode: "detail" };
  return { root, record, plain, args: { ...plain, text_scope: "region_only" } };
}
function decode(result: Awaited<ReturnType<typeof read>>) {
  const [s,p,i] = result.content;
  assert(s.type === "text" && p.type === "text" && i.type === "image" && result.content.length === 3);
  return { summary: JSON.parse(s.text), page: JSON.parse(p.text), text: s.text + p.text, png: Buffer.from(i.data, "base64") };
}

test("opt-in crop preserves pixels, source, coordinates and local evidence while excluding page-wide aliases", async t => {
  const { plain, args, record } = fixture(t);
  const a = decode(await read(session,plain)), b = decode(await read(session,args));
  assert.match(a.page.extracted_text, /CLOCK/);
  assert.match(JSON.stringify(a.page.annotations), /NOTE-OUTSIDE/);
  assert.match(JSON.stringify(a.page.navigation), /ZX-923/);
  assert.match(JSON.stringify(a.page.navigation), /HIDDEN-LABEL/);
  assert.doesNotMatch(b.text, forbidden);
  assert.equal(a.summary.coverage[0].text_scope, "full_page_extraction");
  assert.deepEqual(b.png, a.png);
  assert.equal(b.page.sha256, record.sha256);
  assert.deepEqual(b.summary.fully_rendered_pages, []);
  for (const key of ["source","sha256","attachment_id","page_count","page","page_geometry","image_geometry","region_text"])
    assert.deepEqual(b.page[key], a.page[key], key);
  assert.deepEqual(b.page.region_text.rows.map((r: any[]) => r[6]), ["HEADER"]);
  assert.equal(b.page.text_scope, "region_only");
  assert.equal(b.summary.coverage[0].text_scope, "region_only");
  assert.equal(b.summary.coverage[0].visual_scope, "region");
  assert.deepEqual(b.page.withheld, ["extracted_text","navigation","annotations","source_landmarks"]);
  assert.deepEqual(b.summary.coverage[0].withheld, b.page.withheld);
  for (const key of b.page.withheld) assert(!Object.hasOwn(b.page,key));
  assert(b.text.length < a.text.length);
  t.diagnostic(JSON.stringify({source: record.sha256, image:sha(b.png), fullChars:a.text.length, scopedChars:b.text.length}));
  assert.deepEqual(decode(await read(session,{ ...args, mode:undefined })), b);
});

test("rotated page preserves normalized geometry and exact PNG with no false full-page review", async t => {
  const { plain, args } = fixture(t, sheet("",90));
  const rotated = { min_u:.68, min_v:.02, max_u:.96, max_v:.45 };
  const a = decode(await read(session,{...plain,region:rotated})), b = decode(await read(session,{...args,region:rotated}));
  assert.deepEqual(b.png,a.png);
  assert.deepEqual(b.page.image_geometry,a.page.image_geometry);
  assert.deepEqual(b.page.region_text,a.page.region_text);
  assert.match(b.text,/HEADER/); assert.doesNotMatch(b.text,forbidden);
  assert.equal(b.page.page_geometry.rotation_degrees,90);
  assert.deepEqual(b.summary.fully_rendered_pages,[]);
});

test("dense or clipped runs preserve omission counters. Empty crops supply pixels and no inferred values", async t => {
  const dense = Array.from({length:80},(_,i)=>`BT /F1 2 Tf ${10+(i%8)*15} ${138+Math.floor(i/8)*3} Td (R${i}) Tj ET\n`).join("");
  const { args } = fixture(t,sheet(dense + "BT /F1 9 Tf 132 175 Td (CROSS-EDGE) Tj ET\n"));
  const b = decode(await read(session,args)), a = b.page.region_text, c = b.summary.coverage[0];
  assert(a.truncated && c.text_truncated);
  assert(a.rows.length <= 64 && a.omitted > 0);
  assert.equal(c.anchors_omitted,a.omitted); assert.equal(c.anchors_unreadable,a.unreadable);
  assert.equal(c.anchors_returned,a.rows.length);
  assert.doesNotMatch(b.text,/CROSS-EDGE/);
  const blank = decode(await read(session,{...args,region:{min_u:.60,min_v:.4,max_u:.70,max_v:.5}}));
  assert.deepEqual(blank.page.region_text.rows,[]);
  assert.equal(blank.summary.coverage[0].anchors_returned,0);
  assert.match(blank.page.note,/Missing text/); assert(blank.png.length>0);
});

test("schema and runtime reject wrong scopes, modes, pages, paths, sessions and formats", async t => {
  const { args, root, record } = fixture(t);
  const validator = new McpInputValidator();
  const valid = (a:unknown) => validator.validate(READ_ATTACHMENT_TOOL.name,a,[READ_ATTACHMENT_TOOL]);
  valid(args);
  const { mode, ...defaultMode } = args; valid(defaultMode);
  const { region: _r, ...noRegion } = args;
  const bad = [noRegion,{...args,text_scope:"page"},{...args,text_scope:true},{...args,text_scope:null},
    {...args,mode:"overview"},{...args,mode:"vector"},{...args,mode:"text"},{...args,pages:[1,2]},
    {...args,pages:[]},{...args,pages:[0]},{...args,pages:["1"]},{...args,session_id:"elsewhere"},
    {...args,path:"outside.pdf"},{...args,region:{...region,min_u:-.1}},{...args,region:{...region,extra:1}},
    {...args,vector_section:"text"},{...args,vector_limit:1}];
  for (const a of bad) { assert.throws(()=>valid(a)); await assert.rejects(read(session,a)); }
  await assert.rejects(read(session,{...args,pages:[2]}),/no requested page/);
  await assert.rejects(read(session,{...args,region:{...region,max_u:0}}),/positive width/);
  await assert.rejects(read("foreign",args),/not registered/);
  const png = createCanvas(9,9).toBuffer("image/png");
  const raster = storeAttachmentUpload({session_id:session,filename:"sample.png",data_base64:png.toString("base64")});
  await assert.rejects(read(session,{...args,attachment_id:raster.id}),/registered PDF/);
  const pathArgs = { file_path:path.join(root,"example.pdf"),sha256:record.sha256,pages:[1],region,text_scope:"region_only" };
  assert.throws(()=>validator.validate(READ_OUTPUT_PDF_TOOL.name,pathArgs,[READ_OUTPUT_PDF_TOOL]));
  await assert.rejects(readOutputPdf(pathArgs),/Only file_path/);
  await assert.rejects(renderPdfPages(sheet(),{filename:"demo.pdf",identity:{file_path:pathArgs.file_path}},
    {pages:[1],region,text_scope:"region_only"}),/registered PDF/);
  fs.appendFileSync(path.join(root,record.relative_path!),"changed");
  await assert.rejects(read(session,args),/changed since upload/);
});

test("host exposure and both namespaces deliver only local evidence with live in-process owner and auth", async t => {
  const { root, args } = fixture(t);
  const runtime = new CodexMcpToolRuntime({ backendCwd: process.cwd(), workspaceRoot:root, codexHome:root, spawnEnv:{} });
  // Simulate only the MCP tool listing, including a duplicate shadow tool. No startup or native commands.
  (runtime as any).client = {listTools: async()=>({tools:[{name:READ_ATTACHMENT_TOOL.name,inputSchema:{}}]})};
  const catalog = await runtime.getDynamicToolNamespace();
  const advertised = catalog.tools.filter((x:any)=>x.name===READ_ATTACHMENT_TOOL.name);
  assert.equal(advertised.length,1); assert.deepEqual(advertised[0],READ_ATTACHMENT_TOOL);
  assert.equal(advertised[0].deferLoading,false);
  const validator = new McpInputValidator(); validator.validate(READ_ATTACHMENT_TOOL.name,args,catalog.tools);
  const request = (ns:string,arguments_:unknown=args,turnId=turn) => handleCodexDynamicToolCall(runtime,
    {id:"sample",method:"item/tool/call",params:{namespace:ns,tool:READ_ATTACHMENT_TOOL.name,arguments:arguments_,turnId}} as any) as Promise<any>;
  assert.equal((await request("revit_operator")).success,false);
  const owner = beginTeammateLoopOwner(runtime,{version:"operator.backend.v1",session_id:session,
    user_text:"Review the attached checklist and tell me what can be checked in Revit. Do not change the model."} as any);
  bindTeammateLoopOwnerTurn(owner,turn);
  try {
    assert.equal((await request("revit_operator")).success,false);
    const auth = runtime.beginBackendAuthLease(session,createOperatorBackendAuth("shared_token","invented-only"));
    runtime.bindBackendAuthLeaseTurn(auth,turn);
    try {
      for(const ns of ["revit_operator","mcp__revit_operator"]) {
        const result = await request(ns);
        assert.equal(result.success,true,JSON.stringify(result).slice(0,280));
        assert.equal(result.contentItems.filter((x:any)=>x.type==="inputImage").length,1);
        const text = result.contentItems.filter((x:any)=>x.type==="inputText").map((x:any)=>x.text).join("\n");
        assert.match(text,/HEADER/); assert.match(text,/region_only/); assert.doesNotMatch(text,forbidden);
        assert.equal((await request(ns,args,"stale")).success,false);
        assert.equal((await request(ns,{...args,text_scope:"unsupported"})).success,false);
      }
    } finally { runtime.endBackendAuthLease(auth); }
    assert.equal((await request("revit_operator")).success,false);
  } finally { endTeammateLoopOwner(owner); }
  assert.equal((await request("revit_operator")).success,false);
});
