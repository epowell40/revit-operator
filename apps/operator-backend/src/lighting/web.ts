// Small, strict subset for straight-down, Type C LM-63 data. The
// candela table already describes a complete measured luminaire. The
// header lamp count and lumens are not additional intensity multipliers.
const degrees=Math.PI/180;
const fault=(reason:string)=>new Error("Photometric data. "+reason);

function axis(data:number[],name:string){
  if(data.some((x,i)=>i>0 && x<=data[i-1]))throw fault("Use increasing "+name+" angles.");
}

export function parseWeb(raw:string){
  const lines=raw.trim().split(/\r\n?|\n/);
  const markers=lines.map((s,i)=>/^\s*TILT\s*=/i.test(s)?i:-1).filter(i=>i>=0);
  const start=markers[0];
  if(markers.length!==1||!/^TILT\s*=\s*NONE$/i.test(lines[start].trim()))
    throw fault("Provide one local TILT=NONE table without tilt corrections or external references.");
  const values=lines.slice(start+1).join(" ").trim().split(/[\s,]+/).map(t=>{
    if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(t))throw fault("Invalid numeric token.");
    const x=Number(t);
    if(!Number.isFinite(x)||Math.abs(x)>1e9)throw fault("Invalid number.");
    return x;
  });
  const [lamps,rated,multiplier,n,h,type,units,width,length,height,ballast,second]=values;
  if(!Number.isInteger(n)||!Number.isInteger(h)||n<2||h<1||values.length!==13+n+h+n*h)
    throw fault("Incomplete or extra angles or candela rows.");
  if(type!==1 || ![1,2].includes(units))throw fault("Supply Type C data with known dimensions.");
  if(!(multiplier>0&&multiplier<=1e5&&Number.isInteger(lamps)&&lamps>0&&(rated===-1||rated>0)))
    throw fault("Check source count, lamp lumens and candela multiplier.");
  if(ballast!==1||second!==1)throw fault("Confirm non-unit ballast or legacy factors externally first.");
  const vertical=values.slice(13,13+n);
  const horizontal=values.slice(13+n,13+n+h);
  axis(horizontal,"horizontal");
  axis(vertical,"vertical");
  if(vertical[0]!==0||![90,180].includes(vertical[n-1]))throw fault("Need a downward table starting at nadir.");
  const end=horizontal[h-1];
  if(!(horizontal[0]===0&&[0,90,180,360].includes(end)||horizontal[0]===90&&end===270))
    throw fault("Verify Type C symmetry and angular extent.");
  const cd=values.slice(13+n+h).map(x=>x*multiplier);
  if(cd.some(x=>x<0)||!cd.some(x=>x>0))throw fault("Check for negative or empty intensities.");
  const dimFt=Math.max(Math.abs(width),Math.abs(length),Math.abs(height))*(units===1?1:1/0.3048);
  const warnings:string[]=[];
  if(!dimFt)warnings.push("unknown_luminous_size");
  if(!/^(?:IESNA91|IESNA:LM-63-(?:1995|2002))$/i.test(lines[0].trim()))warnings.push("check_header_edition");
  if(end===360){
    for(const lower of [true,false]){
      if(vertical.some((a,j)=>(a<=90)===lower&&cd[j]!==cd[n*(h-1)+j]))
        warnings.push(lower?"downward_seam":"upper_seam");
    }
  }
  if(horizontal.some((_,i)=>cd[n*i]!==cd[0]))warnings.push("inconsistent_nadir");
  // Integrate solid-angle strips for a rough schedule cross-check only.
  // Trapezoids in azimuth, interpolation linear in vertical angle,
  // with the sin(theta) weight integrated analytically.
  const strips=horizontal.map((_,i)=>{
    let sum=0;
    for(let j=1;j<n;j++){
      const a=vertical[j-1]*degrees, b=vertical[j]*degrees;
      const c=cd[n*i+j-1], d=cd[n*i+j];
      sum+=c*Math.cos(a)-d*Math.cos(b)+(d-c)*(Math.sin(b)-Math.sin(a))/(b-a);
    }
    return sum;
  });
  let integratedLm=strips[0]*2*Math.PI;
  if(h>1){
    integratedLm=0;
    for(let i=1;i<h;i++)integratedLm+=(strips[i-1]+strips[i])*.5*(horizontal[i]-horizontal[i-1])*degrees;
    integratedLm*=360/(end-horizontal[0]);
  }
  return {vertical,horizontal,cd,dimFt,multiplier,warnings,integratedLm};
}

type Web=ReturnType<typeof parseWeb>;

function interval(a:number[],x:number){
  let i=0,j=a.length-1;
  while(j-i>1){
    const m=(i+j)>>1;
    if(a[m]>x)j=m;
    else i=m;
  }
  return {i,j,t:i===j?0:(x-a[i])/(a[j]-a[i])};
}

export function sampleCd(w:Web,angle:number,bearing:number){
  const h=w.horizontal.at(-1)!;
  let a=((bearing%360)+360)%360;
  if(h===0||angle===0)a=w.horizontal[0];
  else if(h===270)a=a<90?180-a:a>270?540-a:a;
  else if(h<360){
    if(a>180)a=360-a;
    if(h===90&&a>90)a=180-a;
  }
  const r=interval(w.horizontal,a),v=interval(w.vertical,angle);
  const at=(i:number)=>{
    const k=i*w.vertical.length;
    return (1-v.t)*w.cd[k+v.i]+v.t*w.cd[k+v.j];
  };
  return (1-r.t)*at(r.i)+r.t*at(r.j);
}
