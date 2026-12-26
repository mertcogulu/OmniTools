/**
 * Read Rich Text Format (RTF 1.x) into the document model the DOCX writer uses:
 * paragraphs with heading styles and alignment, bold/italic/underline/strike,
 * super/subscript, text sizes, monospace fonts, HYPERLINK fields, Word list tables and old
 * \pn bullets, tables (with horizontal merges) and PNG/JPEG pictures. Text is
 * decoded with the document code page or the font's charset; \u escapes give
 * Unicode. Headers, footers, footnotes, comments and other destinations are
 * skipped. Own code.
 */
import { ToolError } from "@/lib/validation/errors";
import { sameFormat, type Block, type DocxDocument, type DocxMedia, type Paragraph, type Run, type Table } from "./docx";
import { tidyFont } from "./text-font";
import { halfPoints, liftBody, liftBodySize } from "./text-size";

type Format = Omit<Run, "text" | "image">;

interface State {
  dest: "text" | "skip" | "fonttbl" | "stylesheet" | "info" | "title" | "pict" | "fldinst" | "list" | "listlevel" | "listoverride" | "pn";
  b: boolean;
  i: boolean;
  ul: boolean;
  strike: boolean;
  sup: boolean;
  sub: boolean;
  font: number;
  /** Text size in half points (\fs), when the file sets one; text without one is 12 points. */
  fs?: number;
  uc: number;
  href?: string;
  field?: { inst: string };
  // Paragraph properties (RTF keeps them in groups too).
  align?: Paragraph["align"];
  style: number;
  outline: number;
  intbl: boolean;
  ls: number;
  ilvl: number;
  pnBullet?: boolean;
}

const CHARSETS: Record<number, string> = {
  0: "windows-1252",
  77: "macintosh",
  128: "shift_jis",
  129: "euc-kr",
  134: "gbk",
  136: "big5",
  161: "windows-1253",
  162: "windows-1254",
  163: "windows-1258",
  177: "windows-1255",
  178: "windows-1256",
  186: "windows-1257",
  204: "windows-1251",
  222: "windows-874",
  238: "windows-1250",
};
const CODEPAGES: Record<number, string> = { 437: "ibm866", 874: "windows-874", 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5", 10000: "macintosh", 65001: "utf-8" };

function decoderFor(label: string): TextDecoder {
  try {
    return new TextDecoder(label);
  } catch {
    return new TextDecoder("windows-1252");
  }
}

/** Destinations whose content is not document text. */
const SKIP = new Set([
  "colortbl", "header", "headerl", "headerr", "headerf", "footer", "footerl", "footerr", "footerf", "footnote", "annotation", "atnid", "atnauthor", "atrfstart", "atrfend",
  "object", "objdata", "nonshppict", "themedata", "colorschememapping", "datastore", "latentstyles", "rsidtbl", "generator", "xmlnstbl", "mmathPr", "pgdsctbl", "revtbl", "filetbl",
  "userprops", "docvar", "bkmkstart", "bkmkend", "xe", "tc", "listtext", "pntext", "pntxta", "pntxtb", "author", "operator", "company", "subject", "keywords", "comment", "doccomm",
  "creatim", "revtim", "printim", "buptim", "hlinkbase", "fchars", "lchars", "wgrffmtfilter", "passwordhash", "protusertbl", "aftnsep", "aftnsepc", "aftncn", "ftnsep", "ftnsepc", "ftncn",
  "template", "listpicture", "ud", "background", "shpinst", "sp", "sn", "sv", "blipuid", "panose", "falt", "fname", "listname", "leveltext", "levelnumbers", "stylesheetx",
]);
const SYMBOLS: Record<string, string> = { bullet: "•", endash: "–", emdash: "—", lquote: "‘", rquote: "’", ldblquote: "“", rdblquote: "”", enspace: "\u2002", emspace: "\u2003", qmspace: "\u2005", zwj: "\u200d", zwnj: "\u200c", ltrmark: "\u200e", rtlmark: "\u200f" };

export function readRtf(data: Uint8Array): DocxDocument {
  // "{\rtf" possibly after a byte order mark or white space.
  let start = 0;
  while (start < data.length && start < 8 && data[start] !== 0x7b) start++;
  const head = String.fromCharCode(...data.subarray(start, start + 5));
  if (head !== "{\\rtf") throw new ToolError("wrong_format");

  let docDecoder = decoderFor("windows-1252");
  const fontCharset = new Map<number, TextDecoder>();
  const fontMono = new Set<number>();
  const fontNames = new Map<number, string>();
  let defaultFont = 0;
  const styleHeading = new Map<number, number>();
  const listKinds = new Map<number, boolean[]>(); // listid → ordered per level
  const overrides = new Map<number, number>(); // ls → listid
  const media = new Map<string, Uint8Array>();
  const mediaList: DocxMedia[] = [];
  let title = "";
  let skippedImages = 0;

  const blocks: Block[] = [];
  let table: Table | null = null;
  let row: Table["rows"][number]["cells"] = [];
  let cell: Block[] = [];
  let cellDefs: ("first" | "cont" | null)[] = [];
  let pendingMerge: "first" | "cont" | null = null;
  let runs: Run[] = [];

  let st: State = { dest: "text", b: false, i: false, ul: false, strike: false, sup: false, sub: false, font: 0, uc: 1, style: 0, outline: -1, intbl: false, ls: 0, ilvl: 0 };
  const stack: State[] = [];
  // Per-group scratch for destinations that complete when the group closes.
  let fontEntry = { id: -1, charset: -1, name: "" };
  let styleEntry = { id: 0, outline: -1, name: "", para: true };
  let listLevels: boolean[] = [];
  let listId = 0;
  let overrideEntry = { listid: 0, ls: 0 };
  let pict = { kind: "", hex: [] as number[], bin: null as Uint8Array | null };
  let pictNibble = -1;
  let starNext = false;

  const decoder = () => fontCharset.get(st.font) ?? docDecoder;
  let pending: number[] = [];
  const flushBytes = () => {
    if (!pending.length) return;
    const text = decoder().decode(new Uint8Array(pending));
    pending = [];
    addText(text);
  };
  const fmt = (): Format => {
    const f: Format = {};
    if (st.b) f.bold = true;
    if (st.i) f.italic = true;
    if (st.ul) f.underline = true;
    if (st.strike) f.strike = true;
    if (st.sup) f.sup = true;
    else if (st.sub) f.sub = true;
    // Text in the default font (\deff) has no font of its own.
    if (fontMono.has(st.font)) f.mono = true;
    else if (st.font !== defaultFont && fontNames.has(st.font)) f.font = fontNames.get(st.font);
    const size = st.fs === undefined ? undefined : halfPoints(st.fs);
    if (size) f.size = size;
    if (st.href) f.href = st.href;
    return f;
  };
  function addText(text: string) {
    if (!text) return;
    switch (st.dest) {
      case "text": {
        const f = fmt();
        const last = runs[runs.length - 1];
        if (last && sameFormat(last, f)) last.text += text;
        else runs.push({ text, ...f });
        return;
      }
      case "fonttbl": {
        // Entries end with ";" (grouped or not).
        const parts = text.split(";");
        fontEntry.name += parts[0];
        if (parts.length > 1) completeFont();
        return;
      }
      case "stylesheet": {
        const parts = text.split(";");
        styleEntry.name += parts[0];
        if (parts.length > 1) completeStyle();
        return;
      }
      case "title":
        title += text;
        return;
      case "fldinst":
        if (st.field) st.field.inst += text;
        return;
      default:
    }
  }

  function completeFont() {
    if (fontEntry.id < 0) return;
    const name = fontEntry.name.trim();
    if (fontEntry.charset >= 0 && CHARSETS[fontEntry.charset]) fontCharset.set(fontEntry.id, decoderFor(CHARSETS[fontEntry.charset]!));
    if (/courier|consolas|mono|menlo|lucida console/i.test(name)) fontMono.add(fontEntry.id);
    const family = tidyFont(name);
    if (family) fontNames.set(fontEntry.id, family);
    fontEntry = { id: -1, charset: -1, name: "" };
  }
  function completeStyle() {
    const name = styleEntry.name.trim().toLowerCase();
    if (styleEntry.para && styleEntry.id >= 0) {
      const m = /^heading\s*([1-9])$/.exec(name);
      const level = m ? Number(m[1]) : name === "title" ? 1 : styleEntry.outline >= 0 && styleEntry.outline < 9 ? styleEntry.outline + 1 : 0;
      if (level) styleHeading.set(styleEntry.id, level);
    }
    styleEntry = { id: -1, outline: -1, name: "", para: true };
  }

  const finishParagraph = (force = false) => {
    flushBytes();
    const kept = runs.filter((r) => r.image || r.text);
    runs = [];
    const p: Paragraph = { type: "p", heading: 0, runs: kept };
    const h = st.outline >= 0 && st.outline < 9 ? st.outline + 1 : (styleHeading.get(st.style) ?? 0);
    if (h) p.heading = Math.min(6, h);
    if (st.align) p.align = st.align;
    if (!p.heading && st.ls > 0) {
      const kinds = listKinds.get(overrides.get(st.ls) ?? -1);
      p.list = { ordered: kinds ? (kinds[Math.min(st.ilvl, kinds.length - 1)] ?? false) : false, level: Math.min(8, st.ilvl), numId: `rtf${st.ls}` };
    } else if (!p.heading && st.pnBullet !== undefined) p.list = { ordered: !st.pnBullet, level: 0, numId: "rtfpn" };
    if (!kept.length && !force) return null;
    return p;
  };
  const closeTable = () => {
    if (table) {
      if (row.length) table.rows.push({ cells: row });
      if (table.rows.length) blocks.push(table);
    }
    table = null;
    row = [];
    cell = [];
  };
  const endPar = () => {
    const p = finishParagraph();
    if (st.intbl) {
      if (p) cell.push(p);
      return;
    }
    closeTable();
    if (p) blocks.push(p);
  };
  const endCell = () => {
    const p = finishParagraph();
    if (p) cell.push(p);
    table ??= { type: "table", rows: [] };
    const def = cellDefs[row.length + row.reduce((s, c) => s + c.span - 1, 0)];
    if (def === "cont" && row.length) row[row.length - 1]!.span++;
    else row.push({ blocks: cell, span: 1 });
    cell = [];
  };
  const endRow = () => {
    flushBytes();
    if (runs.some((r) => r.text || r.image)) endCell();
    table ??= { type: "table", rows: [] };
    if (row.length) table.rows.push({ cells: row });
    row = [];
  };

  const resetChar = () => {
    st.b = st.i = st.ul = st.strike = st.sup = st.sub = false;
    st.font = defaultFont;
    st.fs = undefined;
  };
  const resetPara = () => {
    st.align = undefined;
    st.style = 0;
    st.outline = -1;
    st.intbl = false;
    st.ls = 0;
    st.ilvl = 0;
    st.pnBullet = undefined;
  };

  const control = (word: string, param: number | null, star: boolean) => {
    const on = param === null || param !== 0;
    // Destinations.
    if (st.dest === "skip") return;
    switch (word) {
      case "fonttbl":
        st.dest = "fonttbl";
        return;
      case "stylesheet":
        st.dest = "stylesheet";
        return;
      case "info":
        st.dest = "info";
        return;
      case "title":
        st.dest = st.dest === "info" ? "title" : "skip";
        return;
      case "pn":
        st.dest = "pn";
        return;
      case "pict":
        st.dest = "pict";
        pict = { kind: "", hex: [], bin: null };
        return;
      case "shppict":
        return;
      case "field":
        st.field = { inst: "" };
        return;
      case "fldinst":
        st.dest = "fldinst";
        return;
      case "fldrslt": {
        const m = /HYPERLINK\s+(?:\\l\s+)?"([^"]*)"/i.exec(st.field?.inst ?? "") ?? /HYPERLINK\s+(\S+)/i.exec(st.field?.inst ?? "");
        const href = m?.[1]?.trim();
        st.href = href && /^(https?:|mailto:)/i.test(href) ? href : undefined;
        st.dest = "text";
        return;
      }
      case "listtable":
      case "listoverridetable":
        return;
      case "list":
        st.dest = "list";
        listLevels = [];
        listId = 0;
        return;
      case "listlevel":
        st.dest = "listlevel";
        listLevels.push(false);
        return;
      case "levelnfc":
      case "levelnfcn":
        if (st.dest === "listlevel") listLevels[listLevels.length - 1] = param !== 23 && param !== 255;
        return;
      case "listid":
        if (st.dest === "list") listId = param ?? 0;
        else if (st.dest === "listoverride") overrideEntry.listid = param ?? 0;
        return;
      case "listoverride":
        st.dest = "listoverride";
        overrideEntry = { listid: 0, ls: 0 };
        return;
      default:
    }
    if (SKIP.has(word) || (star && !["fldinst", "shppict", "listtable", "listoverridetable"].includes(word)) || st.dest === "info") {
      st.dest = "skip";
      return;
    }
    // Table definitions.
    switch (word) {
      case "trowd":
        cellDefs = [];
        pendingMerge = null;
        return;
      case "clmgf":
        pendingMerge = "first";
        return;
      case "clmrg":
        pendingMerge = "cont";
        return;
      case "cellx":
        cellDefs.push(pendingMerge);
        pendingMerge = null;
        return;
      default:
    }
    switch (st.dest) {
      case "fonttbl":
        if (word === "f") fontEntry = { id: param ?? 0, charset: -1, name: "" };
        else if (word === "fcharset") fontEntry.charset = param === 1 || param === 2 ? -1 : (param ?? 0);
        return;
      case "stylesheet":
        if (word === "s") styleEntry = { id: param ?? 0, outline: -1, name: "", para: true };
        else if (word === "cs" || word === "ds" || word === "ts" || word === "tsrowd") styleEntry = { id: -1, outline: -1, name: "", para: false };
        else if (word === "outlinelevel") styleEntry.outline = param ?? -1;
        return;
      case "pict":
        if (word === "pngblip") pict.kind = "png";
        else if (word === "jpegblip") pict.kind = "jpeg";
        else if (/blip$|^wmetafile$|^dibitmap$|^wbitmap$|^macpict$/.test(word)) pict.kind = pict.kind || "other";
        return;
      case "listoverride":
        if (word === "ls") overrideEntry.ls = param ?? 0;
        return;
      case "list":
      case "listlevel":
        return;
      default:
    }
    switch (word) {
      case "ansicpg":
        docDecoder = decoderFor(CODEPAGES[param ?? 1252] ?? `windows-${param ?? 1252}`);
        return;
      case "mac":
        docDecoder = decoderFor("macintosh");
        return;
      case "pc":
        docDecoder = decoderFor("ibm437");
        return;
      case "deff":
        defaultFont = param ?? 0;
        st.font = defaultFont;
        return;
      case "uc":
        st.uc = Math.max(0, param ?? 1);
        return;
      case "par":
      case "sect":
      case "page":
        endPar();
        return;
      case "line":
        flushBytes();
        addText("\n");
        return;
      case "tab":
        flushBytes();
        addText("\t");
        return;
      case "cell":
      case "nestcell":
        endCell();
        return;
      case "row":
      case "nestrow":
        endRow();
        return;
      case "pard":
        flushBytes();
        resetPara();
        return;
      case "plain":
        flushBytes();
        resetChar();
        return;
      case "intbl":
        st.intbl = on;
        return;
      case "qc":
        st.align = "center";
        return;
      case "qr":
        st.align = "right";
        return;
      case "qj":
        st.align = "justify";
        return;
      case "ql":
        st.align = undefined;
        return;
      case "s":
        st.style = param ?? 0;
        return;
      case "outlinelevel":
        st.outline = param ?? -1;
        return;
      case "ls":
        st.ls = param ?? 0;
        return;
      case "ilvl":
        st.ilvl = Math.max(0, param ?? 0);
        return;
      case "pnlvlblt":
        st.pnBullet = true;
        return;
      case "pnlvlbody":
        st.pnBullet = false;
        return;
      default:
    }
    // Character formatting changes flush pending bytes first.
    flushBytes();
    switch (word) {
      case "b":
        st.b = on;
        return;
      case "i":
        st.i = on;
        return;
      case "ul":
      case "uld":
      case "uldb":
      case "uldash":
      case "uldashd":
      case "uldashdd":
      case "ulth":
      case "ulw":
      case "ulwave":
      case "ulhwave":
      case "uldbwave":
        st.ul = on;
        return;
      case "ulnone":
        st.ul = false;
        return;
      case "strike":
      case "striked":
        st.strike = on;
        return;
      case "super":
        st.sup = on;
        st.sub = false;
        return;
      case "sub":
        st.sub = on;
        st.sup = false;
        return;
      case "up":
        st.sup = on;
        return;
      case "dn":
        st.sub = on;
        return;
      case "nosupersub":
        st.sup = st.sub = false;
        return;
      case "f":
        st.font = param ?? 0;
        return;
      case "fs":
        st.fs = param ?? 24;
        return;
      default:
    }
    const sym = SYMBOLS[word];
    if (sym && st.dest === "text") addText(sym);
  };

  let i = start;
  let skipChars = 0;
  const n = data.length;
  let depthGuard = 0;
  while (i < n) {
    const c = data[i]!;
    if (c === 0x7b) {
      // {
      flushBytes();
      skipChars = 0;
      if (++depthGuard > 2000) throw new ToolError("corrupt");
      stack.push(st);
      st = { ...st };
      i++;
      continue;
    }
    if (c === 0x7d) {
      // }
      flushBytes();
      skipChars = 0;
      const closing = st;
      const parent = stack.pop();
      depthGuard--;
      // Complete the destination this group held.
      if (closing.dest === "fonttbl") completeFont();
      else if (closing.dest === "stylesheet" && (styleEntry.name || styleEntry.id > 0)) completeStyle();
      else if (closing.dest === "pn" && parent && parent.dest !== "pn") parent.pnBullet = closing.pnBullet;
      else if (closing.dest === "pict" && parent?.dest !== "pict") {
        const bytes = pict.bin ?? Uint8Array.from(pict.hex);
        if (parent?.dest === "text" && !((pict.kind === "png" || pict.kind === "jpeg") && bytes.length > 8)) skippedImages++;
        else if (parent?.dest === "text") {
          const path = `rtf/image${media.size + 1}.${pict.kind === "jpeg" ? "jpg" : "png"}`;
          media.set(path, bytes);
          mediaList.push({ path, name: path.split("/")[1]!, size: bytes.length, mime: pict.kind === "jpeg" ? "image/jpeg" : "image/png" });
          runs.push({ text: "", image: { path, alt: "" } });
        }
      } else if (closing.dest === "list" && parent?.dest !== "list") {
        if (listId) listKinds.set(listId, listLevels);
      } else if (closing.dest === "listoverride" && parent?.dest !== "listoverride") {
        if (overrideEntry.ls) overrides.set(overrideEntry.ls, overrideEntry.listid);
      }
      st = parent ?? st;
      i++;
      continue;
    }
    if (c === 0x5c) {
      // backslash
      const next = data[i + 1];
      if (next === undefined) break;
      if ((next >= 0x61 && next <= 0x7a) || (next >= 0x41 && next <= 0x5a)) {
        let j = i + 1;
        while (j < n && ((data[j]! >= 0x61 && data[j]! <= 0x7a) || (data[j]! >= 0x41 && data[j]! <= 0x5a)) && j - i < 33) j++;
        const word = String.fromCharCode(...data.subarray(i + 1, j));
        let param: number | null = null;
        if (data[j] === 0x2d || (data[j]! >= 0x30 && data[j]! <= 0x39)) {
          let k = j + (data[j] === 0x2d ? 1 : 0);
          while (k < n && data[k]! >= 0x30 && data[k]! <= 0x39 && k - j < 11) k++;
          param = Number(String.fromCharCode(...data.subarray(j, k)));
          j = k;
        }
        if (data[j] === 0x20) j++;
        i = j;
        if (skipChars > 0) {
          skipChars--;
          continue;
        }
        if (word === "u" && param !== null) {
          flushBytes();
          if (st.dest !== "skip") addText(String.fromCharCode(param < 0 ? param + 65536 : param));
          skipChars = st.uc;
          continue;
        }
        if (word === "bin" && param !== null) {
          const len = Math.max(0, Math.min(param, n - i));
          if (st.dest === "pict") pict.bin = data.slice(i, i + len);
          i += len;
          continue;
        }
        const star = starNext;
        starNext = false;
        control(word, param, star);
        continue;
      }
      i += 2;
      if (next === 0x27) {
        // \'hh
        const hex = String.fromCharCode(data[i] ?? 0, data[i + 1] ?? 0);
        i += 2;
        if (skipChars > 0) {
          skipChars--;
          continue;
        }
        const v = parseInt(hex, 16);
        if (!Number.isNaN(v) && (st.dest === "text" || st.dest === "fonttbl" || st.dest === "stylesheet" || st.dest === "title" || st.dest === "fldinst")) pending.push(v);
        continue;
      }
      if (skipChars > 0) {
        skipChars--;
        continue;
      }
      if (next === 0x2a) {
        starNext = true;
        continue;
      }
      if (st.dest === "skip") continue;
      flushBytes();
      if (next === 0x5c || next === 0x7b || next === 0x7d) addText(String.fromCharCode(next));
      else if (next === 0x7e) addText("\u00a0");
      else if (next === 0x5f) addText("\u2011");
      else if (next === 0x0a || next === 0x0d) endPar();
      // \- (optional hyphen) and others add nothing.
      continue;
    }
    // Plain bytes.
    i++;
    if (c === 0x0a || c === 0x0d) continue;
    if (skipChars > 0) {
      skipChars--;
      continue;
    }
    if (st.dest === "pict") {
      const v = c >= 0x30 && c <= 0x39 ? c - 0x30 : c >= 0x61 && c <= 0x66 ? c - 0x57 : c >= 0x41 && c <= 0x46 ? c - 0x37 : -1;
      if (v >= 0) {
        if (pictNibble < 0) pictNibble = v;
        else {
          pict.hex.push((pictNibble << 4) | v);
          pictNibble = -1;
        }
      }
      continue;
    }
    if (st.dest === "skip" || st.dest === "list" || st.dest === "listlevel" || st.dest === "listoverride") continue;
    if (c === 0x09) {
      flushBytes();
      addText("\t");
    } else if (c >= 0x80) pending.push(c);
    else {
      flushBytes();
      addText(String.fromCharCode(c));
    }
  }
  flushBytes();
  if (runs.some((r) => r.text.trim() || r.image)) endPar();
  closeTable();

  // Paragraph spacing: strip the trailing spaces RTF writers put before \par.
  for (const b of blocks) if (b.type === "p" && b.runs.length) {
    const last = b.runs[b.runs.length - 1]!;
    if (!last.image) last.text = last.text.replace(/[ \u00a0]+$/, "");
  }
  const size = liftBodySize(blocks, 12);
  const font = liftBody(blocks, "font", fontNames.get(defaultFont));
  return { title: title.trim(), blocks, media: mediaList, read: (path) => media.get(path) ?? null, skippedImages, ...(size ? { size } : {}), ...(font ? { font } : {}) };
}
