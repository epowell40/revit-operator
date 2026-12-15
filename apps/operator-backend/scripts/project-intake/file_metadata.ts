/** Read a bounded BasicFileInfo hint through a caller-owned capability.
 * Supply a stable, authorized handle or immutable File. No file opening, path resolution,
 * native authority, revision inference or document lifecycle is performed here.
 */
export type ProjectFileReader = {
  role:"template"|"architecture"
  name:string
  fileBytes:number
  /** Optional independent source stamp. Do not derive it from the metadata digest, name, GUID or path. */
  stamp?:string
  read:(offset:number,length:number)=>Uint8Array|Promise<Uint8Array>
}

const END=0xfffffffe, FREE=0xffffffff, BYTE_LIMIT=1024*1024, READ_LIMIT=512
const FORMAT_LIMIT=32768
class ProbeError extends Error {}
function requireProbe(ok:unknown,reason:string):asserts ok {
  if (!ok) throw new ProbeError(reason)
}
const u16=(d:DataView,n:number)=>d.getUint16(n,true)
const u32=(d:DataView,n:number)=>d.getUint32(n,true)
function size(d:DataView,n:number) {
  requireProbe(u32(d,n+4)===0,"oversize_stream")
  return u32(d,n)
}
const bytes=(d:DataView)=>new Uint8Array(d.buffer,d.byteOffset,d.byteLength)
async function digest(data:Uint8Array) {
  const subtle=globalThis.crypto?.subtle
  requireProbe(subtle,"crypto_unavailable")
  const hash=await subtle.digest("SHA-256",Uint8Array.from(data))
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("")
}

async function extract(info:Uint8Array) {
  // A binary prefix can put the UTF-16LE text at an odd byte address.
  const decoder=new TextDecoder("utf-16le")
  const scans=[0,1].map(start=>{
    const lines=decoder.decode(info.subarray(start)).split(/\r\n?|\n/)
    const formats=lines.filter(l=>l.startsWith("Format:"))
    return {lines,formats}
  }).filter(s=>s.formats.length>0)
  requireProbe(scans.length===1,"unknown_format")
  const {lines,formats}=scans[0]
  const match=/^Format: *(20[0-9]{2}) *$/.exec(formats[0])
  requireProbe(formats.length===1&&match,"ambiguous_format")
  function value(key:string) {
    const found=lines.filter(l=>l.startsWith(key+":"))
    return found.length===1?found[0].slice(key.length+1).trim():null
  }
  async function token(key:string) {
    const raw=value(key)
    if (!raw) return null
    const canonical=raw.replace(/^\{(.+)\}$/,"$1").toLowerCase()
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(canonical)||!/[1-9a-f]/.test(canonical)) return null
    return digest(new TextEncoder().encode(canonical))
  }
  const build=value("Build"), central=value("Central Model Path")
  // No source fields outside this allowlist are ever returned.
  return {
    year:Number(match[1]),
    build:build&&/^[0-9]{8}_[0-9]{4}\(x64\)$/.test(build)?build:null,
    centralPathRecorded:central===null?null:central.length>0,
    documentToken:await token("Unique Document GUID"),
    centralToken:await token("Central Model Identity"),
    metadataHash:await digest(info)
  }
}

async function basicFileInfo(source:ProjectFileReader) {
  const lengthBound=source.fileBytes, getBytes=source.read.bind(source)
  let readBytes=0, calls=0
  async function read(offset:number,length:number) {
    requireProbe(Number.isSafeInteger(offset)&&offset>=0&&offset<=lengthBound-length,"range_error")
    readBytes+=length
    requireProbe(readBytes<=BYTE_LIMIT&&++calls<=READ_LIMIT,"probe_budget")
    const raw=await getBytes(offset,length)
    requireProbe(ArrayBuffer.isView(raw)&&raw.BYTES_PER_ELEMENT===1&&raw.byteLength===length,"short_read")
    // Detach callback buffers, including nonzero offsets and reusable block caches.
    return Uint8Array.from(raw)
  }
  const h=new DataView((await read(0,512)).buffer)
  requireProbe(u32(h,0)===0xe011cfd0&&u32(h,4)===0xe11ab1a1,"not_cfb")
  const major=u16(h,26),shift=u16(h,30),ss=2**shift
  requireProbe(((major===3&&shift===9)||(major===4&&shift===12))&&u16(h,28)===0xfffe&&
    u16(h,32)===6&&u32(h,56)===4096,"unsupported_cfb")
  requireProbe(!u32(h,8)&&!u32(h,12)&&!u32(h,16)&&!u32(h,20)&&!u16(h,34)&&!u32(h,36),"bad_header")
  const n=lengthBound/ss-1
  const fatCount=u32(h,44),dirCount=u32(h,40)
  requireProbe(Number.isInteger(n)&&n>0&&fatCount>0&&fatCount<=109&&
    n<=fatCount*ss/4&&u32(h,68)===END&&u32(h,72)===0,"unsupported_fat")
  requireProbe(major===3?dirCount===0:dirCount>0&&dirCount<=32,"directory_limit")
  for (let i=fatCount;i<109;i++) requireProbe(u32(h,76+i*4)===FREE,"bad_header")
  const used=new Set<number>()
  async function sector(id:number) {
    requireProbe(id<n&&!used.has(id),"bad_sector")
    used.add(id)
    return read((id+1)*ss,ss)
  }
  // This restricted dialect uses header DIFAT only. Larger compound documents stay unknown.
  const fatBytes=new Uint8Array(ss*fatCount)
  const fat=new DataView(fatBytes.buffer)
  for (let i=0;i<fatCount;i++) fatBytes.set(await sector(u32(h,76+4*i)),i*ss)
  for (const id of used) requireProbe(u32(fat,id*4)===0xfffffffd,"bad_fat")
  async function chain(start:number,maximum:number,table=fat,step=ss,
      get:(id:number)=>Promise<Uint8Array>|Uint8Array=sector,exact=true) {
    requireProbe(maximum>0&&maximum<=BYTE_LIMIT,"bad_chain_length")
    const seen=new Set<number>(),result=new Uint8Array(Math.ceil(maximum/step)*step)
    let count=0
    for (let i=start;i!==END;i=u32(table,i*4)) {
      requireProbe(4*i<table.byteLength&&!seen.has(i)&&count<maximum,"invalid_chain")
      seen.add(i)
      result.set(await get(i),count)
      count+=step
    }
    requireProbe(count>0&&(!exact||count>=maximum),"truncated_stream")
    return new DataView(result.buffer,0,Math.min(count,maximum))
  }
  const directory=await chain(u32(h,48),(dirCount||32)*ss,fat,ss,sector,major===4)
  requireProbe(directory.getUint8(66)===5,"bad_root")
  const decoder=new TextDecoder("utf-16le",{fatal:true})
  function entryName(pos:number) {
    const length=u16(directory,pos+64)
    requireProbe(length>=2&&length<=64&&length%2===0&&!u16(directory,pos+length-2),"bad_name")
    return decoder.decode(bytes(directory).subarray(pos,pos+length-2))
  }
  requireProbe(entryName(0)==="Root Entry","bad_root")
  // Search root children only. Never discover a version from an orphan or nested document.
  const pending=[u32(directory,76)],visited=new Set<number>()
  let entry:number|undefined
  while (pending.length) {
    const id=pending.pop()!
    if (id===FREE) continue
    requireProbe(id>0&&id*128<directory.byteLength&&!visited.has(id),"bad_directory_tree")
    visited.add(id)
    const pos=id*128, kind=directory.getUint8(pos+66)
    const label=entryName(pos)
    requireProbe(kind===1||kind===2,"bad_entry")
    pending.push(u32(directory,pos+68),u32(directory,pos+72))
    if (label.toLowerCase()!=="basicfileinfo") continue
    requireProbe(kind===2&&entry===undefined,"ambiguous_metadata")
    entry=pos
  }
  requireProbe(entry!==undefined,"missing_metadata")
  const length=size(directory,entry+120),first=u32(directory,entry+116)
  requireProbe(length>0&&length<=FORMAT_LIMIT,"bad_info_length")
  let info:DataView
  if (length>=4096) info=await chain(first,length)
  else {
    const miniFat=await chain(u32(h,60),u32(h,64)*ss)
    const mini=await chain(u32(directory,116),size(directory,120))
    info=await chain(first,length,miniFat,64,id=>{
      requireProbe((id+1)*64<=mini.byteLength,"bad_mini_sector")
      return bytes(mini).subarray(id*64,(id+1)*64)
    })
  }
  return {readBytes,...await extract(bytes(info))}
}

export async function readProjectMetadata(source:ProjectFileReader) {
  const {role,name,fileBytes,stamp}=source
  if ((role!=="template"&&role!=="architecture")||typeof name!=="string"||name.length>160||
      /[\\/:*?"<>|\x00-\x1f]/.test(name)||name.trim()!==name||name.length<=4||
      !name.toLowerCase().endsWith(role==="template"?".rte":".rvt")) {
    return {role:role==="architecture"?"architecture" as const:"template" as const,
      name:"unavailable",authority:"unknown" as const,reason:"invalid_role_or_leaf"}
  }
  if (stamp!==undefined&&(typeof stamp!=="string"||!/^[0-9a-f]{64}$/.test(stamp)))
    return {role,name,authority:"unknown" as const,reason:"invalid_source_stamp"}
  const ref={role,name,...(stamp===undefined?{}:{stamp})}
  if (!Number.isSafeInteger(fileBytes)||fileBytes<512)
    return {...ref,authority:"unknown" as const,reason:"invalid_file_size"}
  try {
    const fields=await basicFileInfo(source)
    return {...ref,fileBytes,authority:"cfb_hint" as const,metadataOnly:true as const,...fields}
  } catch(e) {
    return {...ref,authority:"unknown" as const,reason:e instanceof ProbeError?e.message:"unavailable"}
  }
}
