'use strict'
// Synthetic compound documents. The author, model path, GUID and dates are fictional.
const EOC=0xfffffffe, FREE=0xffffffff
const guid="11111111-2222-4333-8444-555555555555"
function fixture(format="Format: 2020",sector=4096,regular=false,prefix="x") {
  const blob=Buffer.concat([Buffer.from(prefix),Buffer.from([
    "", "Author: PRIVATE_PERSON", "Central Model Path: PRIVATE_PATH",format,
    "Build: 20990101_0101(x64)","Unique Document GUID: {"+guid+"}","Central Model Identity: "+guid,""
  ].join("\r\n"),"utf16le")])
  const size=regular?4096:blob.length
  const sectors=Math.ceil(size/sector)
  const data=Buffer.alloc((sectors+4)*sector)
  const u32=(offset,value)=>data.writeUInt32LE(value,offset)
  data.write("d0cf11e0a1b11ae1",0,"hex")
  data.writeUInt16LE(62,24)
  data.writeUInt16LE(sector===4096?4:3,26)
  data.writeUInt16LE(0xfffe,28)
  data.writeUInt16LE(sector===4096?12:9,30)
  data.writeUInt16LE(6,32)
  data.fill(0xff,76,512)
  u32(40,sector===4096?1:0)
  u32(44,1); u32(48,1);u32(56,4096)
  u32(60,regular?EOC:2);u32(64,regular?0:1);u32(68,EOC);u32(76,0)
  data.fill(0xff,sector,sector*2)
  u32(sector,0xfffffffd);u32(sector+4,EOC);u32(sector+8,regular?FREE:EOC)
  for (let i=0;i<sectors;i++) u32(sector+(i+3)*4,i===sectors-1?EOC:i+4)
  for (const [i,n]of ["Root Entry","BasicFileInfo"].entries()) {
    const p=sector*2+i*128
    data.write(n,p,"utf16le")
    data.writeUInt16LE(n.length*2+2,p+64);data[p+66]=i===0?5:2;data[p+67]=1
    u32(p+68,FREE);u32(p+72,FREE);u32(p+76,i===0?1:FREE)
    u32(p+116,i===0?regular?EOC:3:regular?3:0)
    u32(p+120,i===0?regular?0:Math.ceil(size/64)*64:size)
  }
  if (!regular) {
    for(let i=0;i<Math.ceil(size/64);i++) u32(sector*3+i*4,(i+1)*64>=size?EOC:i+1)
  }
  blob.copy(data,sector*4)
  return data
}

module.exports = fixture
