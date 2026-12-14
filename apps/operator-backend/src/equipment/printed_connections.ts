import { powerConnection } from "./power_connection.js";
import type { Span } from "./schedule.js";
import { normalize, type Field } from "./utility_evidence.js";

const mid = (s: Span) => s[1] + s[3] / 2;
const id = /^(?:(?:equip(?:ment)?|item)(?: id| tag| no| number)?|tag|mark)$/;
const volts = /^(?:v|vac|volts?|voltage|rated volt(?:s|age))$/;
const type = /^(?:(?:electric(?:al)?|power) )?(?:conn|connection) type$/;
const height = /^(?:rough in|ri|r i) (?:ht|height)(?: aff)?$/;
const label = (s: Span) => normalize(s[0]);

// A conservative subset: single-line equipment rows below a unique,
// ordered electrical header. Preserve split column headings and subitem
// letters. Never forward-fill, flatten adjacent tables, or infer a value
// from a missing graphic. For other layouts, use anchored regions instead.
export function printedConnections(spans: Span[], page: number) {
  if (!Number.isSafeInteger(page) || page < 1 || !spans.length || spans.length > 20000 ||
      spans.some(([t, x, y, w]) => !t || t.length > 2048 || ![x, y, w].every(Number.isFinite) || w <= 0)) return;
  const anchors = spans.filter(s => id.test(label(s)));
  if (anchors.length > 32) return;
  const starts = anchors.filter(a => {
    const following = spans.filter(s => Math.abs(s[2] - a[2]) <= 1 && s[1] > a[1]).sort((p, q) => p[1] - q[1]);
    return following.length >= 4 && /^(?:equipment )?description$/.test(label(following[0])) && volts.test(label(following[1]));
  });
  if (starts.length !== 1) return;
  const tag = starts[0], y = tag[2];
  const headers = spans.filter(s => Math.abs(s[2] - y) <= 1 && s[1] > tag[1]).sort((a, b) => a[1] - b[1]);
  if (headers.length > 24) return;
  const [desc, v] = headers;
  if (!desc || !/^(?:equipment )?description$/.test(label(desc)) || !v || !volts.test(label(v))) return;
  const last = headers.findIndex(s => /^(?:remarks?|notes?|comments?)$/.test(label(s)));
  if (last < 3) return;
  const pitch = Math.min(...headers.slice(2, last + 1).map((s, i) => mid(s) - mid(headers[i + 1])));
  if (pitch < 10 || pitch > 240) return;
  const stacked = (s: Span) => {
    const above = spans.filter(t => t[2] < y - 1 && t[2] >= y - 0.43 * pitch && Math.abs(mid(t) - mid(s)) < pitch * 0.29);
    return above.length === 1 ? label(above[0]) + " " + label(s) : "";
  };
  const c = headers.findIndex(s => type.test(label(s)) || label(s) === "type" && type.test(stacked(s)));
  if (c < 2 || (last !== c + 1 && last !== c + 2)) return;
  const conn = headers[c];
  const h = last === c + 2 ? headers[c + 1] : undefined;
  if (h && !height.test(label(h)) && !height.test(stacked(h))) return;
  const end = headers[last], before = h ?? conn;
  const left = mid(tag) - pitch * 0.5;
  const right = mid(end) + (mid(end) - mid(before));
  if (headers.slice(last + 1).some(s => s[1] < right)) return;
  const rowHeads = spans.filter(s => s[2] > y + 1 && Math.abs(mid(s) - mid(tag)) < 0.42 * pitch &&
    /^[A-Z0-9][A-Z0-9._-]{0,19}$/i.test(s[0])).sort((a, b) => a[2] - b[2]);
  if (rowHeads.length < 2 || rowHeads.length > 1500 || rowHeads[0][2] - y > 1.6 * pitch) return;
  const byLine = new Map<number, Span[]>();
  for (const s of spans) if (s[1] >= left && s[1] < right && s[2] > y + 1) {
    if (!byLine.has(s[2])) byLine.set(s[2], []);
    byLine.get(s[2])!.push(s);
  }
  const entries = [];
  const used = new Set<number>();
  for (const [i, t] of rowHeads.entries()) {
    if (i && t[2] - rowHeads[i - 1][2] > 0.85 * pitch) break;
    if (i && t[2] - rowHeads[i - 1][2] < 4) return;
    const row = [t[2] - 1, t[2], t[2] + 1].flatMap(j => byLine.get(j) ?? []).sort((a, b) => a[1] - b[1]);
    if (row[0] !== t || row.length < 2 || row.length > headers.length + 2) return;
    const description = row[1];
    if (description[1] < t[1] + t[3] || description[1] > mid(desc)) return;
    const extra = row.slice(2).filter(s => mid(s) < mid(v) - pitch * 0.65);
    if (extra.length > 1 || extra.some(s => !/^[A-Z]$/.test(s[0]) || mid(s) < mid(desc))) return;
    const first = extra[0] ?? description;
    const body = row.slice(extra.length + 2);
    if (body.some(s => s[1] < first[1] + first[3] - 1)) return;
    const noteStart = mid(before) + 0.5 * pitch;
    const other = body.filter(s => s[1] >= noteStart);
    const columns = headers.slice(1, last);
    const buckets = new Map<Span, Span>();
    for (const s of body.filter(s => s[1] < noteStart)) {
      // Left-justified cells can extend almost half a column either way.
      const column = columns.find(k => s[1] >= mid(k) - pitch * 0.56 && s[1] < mid(k) + pitch * 0.44);
      if (!column || buckets.has(column)) return;
      buckets.set(column, s);
    }
    if (other.length > 1 || other.some(s => s[1] + s[3] > right + 1)) return;
    if (other[0]) buckets.set(end, other[0]);
    const source = (p: Span) => "p" + page + " [" + p[1] + "," + p[2] + "]";
    const fields: Field[] = Array.from(buckets, ([k, s]) => ({
      origin: "schedule", source: source(s), value: s[0],
      name: k === conn ? "Electric connection type" : k === h ? "RI height" : k[0],
    }));
    const value = (s?: Span) => s ? buckets.get(s)?.[0] : undefined;
    if (value(v) && !/^(?:\d{1,4}(?:\s*\/\s*\d{1,4})?\s*(?:V|VAC)?|[-–—]+|N\/A)$/i.test(value(v)!)) return;
    entries.push({ tag: t[0] + (extra[0]?.[0] ?? ""), source: source(t), description: description[0],
      voltage: value(v), connection: value(conn), height: value(h), remarks: value(end),
      powerConnection: powerConnection(fields), fields });
    for (const s of row) used.add(s[2]);
  }
  const bottom = rowHeads[entries.length - 1]?.[2];
  // An interleaved line may change the meaning of an otherwise clean row.
  if ([...byLine.keys()].some(y0 => y0 <= bottom + 2 && !used.has(y0))) return;
  if (entries.filter(q => q.powerConnection && q.voltage).length < 2) return;
  return entries;
}

export function connectionPreview(spans: Span[], page: number) {
  const rows = printedConnections(spans, page);
  if (!rows) return;
  const labels = ["via equipment", "shared outlets", "review", "outlet", "direct", "unknown"];
  const counts = labels.map(key => [key, rows.filter(r => (r.powerConnection?.route ?? "unknown") === key).length] as const)
    .filter(([, n]) => n);
  const lines = [
    "Recognized rows only. Check the original, legend, continuations and revisions. Counts are schedule rows, not field connections.",
    counts.map(([k, n]) => k + " " + n).join(", "),
    "Samples by route. Each shows page position, full item, description, volts, connection, rough-in, remarks."
  ];
  for (const [route] of counts) {
    const r = rows.find(q => (q.powerConnection?.route ?? "unknown") === route)!;
    lines.push(route + " " + JSON.stringify([r.source, r.tag, r.description.slice(0, 54), r.voltage,
      r.connection?.slice(0, 26), r.height?.slice(0, 20), r.remarks?.slice(0, 84)]));
  }
  return { anchor: "Power schedule · PDF p" + page, text: lines.join("\n").slice(0, 1600) };
}
