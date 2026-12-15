import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after,test} from 'node:test';
import {rasterDelivery} from '../raster_delivery.mjs';

const workspace=mkdtempSync(join(tmpdir(),'operator-raster-input-'));
after(()=>rmSync(workspace,{recursive:true,force:true}));
Object.assign(process.env,{OPERATOR_DESKTOP_NO_LISTEN:'1',OPERATOR_WORKSPACE_ROOT:workspace,
  OPERATOR_TOKEN:'raster-delivery-test'});
const {toComputerInputMessage}=await import('../server.js');
const model='gpt-6.3-astra';
const registered={sessionId:'here',tools:[{type:'function',name:'native__operator_read_attachment',parameters:{
  type:'object',required:['attachment_id'],properties:{attachment_id:{type:'string'},
    pages:{type:'array',items:{type:'integer'},minItems:1,maxItems:3},
    mode:{type:'string',enum:['overview','detail','text','vector']}}}}]};
// Header controls test size selection only. Source integrity and decoding
// belong to the backend's registered raster reader.
function png(w,h){
  const bytes=Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452','hex').copy(bytes);
  bytes.writeUInt32BE(w,16);bytes.writeUInt32BE(h,20);
  return bytes;
}
function jpeg(w,h){
  const bytes=Buffer.from('ffd8ffe00008ffc0000bFFd8ffc2000b080001000101011100ffd9','hex');
  bytes.writeUInt16BE(h,17);bytes.writeUInt16BE(w,19);return bytes;
}
function record(id,bytes,type='png'){
  const filename=id+'.'+type,mime='image/'+type;
  return {id,filename,mime,isImage:true,bytes:bytes.length,dataBase64:bytes.toString('base64'),
    backendAttachment:{id,session_id:'here',filename,mime,relative_path:'artifacts/uploads/'+filename,
      bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}};
}
const first=record('source',png(2814,2072)),other=record('second',jpeg(2600,1580),'jpeg');
const send=(attachments,options={})=>toComputerInputMessage({role:'user',text:'Check both details.',attachments},
  {model,attachmentDelivery:registered,...options}).content;

test('Astra keeps detail on an inline drawing within the app budget without changing its bytes',()=>{
  for(const file of [first,other,record('edge',png(3072,3072)),record('long',png(6144,1536))]){
    const r=send([file]).filter(x=>x.type==='input_image');
    assert.deepEqual(r,[{type:'input_image',detail:'original',image_url:'data:'+file.mime+';base64,'+file.dataBase64}]);
    assert.equal(send([file],{model:'gpt-6.2-sol'}).find(x=>x.type==='input_image').detail,'high');
  }
  assert.equal(send([first],{attachmentDelivery:null}).find(x=>x.type==='input_image').detail,'original');
  const v=send([first,other],{includeBinaryAttachments:false});
  assert.ok(!v.some(x=>x.type==='input_image'||x.text?.includes('native__operator_read_attachment')));
});

test('oversize diagrams keep high input and recommend crops only for an available registered source',()=>{
  for(const file of [record('edge',png(3073,3072)),record('larger',jpeg(6200,1600),'jpeg')]){
    const c=send([file]);
    assert.equal(c.find(x=>x.type==='input_image').detail,'high');
    assert.ok(c.some(x=>x.text?.includes('detail region')));
  }
  for(const file of [record('zero',png(0,90)),record('huge',png(6400,6400)),record('long',png(16385,1)),
        record('broken',Buffer.from('ffd8ffffe00000ffd9','hex'),'jpeg'),
        record('wrong',jpeg(100,100)),{...first,bytes:122},{...other,dataBase64:'abcd'}]){
    assert.deepEqual(rasterDelivery(file,registered,model),{detail:'high',read:null});
  }
});

test('additional references point at the authorized reader without resending or claiming visual proof',()=>{
  const rows=send([first,other]);
  assert.equal(rows.filter(x=>x.type==='input_image').length,1);
  assert.equal(JSON.stringify(rows).includes(other.dataBase64),false);
  const note=rows.find(x=>x.text?.startsWith('Additional image reference')).text;
  assert.match(note,/native__operator_read_attachment \{"attachment_id":"second","pages":\[1\],"mode":"detail"\}/);
  assert.match(note,/does not establish inspection/);
  for (const change of [{id:'source'},{session_id:'other'},{mime:'image/png'},{filename:'other.jpeg'},
     {relative_path:'artifacts/uploads/../second.jpeg'},{sha256:'a'.repeat(64)},{bytes:100}]){
    const altered={...other,backendAttachment:{...other.backendAttachment,...change}};
    assert.equal(rasterDelivery(altered,registered,model).read,null);
  }
  for (const context of [null,{}, {...registered,tools:[]},{...registered,sessionId:'other'},
          {...registered,tools:[{type:'function',name:'native__operator_read_attachment',parameters:{type:'object'}}]}]) {
    const c=send([first,other],{attachmentDelivery:context});
    assert.ok(c.some(x=>x.text?.startsWith('Additional image reference')));
    assert.ok(!c.some(x=>x.text?.includes('native__operator_read_attachment')));
  }
});
