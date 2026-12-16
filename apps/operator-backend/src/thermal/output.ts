/** Page full records, with room for the outer study envelope. Limits apply to UTF-8 bytes. */
export function page<T, H extends object>(header:H, records:T[], offset=0, limit=256) {
  if(offset > records.length) throw Error("Page offset is past the end of this study");
  const rows:T[]=[];
  let bytes=Buffer.byteLength(JSON.stringify(header))+128;
  for(const row of records.slice(offset,offset+limit)) {
    bytes+=Buffer.byteLength(JSON.stringify(row))+1;
    if(bytes>21600) {
      if(!rows.length)throw Error("Record too large. Reduce identifier lengths or subdivide the study.");
      break;
    }
    rows.push(row);
  }
  const end=offset+rows.length;
  return {...header, offset, rows, next:end<records.length?end:null};
}
export function requireUnique(values:string[], field:string) {
  if(new Set(values).size!==values.length)throw Error("Duplicate "+field);
}
export const compare = (a:string,b:string)=>a<b?-1:a>b?1:0;
