/** Lossless retained-read transport only. The numeric pool holds IEEE
 * doubles, each index is two big-endian base64 digits. No quantization,
 * input retrieval or executable payloads. Always pass through the same
 * expanded size check and original study schema after unpacking.
 */
import { z } from "zod";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const packed = z.strictObject({
  rings: z.array(z.int().min(3).max(2048)).min(1).max(256),
  ids: z.array(z.string().min(1).max(80)).max(896),
  roles: z.string().max(896).regex(/^[fcr]*$/),
  values: z.string().min(12).max(32768),
  order: z.string().min(12).max(2*(2*2048+5*896)),
});
const error = "Invalid compact corridor survey. Keep complete measured loops, holes and site records.";

function unpack(value: unknown) {
  const parsed=packed.safeParse(value);
  if (!parsed.success) throw Error(error);
  const {rings, ids, roles, values, order}=parsed.data;
  const points=rings.reduce((n,k)=>n+k,0);
  if (points>2048 || ids.length!==roles.length || order.length!==2*(2*points+5*ids.length)
      || ids.some(k=>k!==k.trim()) || new Set(ids).size!==ids.length) throw Error(error);
  const bytes=Buffer.from(values,"base64");
  if (bytes.toString("base64")!==values || bytes.length%8) throw Error(error);
  const count=bytes.length/8;
  const pool=Array.from({length:count},(_,i)=>bytes.readDoubleLE(i*8));
  if (count>4096 || !pool.every(Number.isFinite)) throw Error(error);
  let position=0;
  const seen=new Set<number>();
  function next():number {
    const a=alphabet.indexOf(order[position++]!);
    const b=alphabet.indexOf(order[position++]!);
    const index=a*64+b;
    if (a<0 || b<0 || index>=count) throw Error(error);
    seen.add(index);
    return pool[index]!;
  }
  const loops=rings.map(n=>Array.from({length:n},()=>[next(),next()]));
  const sites=ids.map((id,j)=>({
    id, x:next(), y:next(), nx:next(), ny:next(), aff:next(),
    use:roles[j]==="f"?"fixed":roles[j]==="r"?"review":"clear"
  }));
  if (position!==order.length || seen.size!==count) throw Error(error);
  return {loops,sites};
}

/** Called after resolving a successful, scoped, current read. The outer
 * envelope is already checked for the expected schema and method.
 * Preserve every other field so the normal strict checks still apply.
 */
export function expandCorridorRead(input:Record<string,unknown>) {
  if (input.method!=="corridor_layout" || !Array.isArray(input.items) || input.items.length!==1) return input;
  const row:unknown=input.items[0];
  if (!row || typeof row!=="object" || Array.isArray(row) || !Object.hasOwn(row,"surveyV1")) return input;
  if (Object.hasOwn(row,"loops") || Object.hasOwn(row,"sites") || Object.hasOwn(input,"shared")) throw Error(error);
  const {surveyV1,...rest}=row as Record<string,unknown>;
  return {...input,items:[{...rest,...unpack(surveyV1)}]};
}

export const corridorReadHelp = {
  note: "Optional for a large authorized C# read only. Add this static helper inside the class and return PackCorridor(...). Use complete ordered rings of double[2] vertices in feet, then one unique ID and one role letter per site in the same order as sites. f=fixed, c=clear, r=review. Each site is double[]{x,y,nx,ny,affInches}. Pass method and readOperationId alone. Keep the same units and limits. If still too large use separate disconnected areas only. Never drop sites, round coordinates, bridge gaps or omit reservations to fit.",
  csharp: String.raw`static string PackCorridor(string floor, double cordFt, bool allowReview, bool convenience,
    System.Collections.Generic.IEnumerable<double[][]> loops, string[] ids, string roles,
    double[][] sites, double[] offset = null) {
  const string chars="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var pool=new System.Collections.Generic.Dictionary<double,int>();
  var bytes=new System.Collections.Generic.List<byte>();
  var order=new System.Text.StringBuilder();
  var rings=new System.Collections.Generic.List<string>();
  var names=new System.Collections.Generic.List<string>();
  var culture=System.Globalization.CultureInfo.InvariantCulture;
  string Quote(string s) {
    foreach(char c in s) if(c<32) throw new System.ArgumentException("Control character");
    return "\""+s.Replace("\\","\\\\").Replace("\"","\\\"")+"\"";
  }
  void Add(double[] row,int width) {
    if(row.Length!=width) throw new System.ArgumentException("Row width");
    foreach(double v in row) {
      int i;
      if(!pool.TryGetValue(v,out i)) {
        i=pool.Count;
        if(i>=4096) throw new System.ArgumentException("Split disconnected areas");
        pool.Add(v,i);
        bytes.AddRange(System.BitConverter.GetBytes(v));
      }
      order.Append(chars[i/64]).Append(chars[i%64]);
    }
  }
  if(!System.BitConverter.IsLittleEndian || ids.Length!=sites.Length || roles.Length!=ids.Length)
    throw new System.ArgumentException("Check survey");
  foreach(var ring in loops) {
    rings.Add(ring.Length.ToString(culture));
    foreach(var p in ring) Add(p,2);
  }
  for(int i=0;i<sites.Length;i++) {
    names.Add(Quote(ids[i]));
    Add(sites[i],5);
  }
  if(offset!=null && offset.Length!=2) throw new System.ArgumentException("Check offset");
  string json="{\"schema\":\"operator.power-input.v1\",\"method\":\"corridor_layout\",\"items\":[{"
    +"\"floor\":"+Quote(floor)+",\"cordFt\":"+cordFt.ToString("G17",culture)
    +",\"allowReview\":"+(allowReview?"true":"false")+",\"convenience\":"+(convenience?"true":"false")
    +(offset==null?"":",\"offset\":["+offset[0].ToString("G17",culture)+","+offset[1].ToString("G17",culture)+"]")
    +",\"surveyV1\":{\"rings\":["+string.Join(",",rings)+"],\"ids\":["+string.Join(",",names)+"]"
    +",\"roles\":"+Quote(roles)+",\"values\":\""+System.Convert.ToBase64String(bytes.ToArray())
    +"\",\"order\":\""+order.ToString()+"\"}}]}";
  if(json.Length>32768) throw new System.ArgumentException("Split disconnected areas");
  return json;
}`
} as const;
