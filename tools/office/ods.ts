/**
 * Read and write OpenDocument spreadsheets (ODS, ISO/IEC 26300) as sheets of
 * cell text, the model the XLSX reader and writer use: numbers as plain
 * decimals, dates as ISO text ("2024-03-01", "2024-03-01 14:30:00"), times as
 * "14:30:00", booleans as TRUE/FALSE and text as is. Formulas are read as
 * their last calculated values. Own code.
 */
import { zipSync } from "fflate";
import { ToolError } from "@/lib/validation/errors";
import { extractEntry, listZip, type ZipEntry } from "@/tools/archive/zip-reader";
import { EDGES, odfBorder, odfBorderValue, type Edge } from "./cell-border";
import { styleKey, tidyStyle, tidyStyles, type CellStyle, type StyleGrid } from "./cell-style";
import { lengthToWidth, tidyWidths, widthToLength } from "./col-width";
import { ordered, rowMerges, tidyMerges, type MergedRange } from "./merges";
import { cssColor } from "./text-color";
import { NUMBER_STYLES, odfCode, odfNumberStyles } from "./odf-number";
import { isDateCode, isPlainDateCode } from "./num-format";
import { odfText } from "./odt";
import { asNumber, MAX_CELLS, numberText, sheetName, type Sheet, type XlsxBook } from "./xlsx";
import { elements, find, parseXml, type XNode } from "./xml";

const utf8 = new TextDecoder();
const ODS_MIME = "application/vnd.oasis.opendocument.spreadsheet";
const pad = (n: number) => String(n).padStart(2, "0");

/** "PT14H30M05S" (or "P1DT2H") → "14:30:05" ("26:00:00" past a day). */
export function odfDuration(v: string): string {
  const m = /^-?P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(v.trim());
  if (!m) return v;
  const h = Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0);
  return `${pad(h)}:${pad(Number(m[3] ?? 0))}:${pad(Math.round(Number(m[4] ?? 0)))}`;
}

/** "2024-03-01T14:30:00" → "2024-03-01 14:30:00"; midnight drops the time. */
function odfDate(v: string): string {
  const m = /^(-?\d{4,}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(v.trim());
  if (!m) return v;
  const time = m[2] ? `${m[2]}:${m[3]}:${m[4] ?? "00"}` : "";
  return time && time !== "00:00:00" ? `${m[1]} ${time}` : m[1]!;
}

function cellText(cell: XNode): string {
  // ODF collapses literal white space; text:s, text:tab and text:line-break carry it.
  const para = (n: XNode, top = false): string =>
    n.children
      .map((c, i) => {
        if (typeof c === "string") {
          let t = c.replace(/[ \t\r\n]+/g, " ");
          if (top && i === 0) t = t.replace(/^ /, "");
          if (top && i === n.children.length - 1) t = t.replace(/ $/, "");
          return t;
        }
        if (c.name === "text:s") return " ".repeat(Math.min(1000, Math.max(1, Number(c.attrs["text:c"] ?? "1") || 1)));
        if (c.name === "text:tab") return "\t";
        if (c.name === "text:line-break") return "\n";
        if (c.name === "office:annotation") return "";
        return para(c);
      })
      .join("");
  return elements(cell)
    .filter((p) => p.name === "text:p" || p.name === "text:h")
    .map((p) => para(p, true))
    .join("\n");
}

function cellValue(cell: XNode): string {
  const a = cell.attrs;
  switch (a["office:value-type"] ?? a["calcext:value-type"]) {
    case "float":
    case "percentage":
    case "currency":
      return a["office:value"] !== undefined ? numberText(a["office:value"]) : cellText(cell);
    case "date":
      return a["office:date-value"] ? odfDate(a["office:date-value"]) : cellText(cell);
    case "time":
      return a["office:time-value"] ? odfDuration(a["office:time-value"]) : cellText(cell);
    case "boolean":
      return a["office:boolean-value"] === "true" ? "TRUE" : "FALSE";
    default:
      return cellText(cell);
  }
}

/** `widths`: also return the sheets' column widths (Sheet.widths). */
/** A cell style's look from its OpenDocument properties, over what its parent style gave. */
/** The OpenDocument attribute of each edge's border. */
const ODF_EDGE: Record<Edge, string> = { borderTop: "fo:border-top", borderBottom: "fo:border-bottom", borderLeft: "fo:border-left", borderRight: "fo:border-right" };

function cellLook(st: XNode, base: CellStyle, numberFormat: (name: string) => string | undefined): CellStyle {
  const out: CellStyle = { ...base };
  if (st.attrs["style:data-style-name"] !== undefined) out.numFmt = numberFormat(st.attrs["style:data-style-name"]);
  for (const p of elements(st)) {
    const a = p.attrs;
    if (p.name === "style:text-properties") {
      if (a["fo:font-weight"]) out.bold = /^(bold|[6-9]00)$/.test(a["fo:font-weight"]) || undefined;
      if (a["fo:font-style"]) out.italic = a["fo:font-style"] === "italic" || a["fo:font-style"] === "oblique" || undefined;
      if (a["style:text-underline-style"]) out.underline = a["style:text-underline-style"] !== "none" || undefined;
      if (a["style:text-line-through-style"]) out.strike = a["style:text-line-through-style"] !== "none" || undefined;
      if (a["style:use-window-font-color"] === "true") out.color = undefined;
      else if (a["fo:color"]) {
        const c = cssColor(a["fo:color"]);
        // Black is the automatic colour.
        out.color = c && c !== "000000" ? c : undefined;
      }
    } else if (p.name === "style:table-cell-properties") {
      if (a["fo:background-color"]) out.fill = cssColor(a["fo:background-color"]) ?? undefined;
      // fo:border for all four edges, then each edge's own.
      const all = odfBorder(a["fo:border"]);
      if (all !== undefined) for (const e of EDGES) out[e] = all ?? undefined;
      for (const e of EDGES) {
        const line = odfBorder(a[ODF_EDGE[e]]);
        if (line !== undefined) out[e] = line ?? undefined;
      }
    } else if (p.name === "style:paragraph-properties" && a["fo:text-align"]) {
      const t = a["fo:text-align"];
      out.align = t === "start" || t === "left" ? "left" : t === "center" ? "center" : t === "end" || t === "right" ? "right" : undefined;
    }
  }
  // Alignment counts only when it is fixed, not when it follows the value's type.
  const cellProps = elements(st).find((p) => p.name === "style:table-cell-properties");
  if (cellProps?.attrs["style:text-align-source"] === "value-type") out.align = undefined;
  return out;
}

export function readOds(data: Uint8Array, o: { widths?: boolean; styles?: boolean; merges?: boolean } = {}): XlsxBook {
  let entries: ZipEntry[];
  try {
    entries = listZip(data, { maxEntries: 50_000 }).entries;
  } catch {
    throw new ToolError("wrong_format");
  }
  const byName = new Map(entries.map((e) => [e.path, e]));
  const read = (path: string) => {
    const e = byName.get(path);
    if (!e || e.dir) return null;
    if (e.encrypted) throw new ToolError("encrypted");
    return extractEntry(data, e);
  };
  const manifest = read("META-INF/manifest.xml");
  if (manifest && /encryption-data/.test(utf8.decode(manifest))) throw new ToolError("encrypted");
  const mime = read("mimetype");
  if (mime && !utf8.decode(mime).trim().startsWith(ODS_MIME)) throw new ToolError("wrong_format");
  const content = read("content.xml");
  const root = content ? parseXml(utf8.decode(content)) : null;
  const book = root && find(root, "office:spreadsheet");
  if (!book) throw new ToolError("wrong_format");

  // With o.styles: cell styles by name, from content.xml's automatic styles and styles.xml's named
  // ones, each over its parent's.
  const cellStyles = new Map<string, XNode>();
  const numberStyles = new Map<string, XNode>();
  if (o.styles) {
    const stylesFile = read("styles.xml");
    const named = stylesFile ? find(parseXml(utf8.decode(stylesFile)), "office:styles") : undefined;
    for (const group of [named, find(root, "office:automatic-styles")])
      for (const st of group ? elements(group) : []) {
        if (st.name === "style:style" && st.attrs["style:family"] === "table-cell") cellStyles.set(st.attrs["style:name"] ?? "", st);
        else if (NUMBER_STYLES.has(st.name)) numberStyles.set(st.attrs["style:name"] ?? "", st);
      }
  }
  // Dates in year-month-day need no format: that is how their cells are read.
  const numberFormat = (name: string) => {
    const code = odfCode(name, numberStyles);
    return code && !(isDateCode(code) && isPlainDateCode(code)) ? code : undefined;
  };
  const looks = new Map<string, CellStyle | undefined>();
  const lookOf = (name: string | undefined, depth = 0): CellStyle | undefined => {
    if (!name || depth > 20) return undefined;
    if (looks.has(name)) return looks.get(name);
    const st = cellStyles.get(name);
    const look = st ? tidyStyle(cellLook(st, lookOf(st.attrs["style:parent-style-name"], depth + 1) ?? {}, numberFormat)) : undefined;
    looks.set(name, look);
    return look;
  };

  let cells = 0;
  const sheets: Sheet[] = [];
  // Column styles: their names and widths.
  const columnWidths = new Map<string, number>();
  if (o.widths) {
    const styles = find(root, "office:automatic-styles");
    for (const st of styles ? elements(styles) : []) {
      if (st.name !== "style:style" || st.attrs["style:family"] !== "table-column") continue;
      const props = elements(st).find((c) => c.name === "style:table-column-properties");
      const w = lengthToWidth(props?.attrs["style:column-width"]);
      if (w) columnWidths.set(st.attrs["style:name"] ?? "", w);
    }
  }
  for (const table of elements(book)) {
    if (table.name !== "table:table") continue;
    const rows: string[][] = [];
    let emptyRows = 0;
    // With o.styles: the cells that name their style, as [first column, count, style] for rows from `at`.
    const named: { at: number; repeat: number; runs: [number, number, string][] }[] = [];
    // With o.merges: cells spanning others (the cells they cover are table:covered-table-cell).
    const mergeList: MergedRange[] = [];
    const addRow = (row: XNode) => {
      const repeatRows = Math.max(1, Number(row.attrs["table:number-rows-repeated"] ?? "1") || 1);
      const at = rows.length + emptyRows;
      const runs: [number, number, string][] = [];
      let col = 0;
      const values: string[] = [];
      let emptyCells = 0;
      for (const c of elements(row)) {
        if (c.name !== "table:table-cell" && c.name !== "table:covered-table-cell") continue;
        const repeat = Math.max(1, Number(c.attrs["table:number-columns-repeated"] ?? "1") || 1);
        if (o.styles && c.attrs["table:style-name"] && col < 16_384) runs.push([col, repeat, c.attrs["table:style-name"]]);
        if (o.merges && c.name === "table:table-cell") {
          const across = Number(c.attrs["table:number-columns-spanned"] ?? "1") || 1;
          const down = Number(c.attrs["table:number-rows-spanned"] ?? "1") || 1;
          const m = across > 1 || down > 1 ? ordered(at, col, at + down - 1, col + across - 1) : null;
          if (m) mergeList.push(m);
        }
        col += repeat;
        const v = c.name === "table:covered-table-cell" ? "" : cellValue(c);
        if (v === "") {
          emptyCells += repeat;
          continue;
        }
        // Empty cells count only when something follows them.
        for (; emptyCells > 0; emptyCells--) values.push("");
        for (let k = 0; k < Math.min(repeat, 16_384); k++) values.push(v);
        if (values.length > 16_384) throw new ToolError("too_many_entries");
      }
      if (runs.length) named.push({ at, repeat: repeatRows, runs });
      if (!values.length) {
        emptyRows += repeatRows;
        return;
      }
      for (let r = 0; r < Math.min(repeatRows, 1_048_576); r++) {
        for (; emptyRows > 0; emptyRows--) rows.push([]);
        rows.push(r ? [...values] : values);
        cells += values.length;
        if (cells > MAX_CELLS || rows.length > 1_048_576) throw new ToolError("too_many_entries");
      }
    };
    const walk = (x: XNode) => {
      for (const c of elements(x)) {
        if (c.name === "table:table-row") addRow(c);
        else if (c.name === "table:table-header-rows" || c.name === "table:table-row-group" || c.name === "table:table-rows") walk(c);
      }
    };
    walk(table);
    const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
    for (const r of rows) while (r.length < width) r.push("");
    const sheet: Sheet = { name: table.attrs["table:name"] ?? `Sheet${sheets.length + 1}`, rows };
    if (o.merges) {
      const merges = tidyMerges(mergeList, 1_048_576, 16_384);
      if (merges) sheet.merges = merges;
    }
    if (o.widths) {
      // Repeated columns (often a thousand to the sheet's edge) are cut a little past the data.
      const cap = Math.max(width, 64);
      const widths: number[] = [];
      const columns = (x: XNode) => {
        for (const c of elements(x)) {
          if (c.name === "table:table-column") {
            const repeat = Math.max(1, Number(c.attrs["table:number-columns-repeated"] ?? "1") || 1);
            const w = columnWidths.get(c.attrs["table:style-name"] ?? "") ?? 0;
            for (let k = 0; k < repeat && widths.length < cap; k++) widths.push(w);
          } else if (c.name === "table:table-column-group" || c.name === "table:table-header-columns" || c.name === "table:table-columns") columns(c);
        }
      };
      columns(table);
      const tidy = tidyWidths(widths);
      if (tidy) sheet.widths = tidy;
    }
    if (o.styles && cellStyles.size) {
      // Within the data: a cell's own style, else its column's default cell style.
      const colDefault: (string | undefined)[] = [];
      const columns = (x: XNode) => {
        for (const c of elements(x)) {
          if (c.name === "table:table-column") {
            const repeat = Math.max(1, Number(c.attrs["table:number-columns-repeated"] ?? "1") || 1);
            for (let k = 0; k < repeat && colDefault.length < width; k++) colDefault.push(c.attrs["table:default-cell-style-name"]);
          } else if (c.name === "table:table-column-group" || c.name === "table:table-header-columns" || c.name === "table:table-columns") columns(c);
        }
      };
      columns(table);
      const own: ([number, number, string][] | undefined)[] = [];
      for (const n of named) for (let r = n.at; r < Math.min(n.at + n.repeat, rows.length); r++) own[r] = n.runs;
      const grid: StyleGrid = rows.map((_, r) => {
        const names = colDefault.slice();
        for (const [start, count, name] of own[r] ?? []) for (let c = start; c < Math.min(start + count, width); c++) names[c] = name;
        const line: (CellStyle | undefined)[] = [];
        for (let c = 0; c < width; c++) line.push(lookOf(names[c]));
        return line;
      });
      const tidy = tidyStyles(grid);
      if (tidy) sheet.styles = tidy;
    }
    sheets.push(sheet);
  }
  if (!sheets.length) throw new ToolError("wrong_format");
  return { sheets };
}

// ---------------------------------------------------------------- writer

export interface WriteOdsOptions {
  /** Store numbers, ISO dates and times, and TRUE/FALSE with their types. */
  types: boolean;
  /** Bold first row (always text). */
  header: boolean;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
export const ISO_TIME = /^(\d{1,3}):(\d{2})(?::(\d{2}))?$/;

/** Whether ISO text names a real calendar date (and time). */
export function validDate(m: RegExpExecArray): boolean {
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d && (m[4] === undefined || (Number(m[4]) < 24 && Number(m[5]) < 60 && Number(m[6] ?? 0) < 60));
}

export function writeOds(sheets: Sheet[], o: WriteOdsOptions): Uint8Array {
  const used = new Set<string>();
  const enc = new TextEncoder();
  /** Column styles by width (an OpenDocument length). */
  const colStyles = new Map<string, string>();
  const colStyle = (length: string) => {
    let name = colStyles.get(length);
    if (!name) {
      name = `co${colStyles.size + 1}`;
      colStyles.set(length, name);
    }
    return name;
  };

  /** Cell styles for cells with formatting: one per look, date format and header, after the fixed ones (ceH, ceD, ceDT, ceT). */
  const looks = new Map<string, { name: string; look: CellStyle; data: string; header: boolean }>();
  const named = (fixed: string, look: CellStyle | undefined, data = "", header = false) => {
    if (!look) return fixed ? ` table:style-name="${fixed}"` : "";
    const key = `${styleKey(look)}|${data}|${header}`;
    let entry = looks.get(key);
    if (!entry) {
      entry = { name: `ce${looks.size + 1}`, look, data, header };
      looks.set(key, entry);
    }
    return ` table:style-name="${entry.name}"`;
  };
  /** Number styles for the formats used, by code (none for a code they can't hold). */
  const numberStyles = new Map<string, { name: string; xml: string } | null>();
  const numberStyle = (code: string | undefined) => {
    if (!code) return "";
    if (!numberStyles.has(code)) {
      const name = `NF${numberStyles.size + 1}`;
      const xml = odfNumberStyles(code, name);
      numberStyles.set(code, xml ? { name, xml } : null);
    }
    return numberStyles.get(code)?.name ?? "";
  };
  const lookXml = ({ name, look, data, header }: { name: string; look: CellStyle; data: string; header: boolean }) => {
    const bold = look.bold || header;
    const text =
      (bold ? ' fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"' : "") +
      (look.italic ? ' fo:font-style="italic" style:font-style-asian="italic" style:font-style-complex="italic"' : "") +
      (look.underline ? ' style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"' : "") +
      (look.strike ? ' style:text-line-through-style="solid"' : "") +
      (look.color ? ` fo:color="#${look.color.toLowerCase()}"` : "");
    // Borders: one fo:border when the four edges are the same, else each edge's own.
    const lines = EDGES.map((e) => odfBorderValue(look[e]));
    const borders = lines.every((l) => l && l === lines[0]) ? ` fo:border="${lines[0]}"` : EDGES.map((e, i) => (lines[i] ? ` ${ODF_EDGE[e]}="${lines[i]}"` : "")).join("");
    const cell = (look.fill ? ` fo:background-color="#${look.fill.toLowerCase()}"` : "") + borders + (look.align ? ' style:text-align-source="fix" style:repeat-content="false"' : "");
    return (
      `<style:style style:name="${name}" style:family="table-cell" style:parent-style-name="Default"${data ? ` style:data-style-name="${data}"` : ""}>` +
      (cell ? `<style:table-cell-properties${cell}/>` : "") +
      (look.align ? `<style:paragraph-properties fo:text-align="${{ left: "start", center: "center", right: "end" }[look.align]}"/>` : "") +
      (text ? `<style:text-properties${text}/>` : "") +
      "</style:style>"
    );
  };

  const cellXml = (value: string, header: boolean, look?: CellStyle) => {
    if (value === "") return look ? `<table:table-cell${named("", look)}/>` : "<table:table-cell/>";
    const text = value
      .split("\n")
      .map((line) => `<text:p>${odfText(line)}</text:p>`)
      .join("");
    if (header) return `<table:table-cell${named("ceH", look, "", true)} office:value-type="string">${text}</table:table-cell>`;
    if (o.types) {
      const n = asNumber(value);
      if (n !== null) return `<table:table-cell${named("", look, numberStyle(look?.numFmt))} office:value-type="float" office:value="${n}">${text}</table:table-cell>`;
      const d = ISO_DATE.exec(value);
      if (d && validDate(d)) {
        const iso = d[4] ? `${d[1]}-${d[2]}-${d[3]}T${d[4]}:${d[5]}:${d[6] ?? "00"}` : `${d[1]}-${d[2]}-${d[3]}`;
        return `<table:table-cell${named(d[4] ? "ceDT" : "ceD", look, numberStyle(look?.numFmt) || (d[4] ? "N2" : "N1"))} office:value-type="date" office:date-value="${iso}">${text}</table:table-cell>`;
      }
      const t = ISO_TIME.exec(value);
      if (t && Number(t[2]) < 60 && Number(t[3] ?? 0) < 60)
        return `<table:table-cell${named("ceT", look, numberStyle(look?.numFmt) || "N3")} office:value-type="time" office:time-value="PT${pad(Number(t[1]))}H${t[2]}M${t[3] ?? "00"}S">${text}</table:table-cell>`;
      if (value === "TRUE" || value === "FALSE") return `<table:table-cell${named("", look)} office:value-type="boolean" office:boolean-value="${value === "TRUE"}"><text:p>${value}</text:p></table:table-cell>`;
    }
    return `<table:table-cell${named("", look)} office:value-type="string">${text}</table:table-cell>`;
  };

  const tables = sheets
    .map((sheet) => {
      const width = sheet.rows.reduce((w, r) => Math.max(w, r.length), 0);
      // A width the sheet sets is kept; other columns are fitted to their text.
      const set = sheet.widths ?? [];
      const widths = Array.from({ length: Math.max(width, set.length) }, (_, c) =>
        set[c] ? widthToLength(set[c]!) : `${(Math.max(8, Math.min(60, sheet.rows.reduce((w, r) => Math.max(w, Math.min(60, [...(r[c] ?? "")].length)), 0) + 2)) * 0.19).toFixed(3)}cm`,
      );
      const cols = widths.map((w) => `<table:table-column table:style-name="${colStyle(w)}" table:default-cell-style-name="Default"/>`).join("") || '<table:table-column table:default-cell-style-name="Default"/>';
      const styleRows = sheet.styles ?? [];
      // A merged range's top-left cell spans it; the others are covered cells.
      const inRow = rowMerges(sheet.merges);
      const mergeEnd = (sheet.merges ?? []).reduce((end, m) => Math.max(end, m.bottom + 1), 0);
      const rows = Array.from({ length: Math.max(sheet.rows.length, styleRows.length, mergeEnd) }, (_, r) => {
        const row = sheet.rows[r] ?? [];
        const rowStyles = styleRows[r] ?? [];
        const merges = inRow(r);
        let last = row.length;
        while (last > 0 && row[last - 1] === "") last--;
        last = merges.reduce((end, m) => Math.max(end, m.right + 1), Math.max(last, rowStyles.length));
        let cells = "";
        let empty = 0;
        let covered = 0;
        const flush = () => {
          if (empty) cells += empty > 1 ? `<table:table-cell table:number-columns-repeated="${empty}"/>` : "<table:table-cell/>";
          if (covered) cells += covered > 1 ? `<table:covered-table-cell table:number-columns-repeated="${covered}"/>` : "<table:covered-table-cell/>";
          empty = 0;
          covered = 0;
        };
        for (let c = 0; c < last; c++) {
          const m = merges.find((x) => c >= x.left && c <= x.right);
          if (m && (m.top !== r || m.left !== c)) {
            if (empty) flush();
            covered++;
            continue;
          }
          const v = row[c] ?? "";
          const look = rowStyles[c];
          const span = m ? ` table:number-columns-spanned="${m.right - m.left + 1}" table:number-rows-spanned="${m.bottom - m.top + 1}"` : "";
          if (v === "" && !look && !span) {
            if (covered) flush();
            empty++;
            continue;
          }
          flush();
          const xml = cellXml(v, o.header && r === 0, look);
          cells += span ? xml.replace(/^<table:table-cell/, `<table:table-cell${span}`) : xml;
        }
        flush();
        return `<table:table-row>${cells || "<table:table-cell/>"}</table:table-row>`;
      }).join("");
      return `<table:table table:name="${esc(sheetName(sheet.name, used))}">${cols}${rows || "<table:table-row><table:table-cell/></table:table-row>"}</table:table>`;
    })
    .join("");

  const NS =
    'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" office:version="1.3"';
  const dataStyles =
    '<number:date-style style:name="N1"><number:year number:style="long"/><number:text>-</number:text><number:month number:style="long"/><number:text>-</number:text><number:day number:style="long"/></number:date-style>' +
    '<number:date-style style:name="N2"><number:year number:style="long"/><number:text>-</number:text><number:month number:style="long"/><number:text>-</number:text><number:day number:style="long"/><number:text> </number:text><number:hours number:style="long"/><number:text>:</number:text><number:minutes number:style="long"/><number:text>:</number:text><number:seconds number:style="long"/></number:date-style>' +
    '<number:time-style style:name="N3" number:truncate-on-overflow="false"><number:hours number:style="long"/><number:text>:</number:text><number:minutes number:style="long"/><number:text>:</number:text><number:seconds number:style="long"/></number:time-style>';
  const automatic =
    [...colStyles].map(([length, name]) => `<style:style style:name="${name}" style:family="table-column"><style:table-column-properties style:column-width="${length}"/></style:style>`).join("") +
    '<style:style style:name="ceH" style:family="table-cell" style:parent-style-name="Default"><style:text-properties fo:font-weight="bold" style:font-weight-asian="bold" style:font-weight-complex="bold"/></style:style>' +
    '<style:style style:name="ceD" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N1"/><style:style style:name="ceDT" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N2"/><style:style style:name="ceT" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="N3"/>' +
    [...looks.values()].map(lookXml).join("");
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content ${NS}><office:automatic-styles>${dataStyles}${[...numberStyles.values()].map((v) => v?.xml ?? "").join("")}${automatic}</office:automatic-styles><office:body><office:spreadsheet>${tables}</office:spreadsheet></office:body></office:document-content>`;
  const styles = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles ${NS}><office:styles><style:default-style style:family="table-cell"><style:text-properties style:font-name="Liberation Sans" fo:font-size="10pt"/></style:default-style><style:style style:name="Default" style:family="table-cell"/></office:styles></office:document-styles>`;
  const meta = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta ${NS}><office:meta><meta:generator>Tulyra</meta:generator></office:meta></office:document-meta>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?>
<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${ODS_MIME}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="meta.xml" manifest:media-type="text/xml"/></manifest:manifest>`;
  const mtime = new Date(2020, 0, 1);
  // The mimetype entry must come first and be stored uncompressed.
  return zipSync(
    {
      mimetype: [enc.encode(ODS_MIME), { mtime, level: 0 }],
      "META-INF/manifest.xml": [enc.encode(manifest), { mtime }],
      "content.xml": [enc.encode(content), { mtime }],
      "styles.xml": [enc.encode(styles), { mtime }],
      "meta.xml": [enc.encode(meta), { mtime }],
    },
    { level: 6 },
  );
}

