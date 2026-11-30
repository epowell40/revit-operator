import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
const script=String.raw`
$ErrorActionPreference='Stop';$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($env:BUTTON_SOURCE,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Parser failure'}
$fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-MouseButtonFlagPair'},$true)
Invoke-Expression $fn.Extent.Text
$mouseFlags=@{LeftDown=2;LeftUp=4;RightDown=8;RightUp=16;MiddleDown=32;MiddleUp=64}
$result=@();foreach($button in @('left','right','middle','wheel','back','bogus')){
 try {$flags=Get-MouseButtonFlagPair $button;$result+=@{button=$button;down=$flags.Down;up=$flags.Up;error=$null}}
 catch {$result+=@{button=$button;error=$_.Exception.Message}}
}
@{rows=$result;os_input_sent=$false;parameterValidation=$ast.ParamBlock.Parameters.Where({$_.Name.VariablePath.UserPath -eq 'Button'})[0].Extent.Text}|ConvertTo-Json -Compress -Depth 5
`;
test('actual PowerShell button mapper preserves provider wheel click and rejects unsupported input',{skip:process.platform!=='win32'},()=>{
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:15000,env:{...process.env,BUTTON_SOURCE:fileURLToPath(new URL('../scripts/desktop.ps1',import.meta.url))}});
 assert.equal(r.status,0,r.stderr);const out=JSON.parse(r.stdout);assert.equal(out.os_input_sent,false);
 for(const [button,down,up] of [['left',2,4],['right',8,16],['middle',32,64],['wheel',32,64]]){const row=out.rows.find(x=>x.button===button);assert.equal(row.down,down,button);assert.equal(row.up,up,button);assert.equal(row.error,null);}
 for(const button of ['back','bogus'])assert.match(out.rows.find(x=>x.button===button).error,/Unsupported mouse button/);
 assert.match(out.parameterValidation,/ValidateSet\("left", "right", "middle", "wheel"\)/,'Reject invalid button before any cursor input');
});
