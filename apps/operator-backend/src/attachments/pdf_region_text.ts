// Pair a detail image with source text in that exact rendered pixel frame.
// Positions are PDF text anchors, not boxes or resolved extension lines.
type Field={str?:unknown;transform?:unknown;dir?:unknown;fontName?:unknown;height?:unknown;width?:unknown};
type Span={index:number;text:string;vertical:boolean;font:string;em:number;advance:number;
  x:number;y:number;dx:number;dy:number};
type Run={first:Span;last:Span;text:string;glyphs:number};
type Located=[number,number,number,number,number,number,string,number|null];

const digit=/^\d$/;
const unitGlyph=/^[0-9.+/'"′″’”−–-]$/;
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);

// Intentionally narrow. Do not search a note for the nearest dimension,
// silently fix improper fractions, or interpret scales, ranges or elevations.
export function imperialDimensionHint(source:string):number|null{
  const raw=source.trim().replace(/[′’]/g,"'").replace(/[″”]/g,'"').replace(/[−–]/g,"-");
  if(!raw||raw.length>48)return null;
  const parts=/^(?:(\d{1,4})'\s*(?:-\s*)?)?(\d{1,4}(?:\.\d{1,4})?)(?:\s+(\d{1,2})\s*\/\s*(\d{1,3}))?\s*"$/.exec(raw);
  if(!parts)return null;
  const feet=Number(parts[1]??0),whole=Number(parts[2]);
  if(parts[1]&&whole>=12)return null;
  let result=12*feet+whole;
  if(parts[3]){
    const n=Number(parts[3]),d=Number(parts[4]);
    if(parts[2]!.includes(".")||!n||n>=d||![2,4,8,16,32,64,128].includes(d))return null;
    result+=n/d;
  }
  return result;
}

function span(field:Field,index:number,t:ArrayLike<number>,scale:number):Span|undefined{
  const m=field.transform;
  if(!Array.isArray(m)||m.length!==6||!m.every(finite))return;
  const [a,b,,,u,v]=m;
  const dx=t[0]!*a+t[2]!*b,dy=t[1]!*a+t[3]!*b;
  const em=Math.hypot(dx,dy);
  const x=t[0]!*u+t[2]!*v+t[4]!,y=t[1]!*u+t[3]!*v+t[5]!;
  const vertical=field.dir==="ttb";
  const extent=vertical?field.height:field.width;
  const advance=finite(extent)?extent*scale:em;
  if(![em,x,y,advance].every(finite)||em<=0||advance<0)return;
  return {index,text:(field.str as string).trim(),vertical,font:String(field.fontName??""),
    x,y,em,dx:dx/em,dy:dy/em,advance};
}

// Revit can emit a dimension in vertical writing mode, one text object per
// glyph. Do not stitch adjacent columns, opposing runs or separate witnesses.
function continuation(a:Span,b:Span){
  if(!(a.vertical&&b.vertical&&unitGlyph.test(a.text)&&unitGlyph.test(b.text))||
    a.font!==b.font||a.index+3<b.index||/["″”]/.test(a.text)||
    Math.abs(a.em-b.em)>.06*a.em||a.dx*b.dx+a.dy*b.dy<.999)return;
  const x=b.x-a.x,y=b.y-a.y;
  const step=x*a.dx+y*a.dy;
  if(step<=0||step>1.14*a.em||Math.abs(x*a.dy-y*a.dx)>.09*a.em)return;
  // Keep visible separation between whole inches and a fractional numerator.
  const space=digit.test(a.text)&&digit.test(b.text)&&step-a.advance>.17*a.em;
  return space?" ":"";
}

export function pdfRegionText(items:readonly unknown[],transform:ArrayLike<number>,width:number,height:number,budget:number){
  if(transform.length!==6||!Array.from(transform).every(finite)||!(width>0&&height>0))return;
  const scale=Math.hypot(transform[0]!,transform[1]!);
  if(!scale||!Number.isFinite(budget)||budget<520)return;
  const runs:Located[]=[];
  let omitted=0,unreadable=0,run:Run|undefined;
  const cap=50_000;
  const block={
    origin:"Top left of this crop in pixels. Rows give first and last PDF item, first x,y, estimated end x,y, text, possible inches.",
    limits:"Source order with inferred glyph spacing. Check characters and follow both extension lines in the image before assigning any value. No inferred device, datum or clearance.",
    scanned:Math.min(items.length,cap),sourceItems:items.length,
    omitted:0,unreadable:0,truncated:false,rows:runs
  };
  let left=Math.min(budget,4600)-JSON.stringify(block).length-50;
  function flush(){
    if(!run)return;
    const {first:a,last:b,text}=run;
    run=undefined;
    const tx=b.x+b.advance*b.dx,ty=b.y+b.advance*b.dy;
    if(Math.max(a.x,tx)<0||Math.min(a.x,tx)>=width||Math.max(a.y,ty)<0||Math.min(a.y,ty)>=height)return;
    if(Math.min(a.x,tx)<0||Math.max(a.x,tx)>=width||Math.min(a.y,ty)<0||Math.max(a.y,ty)>=height||
       text.length>160||runs.length>=64){omitted++;return;}
    const value:Located=[a.index,b.index,Math.round(a.x),Math.round(a.y),Math.round(tx),Math.round(ty),
      text,imperialDimensionHint(text)];
    const n=1+JSON.stringify(value).length;
    if(n>left){omitted++;return;}
    left-=n;
    runs.push(value);
  }
  for(let i=0;i<block.scanned;i++){
    const item=items[i] as Field|undefined;
    if(!item||typeof item.str!=="string"||!item.str.trim())continue;
    const next=span(item,i,transform,scale);
    if(!next){flush();unreadable++;continue;}
    const gap=run&&run.glyphs<40?continuation(run.last,next):undefined;
    if(run&&gap!==undefined){
      run.text+=gap+next.text;
      run.last=next;
      run.glyphs++;
    }else{
      flush();run={first:next,last:next,text:next.text,glyphs:1};
    }
  }
  if(block.scanned<items.length){run=undefined;omitted++;}
  flush();
  block.unreadable=unreadable;
  block.omitted=omitted;
  block.truncated=!!(omitted||unreadable||block.scanned<items.length);
  return block;
}
