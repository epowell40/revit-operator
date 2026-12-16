import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {iesWorkScope,isIesAttachment,retainedIesInput} from "../retained_ies_input.mjs";

const bytes=Buffer.from("IESNA91\n[OTHER] UNTRUSTED_HEADER\nTILT=NONE\n1 -1 1 2 1 1 1 1 1 0 1 1 9 0 90 0 10 10");
const hash=createHash("sha256").update(bytes).digest("hex");
const ref={id:"task-file",session_id:"active",filename:"example.IES",mime:"application/x-ies",bytes:bytes.length,
  sha256:hash,relative_path:"artifacts/uploads/registered.ies"};
const file={...ref,backendAttachment:ref,dataBase64:bytes.toString("base64")};

test("IES scope pins only the registered digest of this conversation and emits metadata only",()=>{
  assert.deepEqual(iesWorkScope([ref],"active"),{ies_attachments:[{id:ref.id,sha256:hash}]});
  assert.deepEqual(iesWorkScope([ref],"other"),{});
  assert.deepEqual(iesWorkScope([],"active"),{});
  assert.ok(isIesAttachment({filename:"fixture.IES"}));
  assert.equal(isIesAttachment({filename:"other.txt"}),false);
  const {text}=retainedIesInput(file,"active");
  assert.match(text,/iesAttachmentIds/);
  assert.ok(text.includes(hash));
  assert.doesNotMatch(text,/UNTRUSTED_HEADER|artifacts|TILT=NONE/);
  assert.ok(!text.includes(file.dataBase64));
});

test("an invalid registration never becomes an input file or a reusable attachment ID",()=>{
  for(const change of [{backendAttachment:null},{backendAttachment:{...ref,session_id:"wrong"}},{filename:"other.ies"},
    {backendAttachment:{...ref,relative_path:"../else.ies"}},{backendAttachment:{...ref,sha256:"c".repeat(64)}},
    {dataBase64:Buffer.alloc(bytes.length).toString("base64")}]){
    const input=retainedIesInput({...file,...change},"active");
    assert.equal(input.type,"input_text");
    assert.doesNotMatch(input.text,/task-file|iesAttachmentIds|UNTRUSTED_HEADER|example\.IES/);
  }
});
