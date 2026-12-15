const $=id=>document.getElementById(id)
const el=(tag,text,css)=>{
  const node=document.createElement(tag)
  if(css)node.className=css
  if(text!==undefined)node.textContent=text
  return node
}
const notice=(id,message)=>{$(id).hidden=!message;$(id).textContent=message||""}
const mib=1024*1024
const sizeText=n=>n>=mib?(n/mib).toFixed(1)+" MiB":Math.ceil(n/1024)+" KiB"
const utc=n=>{const t=new Date(n);return Number.isFinite(t.valueOf())?t.toISOString().replace("T"," ").replace(/\.\d+Z$/," UTC"):"Unknown date"}
const fmt=x=>"Revit "+x
const year=()=>Number($("target").value)
const revision=()=>$("revision").value.trim()
const validRevision=()=>/^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/.test(revision())
const rows=[]
let serial=0,pending=Promise.resolve(),task=null,output=null,uploadIssue=""
let archId=null,baseId=null
const byId=id=>rows.find(r=>r.id===id)
const withRole=role=>rows.filter(r=>r.role===role)
const comparable=(a,b)=>a!==b&&a.role===b.role&&a.info?.authority==="cfb_hint"&&b.info?.authority==="cfb_hint"
const sameSource=(a,b)=>comparable(a,b)&&(
  a.file.name.toLowerCase()===b.file.name.toLowerCase()||
  ["metadataHash","documentToken","centralToken"].some(k=>a.info[k]&&a.info[k]===b.info[k]))
const indistinct=(a,b)=>comparable(a,b)&&a.file.name.toLowerCase()===b.file.name.toLowerCase()&&
  a.file.size===b.file.size&&a.file.lastModified===b.file.lastModified&&a.info.metadataHash===b.info.metadataHash
const supported=Boolean(globalThis.crypto?.subtle&&globalThis.Blob?.prototype?.arrayBuffer&&
  globalThis.TextDecoder&&globalThis.AbortSignal?.prototype?.throwIfAborted)
const faults={
  unsupported_fat:"Unsupported or oversized file table.",
  crypto_unavailable:"Browser lacks secure hashing.",
  not_cfb:"Expected a Revit compound document.",
  short_read:"Couldn’t read the selected file.",
  unknown_format:"No reliable embedded format year.",
  invalid_role_or_leaf:"Unsupported name or file extension.",
  ambiguous_format:"Conflicting format evidence."
}
function wipe() {
  task?.abort()
  task=null;output=null
  $("handoff").hidden=true
  $("map").replaceChildren()
  $("json").value=""
  $("preview").open=false
  $("delivery").textContent="";$("key-status").textContent=""
  notice("problem","")
}
function resetChoice(changeIssue=false) {
  wipe()
  $("attested").checked=false
  if(changeIssue)$("revision").value=""
}
function invalid(r){return r.fault||r.info?.authority==="unknown"}
function eligible(r){return r&&r.info?.authority==="cfb_hint"&&!invalid(r)&&r.info.year<=year()}
function blockedReason() {
  if(!supported)return "Use a current desktop browser with secure local file support."
  if(uploadIssue)return "Clear the selection warning before continuing."
  if(rows.some(r=>!r.info&&!r.fault))return "Wait for all local checks to finish."
  if(rows.some(invalid))return "Remove unchecked or unreadable files to continue."
  if(!year())return "Choose the target Revit format for this comparison."
  if(!eligible(byId(archId)))return "Select one architectural reference."
  if(withRole("template").length&&baseId===null)return "Choose a project template or explicitly skip it."
  if(baseId&&!eligible(byId(baseId)))return "Select a supported project template."
  if([byId(archId),byId(baseId)].some(r=>r&&rows.some(other=>indistinct(r,other))))
    return "Remove indistinguishable copies and add the intended file on its own."
  if(!validRevision())return "Enter a revision code using 1–24 allowed characters."
  if(!$("attested").checked)return "Check the issue and confirm your choice."
  return ""
}
function refresh() {
  const reason=blockedReason()
  $("prepare").hidden=Boolean(task)
  $("prepare").disabled=Boolean(reason||output)
  $("working").hidden=!task
  $("next").textContent=task?"Changing any choice cancels this read.":output?"Prepared. A change clears the result.":reason||
    "Only selected files will be read in full, locally, to calculate their SHA-256 fingerprints."
  $("attested").disabled=!eligible(byId(archId))||!validRevision()
  $("revision").setAttribute("aria-invalid",String(Boolean(revision()&&!validRevision())))
}
function textFor(r){
  if(!r)return ""
  if(invalid(r))return r.fault||faults[r.info.reason]||"Cannot verify format. A separate native review is needed."
  if(!r.info)return "Checking metadata…"
  const y=r.info.year
  if(!year())return fmt(y)
  return fmt(y)+(y<year()?" · Upgrade review":y>year()?" · Too new":" · Target year")
}
function summary() {
  const panel=$("selection")
  panel.replaceChildren()
  for(const [label,id] of [["Architecture",archId],["MEP template",baseId]]) {
    const r=byId(id)
    let css="choice"
    if((r&&r.info.year<year())||(!r&&label==="MEP template"))css+=" review"
    const box=el("div",undefined,css)
    box.append(el("b",label))
    if(!r){
      const message=label==="Architecture"?"Select one RVT from the list.":withRole("template").length&&baseId===null?
        "Template decision needed.":"No template selected. Project setup remains open."
      box.append(el("p",message))
    }else{
      box.append(el("strong",r.file.name,"name"),el("p",textFor(r)))
      if(r.role==="template")box.append(el("p","Check the approved template issue separately. Even a matching format year can be out of date."))
      if(r.info.year<year())box.append(el("p","Hold for separate upgrade review on a copy."))
      if(r.info.centralPathRecorded)box.append(el("p","Check the central model and worksharing before use."))
    }
    panel.append(box)
  }
  refresh()
}
function choice(group,value,checked,label,disabled=false) {
  const input=el("input");input.type="radio";input.name=group;input.checked=checked;input.disabled=disabled
  input.value=String(value)
  input.setAttribute("aria-label",label)
  input.addEventListener("change",()=>{
    if(!input.checked)return
    resetChoice(group==="architecture")
    if(group==="architecture")archId=value
    else baseId=value
    for(const r of document.querySelectorAll("#lists .item"))
      r.classList.toggle("chosen",Boolean(r.querySelector("input:checked")))
    summary()
  })
  return input
}
function fileRow(r) {
  const active=r.id===archId||r.id===baseId
  const off=invalid(r)||(year()&&r.info?.year>year())
  const line=el("div",undefined,"item"+(active?" chosen":"")+(off?" unavailable":""))
  const body=el(r.role?"label":"div",undefined,r.role?"":"detail")
  const info=el("span",undefined,"meta")
  if(r.role){
    const name=r.file.name+", "+textFor(r)+", file "+r.id
    body.append(choice(r.role,r.id,active,name,!eligible(r)))
  }
  const title=el("strong",r.file.name,"name");title.dir="auto"
  info.append(title,el("span","#"+r.id+" · "+sizeText(r.file.size)+" · "+utc(r.file.lastModified),"subline"))
  const cls=off?"error":r.info&&year()?(r.info.year<year()?"review":"good"):""
  info.append(el("span",textFor(r),"pill "+cls))
  if(r.info?.centralPathRecorded)info.append(el("span","Central path recorded · verify worksharing.","subline"))
  if(rows.some(t=>indistinct(r,t)))info.append(el("span","Indistinguishable copy. Keep only the intended file.","issue"))
  else if(rows.some(t=>sameSource(r,t))) {
    info.append(el("span","Related candidate. Compare issue records before choosing.","issue"))
    info.append(el("span","Metadata fingerprint "+r.info.metadataHash.slice(0,12),"subline"))
  }
  body.append(info)
  const remove=el("button","×","remove");remove.type="button"
  remove.setAttribute("aria-label","Remove file "+r.id+", "+r.file.name)
  remove.addEventListener("click",()=>{
    const isArch=r.id===archId
    resetChoice(isArch)
    if(isArch)archId=null
    if(r.id===baseId)baseId=null
    rows.splice(rows.indexOf(r),1)
    if(!withRole("template").length)baseId=null
    render();$("pick").focus()
  })
  line.append(body,remove)
  return line
}
function render() {
  const content=$("lists")
  const focus=document.activeElement
  const previous=focus?.name&&content.contains(focus)?[focus.name,focus.value]:null
  content.replaceChildren()
  $("empty").hidden=rows.length>0
  $("clear").hidden=!rows.length&&!uploadIssue
  const pendingCount=rows.filter(r=>!r.info&&!r.fault).length
  $("load").textContent=rows.length?pendingCount?"Checking "+pendingCount+" of "+rows.length+"…":
    rows.length+" local file"+(rows.length===1?"":"s")+" · Embedded format is preliminary.":""
  notice("fileAlert",uploadIssue)
  for(const [role,title]of [["architecture","Architectural reference · Choose one"],["template","Project template"],[null,"Other files · Remove to continue"]]){
    const group=withRole(role)
    if(!group.length)continue
    const box=el("fieldset");box.append(el("legend",title))
    for(const r of group)box.append(fileRow(r))
    if(role==="template"){
      const line=el("div",undefined,"item"+(baseId===0?" chosen":""))
      const label=el("label")
      label.append(choice(role,0,baseId===0,"Skip template"),el("span","Continue without a template"))
      line.append(label);box.append(line)
    }
    content.append(box)
  }
  if(previous)Array.from(content.querySelectorAll("input")).find(x=>x.name===previous[0]&&x.value===previous[1])?.focus({preventScroll:true})
  summary()
}
async function probe(r,signal) {
  return readProjectMetadata({
    role:r.role,name:r.file.name,fileBytes:r.file.size,
    read:async(start,length)=>{
      signal?.throwIfAborted()
      if(!rows.includes(r))throw Error("Removed")
      const data=await r.file.slice(start,start+length).arrayBuffer()
      return new Uint8Array(data)
    }
  })
}
function add(files,other=false) {
  resetChoice()
  if(!supported||uploadIssue)return
  if(other||!files.length||files.length+rows.length>16) {
    uploadIssue=other?"Only individual files are supported. Clear all, then add files instead of folders or links.":
      "Add up to 16 files total. This batch was skipped. Clear all and choose a smaller set."
    render();return
  }
  for(const file of files){
    const role=/\.rvt$/i.test(file.name)?"architecture":/\.rte$/i.test(file.name)?"template":null
    const fault=!role?"Use .rvt project files or .rte project templates.":file.size>maxBytes?"Over the 400 MiB limit.":
      file.size<512?"Empty or truncated file.":/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(file.name)?"Ambiguous display characters in file name.":""
    const r={id:++serial,file,role,fault}
    rows.push(r)
    if(!fault)pending=pending.then(async()=>{
      if(!rows.includes(r))return
      try {r.info=await probe(r)}catch{r.fault="File could not be read."}
      if(rows.includes(r))render()
    })
  }
  render()
}
function resetAll() {
  resetChoice(true)
  rows.length=0;serial=0;archId=null;baseId=null;uploadIssue=""
  $("chooser").value=""
  render()
}
function filename(){return "operator-intake-"+output.code+".json"}
function showOutput() {
  const map=$("map")
  map.replaceChildren()
  for(const r of output.key.files){
    const entry=el("div",undefined,"entry")
    entry.append(el("span",r.alias,"alias"),el("strong",r.localName,"name"),
      el("span",r.fileBytes.toLocaleString()+" bytes · "+fmt(r.formatYear),"subline"),
      el("span","SHA-256 "+r.sha256,"filehash"))
    map.append(entry)
  }
  $("json").value=JSON.stringify(output.manifest,null,2)
  $("handoff").hidden=false
  $("out-title").focus()
}
async function prepare() {
  if(task||output||blockedReason())return
  const current=new AbortController(), signal=current.signal
  task=current
  notice("problem","")
  $("percent").value=0
  refresh()
  const selected=[byId(archId),byId(baseId)].filter(Boolean)
  const total=selected.reduce((sum,r)=>sum+r.file.size,0)
  let bytesDone=0,checking=null
  const code=revision()
  const item={targetYear:year(),files:[]}
  const key={scope:"Local file key. Contains original names. Do not attach to the Operator request.",
    targetYear:year(),revision:code,source:"Coordinator identified the architecture and revision. Format is a metadata hint.",files:[]}
  try{
    for(const r of selected) {
      checking=r
      const arch=r.role==="architecture"
      const alias=arch?"declared-architecture-"+code+".rvt":"declared-template.rte"
      const file=r.file, original=r.info
      const mtime=file.lastModified
      const label=arch?"Architecture":"Template"
      $("operation").textContent="Checking "+label.toLowerCase()+"…"
      const stamp=await hashFile(file,signal,count=>{
        if(signal.aborted)return
        const p=Math.floor((bytesDone+count)*100/total)
        $("operation").textContent=label+" · "+p+"% overall"
        $("percent").value=p
      })
      signal.throwIfAborted()
      const after=await probe(r,signal)
      signal.throwIfAborted()
      if(file.lastModified!==mtime||after.authority!=="cfb_hint"||original.metadataHash!==after.metadataHash||
        original.fileBytes!==after.fileBytes||original.year!==after.year)throw Error("Stale file")
      if(item.files.some(f=>f.stamp===stamp)){
        baseId=null
        $("attested").checked=false
        notice("problem","Both selections have the same content. Choose a different template or continue without one.")
        render();return
      }
      bytesDone+=file.size
      item.files.push({role:r.role,name:alias,stamp,year:after.year,authority:"cfb_hint",
        fileBytes:file.size,centralPathRecorded:after.centralPathRecorded})
      item[arch?"architectureStamp":"templateStamp"]=stamp
      key.files.push({role:r.role,alias,localName:file.name,formatYear:after.year,fileBytes:file.size,modifiedUtc:utc(mtime),sha256:stamp})
    }
    if(task!==current||signal.aborted||blockedReason())return
    output={code,key,manifest:{method:"project_intake",items:[item]}}
    showOutput()
  }catch{
    if(signal.aborted||task!==current)return
    if(checking){
      checking.fault="File changed or could not be read. Remove and select it again."
      if(checking.id===archId){archId=null;$("revision").value=""}
      if(checking.id===baseId)baseId=null
    }
    $("attested").checked=false
    notice("problem","Couldn’t verify the selected file. Remove the flagged row and select a stable local copy.")
    render()
  }finally{
    if(task===current){task=null;refresh()}
  }
}
function download(name,text) {
  const url=URL.createObjectURL(new Blob([text+"\n"],{type:"application/json"}))
  try {
    const a=el("a"); a.download=name;a.href=url
    document.body.append(a);a.click();a.remove()
  } finally {setTimeout(()=>URL.revokeObjectURL(url),2000)}
}
$("target").append(new Option("Choose year",""))
for(let y=2027;y>=2018;y--)$("target").append(new Option(fmt(y),String(y)))
$("target").value=""
$("target").addEventListener("change",()=>{
  resetChoice()
  if(!eligible(byId(archId))){archId=null;$("revision").value=""}
  if(baseId&&!eligible(byId(baseId)))baseId=null
  render()
})
$("revision").addEventListener("input",()=>{resetChoice();refresh()})
$("attested").addEventListener("change",()=>{wipe();refresh()})
$("prepare").addEventListener("click",prepare)
$("cancel").addEventListener("click",()=>{wipe();refresh();$("next").textContent="Read canceled. No manifest prepared.";$("prepare").focus()})
$("pick").addEventListener("click",()=>$("chooser").click())
$("chooser").addEventListener("change",e=>{
  const files=Array.from(e.currentTarget.files||[])
  e.currentTarget.value=""
  if(files.length)add(files)
})
$("clear").addEventListener("click",()=>{resetAll();$("pick").focus()})
window.addEventListener("dragover",e=>{e.preventDefault();$("drop").classList.add("drag")})
window.addEventListener("dragleave",e=>{if(!e.relatedTarget)$("drop").classList.remove("drag")})
window.addEventListener("drop",e=>{
  e.preventDefault()
  $("drop").classList.remove("drag")
  const d=e.dataTransfer
  if(d)add(Array.from(d.files),Array.from(d.items).some(it=>it.kind!=="file"||it.webkitGetAsEntry?.()?.isDirectory))
})
$("copy").addEventListener("click",async()=>{
  if(!output)return
  const snapshot=output
  try{
    await navigator.clipboard.writeText(JSON.stringify(output.manifest,null,2))
    if(output===snapshot)$("delivery").textContent="Manifest copied. Paste it into Operator when ready."
  }catch{
    if(output!==snapshot)return
    $("preview").open=true;$("json").focus();$("json").select()
    $("delivery").textContent="Clipboard unavailable. Copy the selected JSON or save the manifest."
  }
})
$("save").addEventListener("click",()=>{
  if(!output)return
  try{
    download(filename(),JSON.stringify(output.manifest,null,2))
    $("delivery").textContent="Download requested · "+filename()
  }catch{$("delivery").textContent="Couldn’t start download. Copy the JSON instead."}
})
$("key").addEventListener("click",()=>{
  if(!output)return
  try{
    download("PRIVATE-file-key-"+output.code+".json",JSON.stringify(output.key,null,2))
    $("key-status").textContent="Private key download requested. Keep it local."
  }catch{$("key-status").textContent="Couldn’t start the private download."}
})
window.addEventListener("pageshow",e=>{if(e.persisted)resetAll()})
if(!supported){
  notice("fatal","This browser lacks secure local file support. Open the saved page directly in a current version of Chrome or Edge.")
  $("pick").disabled=true
}
resetAll()
