# PowerShell 7 after the backend build. Exercise only pure triangle math, with no
# Revit handles, worker dispatch, file operations in the code under test or provider calls.
[CmdletBinding()]
param([switch] $FromPipeline)
$ErrorActionPreference = "Stop"
$cases = & node (Join-Path $PSScriptRoot 'emit.mjs') 2024 | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'Build apps/operator-backend before running this test.' }
$body = ($cases | Where-Object Name -eq 'mount-options').Source
# Use the exact calculation and limits from a generated example. Do not compile
# the Revit-specific preamble, geometry acquisition or Execute method here.
function Get-MathSlice([string]$start, [string]$stop) {
    $a = $body.IndexOf($start, [StringComparison]::Ordinal)
    $b = $body.IndexOf($stop, [StringComparison]::Ordinal)
    if ($a -lt 0 -or $b -le $a) { throw 'Check the current generated math boundaries.' }
    return $body.Substring($a, $b - $a)
}
$clip = Get-MathSlice '  const double W=' '  static void TestBodies('
$search = Get-MathSlice '  static void CrossSection(' '  public static string Execute('
if ($clip -notmatch 'W=4d, H=4.5d, Reach=12d' -or ($clip+$search) -match 'Autodesk|Reflection|System\.IO|Document|System\.Net') {
    throw 'Unexpected fixture or dependency.'
}
$unit = @"
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
public static class LocalMountMathCheck {
$clip
$search
  static List<double[]> Run(double[][][][] input, int serving) {
    var tris=new List<double[][]>(); var owners=new List<int>();
    for(int k=0;k<input.Length;k++){
      var m=new Dictionary<int,int>();
      foreach(var t in input[k])AddTriangle(t[0],t[1],t[2],k,tris,owners,m);
    }
    return OptionsAtHeight(tris,owners,serving);
  }
  static double[][][] Face(double left,double right,double bottom,double top,double depth,double slope=0){
    double[] a={left,bottom,depth+slope*left}, b={right,bottom,depth+slope*right};
    double[] c={right,top,depth+slope*right}, d={left,top,depth+slope*left};
    return new[]{new[]{a,b,c},new[]{a,c,d}};
  }
  static void Check(bool actual,string message){if(!actual)throw new Exception(message);}
  public static void Tests(){
    var flat=Face(-10,10,-10,10,0);
    var hint=Run(new[]{flat},1);
    Check(hint.Count==1&&hint[0][5]<1e-6,"centered support");
    var rear=Face(-10,10,-10,10,-6.5);
    var offset=Run(new[]{flat,rear},2);
    Check(offset.Count==1&&offset[0][4]==0,"reject the back of a solid");
    Check(Run(new[]{flat,flat},2).Count==0,"coincident identities");
    Check(Run(new[]{flat,Face(-10,10,-10,10,2)},1).Count==0,"other objects are blockers, never hosts");
    Check(Run(new[]{Face(-6,6,-10,10,13)},1).Count==0,"reach");
    Check(Run(new[]{Face(-6,6,-10,10,0,1)},1).Count==0,"turn limit");
    Check(Run(new[]{Face(-2,2,-1,1,0)},1).Count==0,"not enough height");
    Check(Run(new[]{Face(-1.99,1.99,-6,6,0)},1).Count==0,"plate wider than panel");
    var split=Face(-10,-.1,-8,8,0).Concat(Face(.1,10,-8,8,0)).ToArray();
    var sections=Run(new[]{split},1);
    Check(sections.Count==2&&sections.All(row=>Math.Abs(row[0])>2),"do not span a gap");
    var tiny=Face(-2,2,-2.25,.15,0).Concat(Face(-2,2,.25,2.25,0))
      .Concat(Face(-2,.15,.15,.25,0)).Concat(Face(.25,2,.15,.25,0)).ToArray();
    Check(Run(new[]{tiny},1).Count==0,"opening between sample rays");
    for(int angle=5;angle<=30;angle+=5)foreach(int flip in new[]{-1,1}){
      double slope=flip*Math.Tan(Math.PI*angle/180);
      var tilted=Run(new[]{Face(-10,10,-10,10,3,slope)},1);
      Check(tilted.Count==1&&Math.Abs(tilted[0][2]+slope*tilted[0][3])<1e-6&&
        Math.Abs(tilted[0][1]-tilted[0][0]*slope-3)<1e-5,"sloped returns");
    }
    var corner=Face(-12,0,-7,7,0,-.3).Concat(Face(0,12,-7,7,0,.3)).ToArray();
    var adjacent=Run(new[]{corner},1);
    Check(adjacent.Count==2&&adjacent.All(a=>a[5]>1.99&&a[5]<3.01),"both ends of a divided face");
    var blocked=Run(new[]{flat,Face(-1,1,-4,4,1.2)},1);
    Check(blocked.Count==1&&Math.Abs(blocked[0][0])>3,"move clear of obstruction");
  }
  public static string Measure(string json){
    var input=JsonSerializer.Deserialize<double[][][][]>(json);
    return JsonSerializer.Serialize(Run(input,input.Length));
  }
}
"@
Add-Type -TypeDefinition $unit
[LocalMountMathCheck]::Tests()
if ($FromPipeline) {
    while ($null -ne ($line = [Console]::ReadLine())) { [LocalMountMathCheck]::Measure($line) }
} else {
    Write-Output 'Mounting option math passed. No model or device was opened.'
}
