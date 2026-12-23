// Lossless text transport for one bounded ASCII survey item. Encode
// before constructing the outer study reply. Keep its native bound in force.
// Each LZW code uses two JSON-safe symbols. Both dictionaries freeze when full.
const symbols="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%()*,-.:;=?@[]^_{|}~";
const maxRaw=131072,maxWire=32768,maxExpansion=32;

const supply="supply_ports_lzw1",airFloor="air_floor_records_lzw1";
function codec(source:typeof supply|typeof airFloor){
  const isSupply=source===supply;
  const label=isSupply?"supply":"air floor",limit=isSupply?"Limit the supply survey to a smaller branch.":"Use the original air floor pages.";
  return String.raw`
  static string ${isSupply?"PackSupply":"PackFloorRows"}(string raw){
    const string alphabet="${symbols}";
    const int cap=${symbols.length**2};
    if(System.String.IsNullOrEmpty(raw)||raw.Length>${maxRaw})
      throw new System.InvalidOperationException("${limit}");
    var table=new System.Collections.Generic.Dictionary<int,int>(cap-128);
    var codes=new char[System.Math.Min(${maxWire},raw.Length*2)];
    int last=-1,used=0,a=1,b=0;
    for(int i=0;i<=raw.Length;i++){
      int c=i<raw.Length?raw[i]:-1;
      if(c>=128)throw new System.InvalidOperationException("Expected an ASCII ${label} item.");
      if(c>=0){
        a=(a+c)%65521;
        b=(b+a)%65521;
        if(last<0){last=c;continue;}
        int key=last*128+c,code;
        if(table.TryGetValue(key,out code)){last=code;continue;}
        if(table.Count+128<cap)table.Add(key,table.Count+128);
      }
      if(used+2>codes.Length)
        throw new System.InvalidOperationException("${limit}");
      codes[used++]=alphabet[last/alphabet.Length];
      codes[used++]=alphabet[last%alphabet.Length];
      last=c;
    }
    var culture=System.Globalization.CultureInfo.InvariantCulture;
    string item="{\"source\":\"${source}\",\"n\":"+raw.Length.ToString(culture)+
      ",\"sum\":"+((long)b*65536+a).ToString(culture)+",\"data\":\""+new string(codes,0,used)+"\"}";
    if(item.Length>${maxWire}||raw.Length>used*${maxExpansion})
      throw new System.InvalidOperationException("${limit}");
    return item;
  }
`;
}
export const supplyWireCodec=codec(supply);
export const floorWireCodec=codec(airFloor);

function check(ok:unknown):asserts ok{
  if(!ok)throw Error("Use one intact bounded supply survey item.");
}

// Returns the original serialized text. Parse and validate the original
// measurement schema and source binding separately. Adler-32 detects accidental
// corruption only. It is not evidence of provenance.
export function unpackSupply(value:unknown):string{return decode(value,supply);}
export function unpackFloorRows(value:unknown):string{
  try{return decode(value,airFloor);}
  catch{throw Error("Use the intact air_floor measurement for this range.");}
}
function decode(value:unknown,source:typeof supply|typeof airFloor):string{
  check(value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===4&&
    ["source","n","sum","data"].every(k=>Object.hasOwn(value,k)));
  const {source:tag,n,sum,data}=value as Record<string,unknown>;
  check(tag===source&&typeof n==="number"&&Number.isInteger(n)&&n>0&&n<=maxRaw&&
    typeof sum==="number"&&Number.isInteger(sum)&&sum>=0&&sum<=0xffffffff&&
    typeof data==="string"&&data.length<=maxWire&&data.length%2===0&&n<=data.length*maxExpansion&&
    JSON.stringify({source,n,sum,data}).length<=maxWire);
  const words=Array.from({length:128},(_,i)=>String.fromCharCode(i)),written=new Set<number>();
  let prior=-1,raw="";
  for(let i=0;i<data.length;i+=2){
    const h=symbols.indexOf(data[i]),l=symbols.indexOf(data[i+1]),code=h*symbols.length+l;
    check(h>=0&&l>=0&&code<=words.length);
    // The next dictionary entry can be referenced while it is being created.
    // It must then be the previous phrase followed by its own first character.
    check(code<words.length||prior>=0);
    const word=code===words.length?words[prior]+words[prior][0]:words[code];
    check(raw.length+word.length<=n);
    if(prior>=0){
      const key=prior*128+word.charCodeAt(0);
      // A greedy encoder would have extended the previous phrase on a hit.
      check(!written.has(key));
      if(words.length<symbols.length**2){
        written.add(key);
        words.push(words[prior]+word[0]);
      }
    }
    raw+=word;
    prior=code;
  }
  check(raw.length===n);
  let a=1,b=0;
  for(let i=0;i<raw.length;i++){
    a=(a+raw.charCodeAt(i))%65521;
    b=(b+a)%65521;
  }
  check(b*65536+a===sum);
  return raw;
}
