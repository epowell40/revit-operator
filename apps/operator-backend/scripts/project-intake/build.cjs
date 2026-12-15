'use strict'
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto')
const ts=require('typescript')
const get=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replace(/\r\n?/g,'\n').trimEnd()
const hash=(s,fmt='hex')=>crypto.createHash('sha256').update(s,'utf8').digest(fmt)

function assemble() {
  const sources=['file_metadata.ts','shell.html','intake.css','hash.mjs','desk.mjs']
  const assets=Object.fromEntries(sources.map(name=>[name,get(name)]))
  const compiled=ts.transpileModule(assets['file_metadata.ts'],{
    fileName:'file_metadata.ts',reportDiagnostics:true,compilerOptions:{
      target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,newLine:ts.NewLineKind.LineFeed,removeComments:true
    }
  })
  if(compiled.diagnostics.length)throw Error('TypeScript diagnostics in file_metadata.ts')
  const js=[compiled.outputText,assets['hash.mjs'],assets['desk.mjs']].join('\n')
  const css=assets['intake.css']
  if(/<\/script|\bimport\b/i.test(js)||/<\/style|@import|url\s*\(/i.test(css))throw Error('Unexpected inline dependency')
  const parts={JS:js,CSS:css,JS_HASH:hash(js,'base64'),CSS_HASH:hash(css,'base64')}
  const remaining=new Set(Object.keys(parts))
  const html=assets['shell.html'].replace(/%%(\w+)%%/g,(_,key)=>{
    if(!remaining.delete(key))throw Error('Unknown or repeated placeholder '+key)
    return parts[key]
  })+'\n'
  if(remaining.size)throw Error('Missing inline source or integrity placeholder')
  const receipt={name:'Project-intake.html',sha256:hash(html),fileBytes:Buffer.byteLength(html),typescript:ts.version,
    sources:Object.fromEntries(sources.map(name=>[name,hash(assets[name]+'\n')]))}
  return {html,receipt}
}
module.exports={assemble}

if(require.main===module) {
  const check=process.argv[2]==='--check'
  if(process.argv.length!==(check?3:2))throw Error('Usage: node scripts/project-intake/build.cjs [--check]')
  const {html,receipt}=assemble()
  const dest=path.resolve(__dirname,'../../dist/project-intake')
  if(!check)fs.mkdirSync(dest,{recursive:true})
  for(const [name,text]of [[receipt.name,html],['build.json',JSON.stringify(receipt,null,2)+'\n']]) {
    const file=path.join(dest,name)
    if(check) {
      if(fs.readFileSync(file,'utf8')!==text)throw Error('Build mismatch for '+name)
    } else fs.writeFileSync(file,text,'utf8')
  }
  console.log(receipt.sha256,receipt.fileBytes,check?'reproduced':'written')
}
