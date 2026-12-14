import { powerConnection } from "./power_connection.js";
import { utils, type WorkBook } from "xlsx";
import { normalize, requirements, serviceFor, type Field, type Service } from "./utility_evidence.js";

type Mapping = { headerRow?: number; room?: string; tag?: string; aliases?: Record<string, Service> };
const isRemark = (s: string) => /^(?:notes?|remarks?|comments?|utilities|utility notes?|utility requirements)$/.test(normalize(s));
const roomHeader = /^(?:rm|room|room no|room number|room id|rm no|space number)$/;
const tagHeader = /^(?:(?:equipment|equip|eq|item|device|fixture)(?: tag| id| no| number| mark| code| name)?|tag|mark|model number)$/;
function record(tag: string, room: string, source: string, fields: Field[]) {
  const connection = powerConnection(fields);
  return { tag, room, source, fields, services: requirements(fields), ...(connection ? { powerConnection: connection } : {}) };
}
type Entry = ReturnType<typeof record>;

/** Inspect one explicitly selected worksheet. Preserve displayed text, blanks,
 * and individual cell addresses. Never propagate utility marks down a group. */
export function readSchedule(book: WorkBook, sheet: string, config: Mapping = {}, limit = 25000) {
  const ws = book.Sheets[sheet];
  if (!ws?.["!ref"]) return;
  const range = utils.decode_range(ws["!ref"]);
  const width = range.e.c - range.s.c + 1;
  if (width > 256 || width < 2 || !Number.isSafeInteger(limit) || limit < 1) return;
  const cell = (r: number, c: number) => utils.encode_cell({ r, c });
  const value = (r: number, c: number) => utils.format_cell(ws[cell(r, c)]).trim();
  const start = config.headerRow === undefined ? range.s.r : config.headerRow - 1;
  const end = config.headerRow === undefined ? Math.min(range.e.r, start + 29) : start;
  if (!Number.isInteger(start) || start < 0 || start > range.e.r) return;
  for (let r = start; r <= end; r++) {
    const headers = Array.from({ length: width }, (_, i) => value(r, range.s.c + i));
    const columns = headers.map((name, i) => ({
      c: i + range.s.c, name, service:
        config.aliases && Object.hasOwn(config.aliases, name) ? config.aliases[name] : serviceFor(name)
    }));
    const tag = columns.filter(({ name }) => config.tag ? name === config.tag : tagHeader.test(normalize(name)));
    const room = columns.filter(({ name }) => config.room ? name === config.room : roomHeader.test(normalize(name)));
    if (tag.length !== 1 || room.length > 1 || (config.room && !room.length) ||
      !columns.some(h => h.service || isRemark(h.name))) continue;
    const rows: Entry[] = [];
    const last = Math.min(range.e.r, r + limit, r + Math.floor(500000 / width));
    const mergedRooms = new Map<number, number>();
    for (const m of ws["!merges"] ?? []) {
      if (m.s.c !== room[0]?.c || m.e.c !== m.s.c || m.s.r <= r) continue;
      for (let i = m.s.r + 1; i <= Math.min(m.e.r, last); i++)mergedRooms.set(i, m.s.r);
    }
    for (let i = r + 1; i <= last; i++) {
      const id = value(i, tag[0].c);
      if (!id || id === tag[0].name) continue;
      const roomRow = mergedRooms.get(i) ?? i;
      const rm = room.length ? value(roomRow, room[0].c) : "";
      const fields = columns.filter(h => h.name).map(({ c, name, service }): Field => {
        const rr = c === room[0]?.c ? roomRow : i;
        return { origin: "schedule", source: sheet + "!" + cell(rr, c), name, value: value(rr, c), service };
      });
      rows.push(record(id, rm, sheet + "!" + cell(i, tag[0].c), fields));
    }
    return { sheet, headerRow: r + 1, rows, truncated: last < range.e.r };
  }
}

/** Budgeted supplement for the existing attachment preview. Keep the original
 * grid intact. Do not cache inferred information in place of native evidence. */
export function schedulePreviews(book: WorkBook) {
  const out: { anchor: string; text: string }[] = [];
  for (const name of book.SheetNames.slice(0, 5)) {
    if (book.Workbook?.Sheets?.[book.SheetNames.indexOf(name)]?.Hidden) continue;
    const sheet = readSchedule(book, name, {}, 50);
    if (!sheet?.rows.length) continue;
    const sample = sheet.rows.filter(row => row.powerConnection || Object.keys(row.services).length).slice(0, 6).map(row => {
      const signals = Object.entries(row.services).map(([service, f]) => [service, f.status,
        ...f.evidence.slice(0, 2).map(e => [e.source, e.name, e.value.slice(0, 90)])]);
      const c = row.powerConnection;
      const route = c ? [{ route: c.route, via: c.via, serves: c.serves, roughInInches: c.roughInInches, sources: c.sources.slice(0, 4) }] : [];
      return JSON.stringify([row.source, row.room, row.tag, signals, ...route]);
    });
    if (!sample.length) continue;
    const text = ["Sample only. Check legend and original cells. Blank means unknown. Columns are cell, room, item, utility clues and any power route.", ...sample].join("\n");
    out.push({ anchor: "Equipment sample · " + name + " · header row " + sheet.headerRow, text: text.length > 1800 ? text.slice(0, 1790) + "…" : text });
    if (out.length === 2) break;
  }
  return out;
}

// PDF text origins in viewport points, top left, scale 1. Keep rows separate
// even for identical tags. An absent anchor is a failed extraction, never a No.
export type Span = [string, number, number, number];
type Box = [number, number, number, number];
type Region = {
  page: number; tag: string; anchor: Box; origin: "schedule" | "cutSheet";
  room?: Box; cells: { name: string; box: Box; service?: Service }[]
};
export function readRegion(pages: Map<number, Span[]>, region: Region) {
  const spans = pages.get(region.page);
  if (!spans) throw Error("Missing page " + region.page);
  const source = (box: Box) => "p" + region.page + " [" + box.join(",") + "]";
  function text(box: Box) {
    const [l, t, r, b] = box;
    if (!box.every(Number.isFinite) || r <= l || b <= t) throw Error("Invalid box");
    return spans!.filter(([, x, y]) => x >= l && x < r && y >= t && y < b)
      .sort((a, b) => a[2] - b[2] || a[1] - b[1]).map(s => s[0]).join(" ").trim();
  }
  if (!region.tag.trim() || text(region.anchor) !== region.tag) throw Error("Check anchor " + source(region.anchor));
  const fields = region.cells.map(({ box, ...field }): Field => ({ ...field, origin: region.origin, source: source(box), value: text(box) }));
  return record(region.tag, region.room ? text(region.room) : "", source(region.anchor), fields);
}
