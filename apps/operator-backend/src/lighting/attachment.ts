import { TextDecoder } from "node:util";
import { parseWeb } from "./web.js";

// Narrow upload subset. The parser treats the web as data and never follows
// TILT references. Strip *all* free-text headers before handing off the table.
export function decodeIesUpload(bytes:Buffer):string {
  if(bytes.length>131072)throw Error("Use a Type C IES file at most 128 KiB.");
  let data:string;
  try { data=new TextDecoder("utf-8",{fatal:true}).decode(bytes); }
  catch { throw Error("Use UTF-8 or ASCII IES data."); }
  const lines=data.trim().split(/\r\n?|\n/);
  if(!/^(?:IESNA91|IESNA:LM-63-(?:1995|2002))$/i.test(lines[0].trim()) ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(data))
    throw Error("Use plain IESNA91 or LM-63-1995/2002 photometry.");
  parseWeb(data);
  const start=lines.findIndex(line=>/^\s*TILT\s*=/i.test(line));
  return [lines[0].trim(),"TILT=NONE",lines.slice(start+1).join(" ").trim()].join("\n");
}
