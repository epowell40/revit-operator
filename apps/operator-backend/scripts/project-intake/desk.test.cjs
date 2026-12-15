'use strict'
const assert=require('node:assert/strict')
const test=require('node:test')
const vm=require('node:vm')
const crypto=require('node:crypto')
const {assemble}=require('./build.cjs')
const sha=(data,fmt='hex')=>crypto.createHash('sha256').update(data).digest(fmt)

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

const file=(name,data,mtime=1234)=>Object.assign(new Blob([data]),{name,lastModified:mtime})

// Execute only the trusted checkout bundle. No browser, filesystem access or network in the desk.
function desk() {
  const {html}=assemble()
  const js=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  function element(){
    return {value:'',checked:false,children:[],listeners:{},append(...nodes){this.children.push(...nodes)},
      replaceChildren(){this.children=[]},addEventListener(k,f){this.listeners[k]=f},setAttribute(){},focus(){}}
  }
  const ids=new Map()
  const get=id=>{if(!ids.has(id))ids.set(id,element());return ids.get(id)}
  const scope={document:{getElementById:get,createElement:element,querySelectorAll:()=>[]},window:element(),
    crypto:crypto.webcrypto,Blob,TextDecoder,TextEncoder,Uint8Array,DataView,AbortController,AbortSignal,setTimeout,
    Option:class {constructor(text,value){this.textContent=text;this.value=value}}}
  const api=vm.runInNewContext('"use strict";\n'+js.replace(/^export /gm,'')+
    '\n;({add,prepare,resetAll,blockedReason,rows,readProjectMetadata,hashFile,'+
    'wait:()=>pending,selection:()=>[archId,baseId],result:()=>output,'+
    'select:(a,b)=>{archId=a;baseId=b;summary()}})',scope)
  return {...api,get,async load(...files){api.add(files);await api.wait()},
    target(y){get('target').value=String(y);get('target').listeners.change()},
    choose(a,b){api.select(a,b);get('revision').value='A2';get('attested').checked=true}}
}

module.exports=function register(projectIntakeStudy){
  test('offline assembly is deterministic and both inline resources match policy',()=>{
    const bundle=assemble(),{html,receipt}=bundle
    assert.deepEqual(assemble(),bundle)
    assert.equal(sha(html),receipt.sha256)
    assert.equal(Buffer.byteLength(html),receipt.fileBytes)
    const policy=html.match(/Content-Security-Policy" content="([^"]+)"/)[1]
    for(const directive of ['default-src','connect-src','form-action','object-src','base-uri'])
      assert.ok(policy.includes(directive+" 'none'"))
    for(const tag of ['script','style']){
      const resources=Array.from(html.matchAll(new RegExp('<'+tag+'[^>]*>([\\s\\S]*?)</'+tag+'>','g')))
      assert.equal(resources.length,1)
      assert.ok(policy.includes(tag+"-src 'sha256-"+sha(resources[0][1],'base64')+"'"))
    }
    assert.doesNotMatch(html,/\bsrc\s*=|https?:\/\/|\b(?:fetch|XMLHttpRequest|WebSocket|localStorage|indexedDB|sendBeacon|innerHTML)\b/i)
  })

  test('all menu years are comparisons only, with bounded CFB v3/v4 mini and regular reads',async()=>{
    const d=desk()
    assert.equal(d.get('target').value,'')
    const years=d.get('target').children.slice(1).map(option=>Number(option.value))
    assert.deepEqual(years,Array.from({length:10},(_,i)=>2027-i))
    for(const year of years)for(const sector of [512,4096])for(const regular of [true,false]){
      const data=fixture('Format: '+year,sector,regular,regular?'':'x')
      let bytes=0,calls=0
      const answer=await d.readProjectMetadata({name:'Misleading_2099.rte',role:'template',fileBytes:data.length,
        read:(i,n)=>{bytes+=n;calls++;return data.subarray(i,i+n)}})
      assert.equal(answer.authority,'cfb_hint')
      assert.equal(answer.year,year)
      assert.ok(bytes===answer.readBytes&&bytes<=1024**2&&calls<=512)
      assert.doesNotMatch(JSON.stringify(answer),/PRIVATE_|11111111-2222/)
    }
  })

  test('conflicting, absent, cyclic and unsupported metadata never establish format',async()=>{
    const d=desk()
    const cyclic=fixture(),oversized=fixture()
    cyclic.writeUInt32LE(1,4096+4)
    oversized.writeUInt32LE(110,44)
    for(const data of [fixture('Format: 2025\r\nFormat: 2026'),fixture('Build: 2025'),cyclic,oversized]){
      const result=await d.readProjectMetadata({name:'2025.rvt',role:'architecture',fileBytes:data.length,
        read:(i,n)=>data.subarray(i,i+n)})
      assert.equal(result.authority,'unknown')
      assert.equal(result.year,undefined)
    }
  })

  test('related backgrounds require a choice and only selected files reach the preliminary study',async()=>{
    const d=desk(),a=fixture('Format: 2026'),b=Buffer.from(a),t=fixture('Format: 2022')
    b[b.length-1]^=1 // Identical metadata, different content and no preference based on date.
    const other=file('Confidential_newer.rvt',a,99999)
    let wholeReads=0
    const slice=other.slice.bind(other)
    other.slice=(i,n)=>{if(i===0&&n===other.size)wholeReads++;return slice(i,n)}
    await d.load(other,file('Confidential_selected.rvt',b),file('Confidential_2026.rte',t))
    assert.match(d.blockedReason(),/target Revit format/)
    d.target(2026)
    assert.match(d.blockedReason(),/architectural reference/)
    assert.equal(d.rows[0].info.metadataHash,d.rows[1].info.metadataHash)
    assert.match(JSON.stringify(d.get('lists')),/Related candidate/)
    d.choose(2,null)
    assert.match(d.blockedReason(),/explicitly skip/)
    d.choose(2,3)
    assert.match(JSON.stringify(d.get('selection')),/upgrade review/)
    await d.prepare()
    const result=d.result()
    assert.equal(result.manifest.method,'project_intake')
    const [item]=result.manifest.items
    assert.equal(item.files.length,2)
    assert.equal(item.architectureStamp,sha(b))
    assert.equal(item.templateStamp,sha(t))
    assert.equal(wholeReads,0)
    assert.equal(item.files[0].name,'declared-architecture-A2.rvt')
    assert.equal(result.key.files[0].localName,'Confidential_selected.rvt')
    assert.doesNotMatch(JSON.stringify(item),/PRIVATE_|Confidential|documentToken|centralToken|metadataHash|modifiedUtc|[\\\/]/)
    const answer=projectIntakeStudy.calculate(projectIntakeStudy.input.parse(item))
    assert.equal(answer.status,'preliminary_only')
    assert.equal(answer.execute,false)
    assert.ok(answer.template.holds.includes('older_upgrade_review'))
    assert.ok(answer.architecture.holds.includes('needs_native_metadata'))
    d.target(2025)
    assert.equal(d.result(),null)
    assert.equal(d.selection()[0],null)
    assert.equal(d.get('attested').checked,false)
    assert.equal(d.get('json').value,'')
  })

  test('indistinguishable names, same content across roles, newer years and missing attestation block export',async()=>{
    const d=desk(),a=fixture('Format: 2027')
    d.target(2027)
    await d.load(file('One.rvt',a),file('one.RVT',a))
    d.choose(1,null)
    assert.match(d.blockedReason(),/indistinguishable/)
    d.resetAll()
    await d.load(file('One.rvt',a),file('Two.rte',a))
    d.choose(1,2)
    await d.prepare()
    assert.equal(d.result(),null)
    assert.match(d.get('problem').textContent,/same content/)
    d.choose(1,0)
    d.get('attested').checked=false
    assert.match(d.blockedReason(),/confirm/)
    d.get('attested').checked=true
    await d.prepare()
    assert.equal(d.result().manifest.items[0].files.length,1)
    d.target(2026)
    d.choose(1,0)
    assert.match(d.blockedReason(),/architectural reference/)
  })

  test('batch and byte limits are enforced before reading, and selection changes cancel reads',async()=>{
    const d=desk()
    await d.load(...Array(17).fill({name:'x.rvt',size:1024}))
    assert.equal(d.rows.length,0)
    assert.match(d.get('fileAlert').textContent,/16 files/)
    d.resetAll()
    await d.load({name:'large.rvt',size:400*1024**2+1},{name:'x\u202ey.rvt',size:1024})
    assert.match(d.rows[0].fault,/400 MiB/)
    assert.match(d.rows[1].fault,/Ambiguous/)
    d.resetAll()
    d.target(2025)
    await d.load(file('One.rvt',fixture()))
    d.choose(1,null)
    const active=d.prepare()
    d.get('revision').listeners.input()
    await active
    assert.equal(d.result(),null)
    assert.equal(d.get('attested').checked,false)
  })

  test('streaming fingerprints match independent SHA-256 across chunk and padding boundaries',async()=>{
    const d=desk()
    for(const n of [55,56,63,64,65,1024**2,1024**2+57]){
      const bytes=Buffer.alloc(n,0xa3)
      assert.equal(await d.hashFile(new Blob([bytes]),new AbortController().signal,()=>{}),sha(bytes))
    }
  })

  test('an outdated selection is invalidated when metadata changes during review',async()=>{
    const d=desk(),sameYear=fixture('Format: 2025'),older=fixture('Format: 2021')
    let current=new Blob([sameYear])
    const template={name:'Base.rte',size:current.size,lastModified:0,slice:(...args)=>current.slice(...args)}
    d.target(2025)
    await d.load(file('Architecture.rvt',fixture('Format: 2025',512)),template)
    d.choose(1,2)
    assert.match(JSON.stringify(d.get('selection')),/approved template issue/)
    current=new Blob([older])
    await d.prepare()
    assert.equal(d.result(),null)
    assert.equal(d.selection()[1],null)
    assert.equal(d.get('attested').checked,false)
    assert.match(d.rows[1].fault,/changed/)
  })

  test('a corrupt same-name file does not break the queue or prevent recovery',async()=>{
    const d=desk()
    await d.load(file('one.rvt',fixture()),file('ONE.RVT',Buffer.alloc(512)),file('two.rvt',fixture()))
    assert.equal(d.rows[1].info.authority,'unknown')
    assert.equal(d.rows[2].info.authority,'cfb_hint')
    assert.match(d.blockedReason(),/unreadable/)
    d.resetAll()
    await d.load(file('good.rvt',fixture()))
    assert.equal(d.rows[0].info.authority,'cfb_hint')
  })
}
