// Local SHA-256 content identity, in bounded memory. No signature or author authentication.
const K=Uint32Array.of(
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2)
const rotate=(v,n)=>(v>>>n)|(v<<(32-n))
class Sha256 {
  state=Uint32Array.of(0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19)
  schedule=new Uint32Array(64)
  chunks(bytes) {
    const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    const s=this.state,w=this.schedule
    for(let start=0;start<data.byteLength;start+=64){
      for(let i=0;i<16;i++)w[i]=data.getUint32(start+4*i)
      for(let i=16;i<64;i++){
        const x=w[i-15],y=w[i-2]
        w[i]=(rotate(x,7)^rotate(x,18)^(x>>>3))+w[i-16]+(rotate(y,17)^rotate(y,19)^(y>>>10))+w[i-7]
      }
      let a=s[0],b=s[1],c=s[2],d=s[3],e=s[4],f=s[5],g=s[6],h=s[7]
      for(let i=0;i<64;i++){
        const t=h+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+K[i]+w[i]
        const u=(rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c))
        h=g;g=f;f=e;e=(d+t)|0;d=c;c=b;b=a;a=(t+u)|0
      }
      s[0]+=a;s[1]+=b;s[2]+=c;s[3]+=d;s[4]+=e;s[5]+=f;s[6]+=g;s[7]+=h
    }
  }
  finish(rest,size) {
    const padded=new Uint8Array(rest.length<56?64:128)
    padded.set(rest); padded[rest.length]=128
    const v=new DataView(padded.buffer)
    v.setUint32(padded.length-8,Math.floor(size/0x20000000))
    v.setUint32(padded.length-4,(size*8)>>>0)
    this.chunks(padded)
    return Array.from(this.state,n=>n.toString(16).padStart(8,"0")).join("")
  }
}
export const maxBytes=400*1024*1024
export async function hashFile(file,signal,progress) {
  const size=file.size
  if(!Number.isSafeInteger(size)||size<0||size>maxBytes)throw Error("Unsupported size")
  const hash=new Sha256(), chunk=1024*1024
  let rest=new Uint8Array(0)
  signal.throwIfAborted()
  for(let pos=0;pos<size;pos+=chunk) {
    const end=Math.min(size,pos+chunk)
    signal.throwIfAborted()
    const buf=new Uint8Array(await file.slice(pos,end).arrayBuffer())
    signal.throwIfAborted()
    if(buf.length!==end-pos||file.size!==size)throw Error("Source changed")
    const full=buf.length-buf.length%64
    hash.chunks(buf.subarray(0,full))
    if(full<buf.length)rest=buf.subarray(full)
    progress(end)
    if(end<size)await new Promise(r=>setTimeout(r,0))
  }
  signal.throwIfAborted()
  return hash.finish(rest,size)
}
