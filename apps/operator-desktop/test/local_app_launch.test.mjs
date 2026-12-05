import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {execFileSync} from 'node:child_process';

// Execute the production launcher and Start-app selection functions. Installed
// app reads and application launches are spies. The literal-name regression
// runs only the generated filter in PowerShell over synthetic Get-StartApps
// rows; it never enumerates or controls real desktop applications.
const source=readFileSync(new URL('../server.js',import.meta.url),'utf8');
const begin=source.indexOf('async function findInstalledStartApps('),end=source.indexOf('\nfunction screenCenterPoint()',begin);
assert.ok(begin>=0&&end>begin);
function fixture({rows=[],running=[],exists=false,failLaunch=false,actualQuery=false}={}){
 const launches=[],queries=[];
 const context={fs:{existsSync:()=>exists},POWERSHELL_BIN:'mock-powershell',MAX_SHELL_TIMEOUT_MS:30000,
  runningRevitProcessSummary:async()=>running,extractRevitVersion:(q,o)=>o.version||q.match(/20\d{2}/)?.[0]||'',
  knownRevitExecutableForVersion:v=>`C:\\Program Files\\Autodesk\\Revit ${v}\\Revit.exe`,knownRevitExecutableCandidates:()=>[],trimToolText:s=>s||'',
  runShellCommand:async command=>{queries.push(command);
   // Only the generated filter is real PowerShell. Get-StartApps is replaced
   // before evaluation with fixed synthetic rows; application launch stays a
   // spy. No installed-app enumeration or desktop input occurs.
   if(actualQuery){const data=Buffer.from(JSON.stringify(rows)).toString('base64');
    const script=`function Get-StartApps { $rows = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}'))); foreach ($row in $rows) { $row } }; ${command}`;
    return {ok:true,stdout:execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:15000})};
   }
   return {ok:true,stdout:JSON.stringify(rows)};},
  execFileAsync:async(exe,args,options)=>{launches.push({exe,args,options});if(failLaunch)throw Error('synthetic launch failure');return {stdout:'123',stderr:''};}};
 const launch=runInNewContext(source.slice(begin,end)+'\nlaunchLocalApp',context);
 return {launch,launches,queries};
}
for(const [name,id,target,method,options] of [
 ['OpenOffice Draw','{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}\\OpenOffice 4\\program\\sdraw.exe','shell:AppsFolder\\{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}\\OpenOffice 4\\program\\sdraw.exe','start_apps_appid',{}],
 ['Revit 2024','{6D809377-6AF0-444B-8957-A3773F02200E}\\Autodesk\\Revit 2024\\Revit.exe','shell:AppsFolder\\{6D809377-6AF0-444B-8957-A3773F02200E}\\Autodesk\\Revit 2024\\Revit.exe','start_apps_appid_version_pinned',{version:'2024',version_required:true}],
 ['Synthetic Editor','C:\\Program Files\\Synthetic\\editor.exe','C:\\Program Files\\Synthetic\\editor.exe','start_apps_executable',{}],
 ['Synthetic Network Editor','\\\\server\\apps\\editor.exe','\\\\server\\apps\\editor.exe','start_apps_executable',{}],
 ['Calculator','Microsoft.WindowsCalculator_8wekyb3d8bbwe!App','shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App','start_apps_appid',{}],
 ['Relative Editor','relative\\editor.exe','shell:AppsFolder\\relative\\editor.exe','start_apps_appid',{}],
 ['Drive-relative Editor','C:editor.exe','shell:AppsFolder\\C:editor.exe','start_apps_appid',{}],
 ['Quoted Editor',"Vendor.Editor's.App","shell:AppsFolder\\Vendor.Editor's.App",'start_apps_appid',{}]
])test('actual Start-app launcher selects registered identity: '+name,async()=>{
 const f=fixture({rows:[{Name:name,AppID:id}]}),r=await f.launch(name,options);
 assert.equal(r.ok,true);assert.equal(r.launched_target,target);assert.equal(r.launch_method,method);
 assert.equal(f.launches.length,1);assert.equal(f.launches[0].exe,'mock-powershell');
 assert.equal(f.launches[0].args.at(-1),`Start-Process -FilePath '${target.replaceAll("'","''")}'`);
 assert.equal(f.launches[0].options.windowsHide,true);
 if(options.version_required){assert.equal(r.target_version,'2024');assert.equal(r.version_required,true);}
});
test('actual launcher prefers exact name over broad match',async()=>{
 const f=fixture({rows:[{Name:'Editor Legacy',AppID:'Other.App'},{Name:'Editor',AppId:'Exact.App'}]});
 assert.equal((await f.launch('Editor')).launched_target,'shell:AppsFolder\\Exact.App');assert.equal(f.launches.length,1);
});

test('actual generated Start-app filter treats names as literal text, not regex',async()=>{
 for(const name of ['LibreOffice Writer (CodexMaterials)','Editor [2026]','CAD++','Tools.v2',"Vendor's $Editor"]){
  const f=fixture({rows:[{Name:name,AppID:'Synthetic.Expected'},{Name:'Unrelated Editor',AppID:'Synthetic.Other'}],actualQuery:true});
  const r=await f.launch(name);
  assert.equal(r.ok,true,`literal registered name: ${name}`);
  assert.equal(r.matched_name,name);assert.equal(f.launches.length,1);
  assert.equal(r.launched_target,'shell:AppsFolder\\Synthetic.Expected');
 }
 const partial=fixture({rows:[{Name:'OpenOffice Draw',AppID:'Synthetic.Draw'},{Name:'Other',AppID:'Synthetic.Other'}],actualQuery:true});
 assert.equal((await partial.launch('openoffice')).matched_name,'OpenOffice Draw');
 const absent=fixture({rows:[{Name:'Editor 2026',AppID:'Synthetic.Other'}],actualQuery:true});
 assert.equal((await absent.launch('[2026]')).ok,false);assert.equal(absent.launches.length,0);
});
test('missing or empty installed identity never dispatches',async()=>{
 for(const rows of [[],[{Name:'Editor',AppID:''}]]){const f=fixture({rows});assert.equal((await f.launch('Editor')).ok,false);assert.equal(f.launches.length,0);}
});
test('launch failure is propagated without a guessed path or duplicate launch',async()=>{
 const f=fixture({rows:[{Name:'Editor',AppID:'Vendor.Editor'}],failLaunch:true});
 await assert.rejects(f.launch('Editor'),/synthetic launch failure/);assert.equal(f.launches.length,1);
});
test('explicit Revit year cannot fall back to another version',async()=>{
 const f=fixture({rows:[{Name:'Revit 2023',AppID:'Other.Revit'}]});const r=await f.launch('Revit 2024',{version:'2024',version_required:true});
 assert.equal(r.ok,false);assert.equal(r.target_version,'2024');assert.equal(f.launches.length,0);
});
test('existing exact Revit version is retained without launching',async()=>{
 const f=fixture({running:[{version:'2024',process_id:123,executable_path:'C:\\Revit2024.exe'}]});const r=await f.launch('Revit 2024',{version:'2024'});
 assert.equal(r.launch_method,'existing_revit_executable_version_pinned');assert.equal(f.launches.length,0);assert.equal(f.queries.length,0);
});
test('known exact Revit path remains the preferred launch route',async()=>{
 const f=fixture({exists:true});const r=await f.launch('Revit 2024',{version:'2024'});
 assert.equal(r.launch_method,'known_revit_executable_version_pinned');assert.equal(r.process_id,123);assert.equal(f.launches.length,1);assert.equal(f.queries.length,0);
});
