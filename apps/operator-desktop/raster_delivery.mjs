import { createHash } from 'node:crypto';

// This is a delivery hint. The backend validates and decodes the registered
// original independently. Never use a header or a filename as inspection proof.
function rasterSize(bytes,mime) {
  if (mime === 'image/png') {
    if (bytes.length >= 33 && bytes.subarray(0,16).toString('hex') === '89504e470d0a1a0a0000000d49484452')
      return [bytes.readUInt32BE(16),bytes.readUInt32BE(20)];
    return null;
  }
  if (mime !== 'image/jpeg' || bytes.length < 15 || bytes.readUInt16BE(0)!==0xffd8 ||
      bytes.readUInt16BE(bytes.length-2)!==0xffd9) return null;
  // A bounded header walk. Skip length-prefixed APP and EXIF segments including
  // thumbnail JPEGs. Unknown layouts retain the previous high-detail input.
  const end=Math.min(256*1024,bytes.length-2);
  let i=2;
  while (i+4<=end && bytes[i]===0xff) {
    while (i<end && bytes[i]===0xff) i++;
    if (i+3>end) return null;
    const tag=bytes[i++];
    if (tag===0 || tag===1 || tag>=0xd0 && tag<=0xda) return null;
    const length=bytes.readUInt16BE(i);
    if (length<2 || i+length>end) return null;
    if (tag===0xc0 || tag===0xc1 || tag===0xc2) {
      if(length<11 || length!==8+3*bytes[i+7]) return null;
      return [bytes.readUInt16BE(i+5),bytes.readUInt16BE(i+3)];
    }
    i+=length;
  }
  return null;
}

function matchesRegisteredSource(attachment,context,bytes) {
  const ref=attachment.backendAttachment;
  if(!context || typeof context.sessionId!=='string' || !context.sessionId || context.sessionId.length>300 ||
     ref?.session_id!==context.sessionId || ref.id!==attachment.id || typeof ref.id!=='string' ||
     !/^[a-zA-Z0-9_-]{1,160}$/.test(ref.id) || ref.mime!==attachment.mime || ref.filename!==attachment.filename ||
     typeof ref.filename!=='string' || ref.filename.length>260 || /[\x00-\x1f\x7f]/.test(ref.filename) ||
     typeof ref.relative_path!=='string' || !/^artifacts\/uploads\/[^/\\:\x00-\x1f]+$/.test(ref.relative_path) ||
     ref.bytes!==bytes.length || typeof ref.sha256!=='string' || !/^[a-f0-9]{64}$/i.test(ref.sha256)) return false;
  const ext=attachment.mime==='image/png'?/\.png$/i:/\.jpe?g$/i;
  if(!ext.test(ref.filename)||!ext.test(ref.relative_path))return false;
  const reader=Array.isArray(context.tools)&&context.tools.find(t=>t?.type==='function' &&
      t.name==='native__operator_read_attachment');
  const schema=reader?.parameters, p=schema?.properties;
  if (schema?.type!=='object'||p?.attachment_id?.type!=='string'||p.pages?.type!=='array'||
      p.pages.items?.type!=='integer'||p.pages.minItems!==1||p.pages.maxItems!==3||
      !Array.isArray(p.mode?.enum)||!p.mode.enum.includes('detail')||
      !Array.isArray(schema.required)||!schema.required.includes('attachment_id')||
      schema.required.some(k=>!['attachment_id','mode','pages'].includes(k)))return false;
  return createHash('sha256').update(bytes).digest('hex')===ref.sha256.toLowerCase();
}

export function rasterDelivery(attachment,context,model) {
  const fallback={detail:'high',read:null};
  const data=attachment?.dataBase64;
  if (attachment?.isImage!==true || typeof data!=='string'|| data.length>44_739_244 ||
      !Number.isSafeInteger(attachment.bytes)||attachment.bytes<1||attachment.bytes>32*1024*1024||
      data.length!==4*Math.ceil(attachment.bytes/3)) return fallback;
  const bytes=Buffer.from(data,'base64');
  if(bytes.length!==attachment.bytes || bytes.toString('base64')!==data)return fallback;
  const [w,h]=rasterSize(bytes,attachment.mime)??[];
  if(!w || !h || Math.max(w,h)>16384 || w*h>32_000_000)return fallback;
  // Match the app's maximum 3072 x 3072 detail budget, including skinny
  // sheets. Leave larger images at high and let the reader return crops.
  const patches=Math.ceil(w/32)*Math.ceil(h/32);
  const detail=model==='gpt-6.3-astra' && patches<=96*96 ? 'original' : 'high';
  const read=matchesRegisteredSource(attachment,context,bytes)?
    {attachment_id:attachment.id,pages:[1],mode:'detail'}:null;
  return {detail,read};
}
