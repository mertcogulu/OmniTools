/**
 * OpenDocument number styles (number:number-style, number:percentage-style, number:currency-style,
 * number:date-style, number:time-style) read as Excel format codes and written from them
 * (unit-tested), so a spreadsheet's number, date and time formats survive between XLSX and ODS.
 * Fractions, embedded text, eras, quarters and weeks are left out.
 */
import { isDateSection, parseDateSection } from "./date-format";
import { CODE_COLORS, sectionParts, splitSections, type SectionParts } from "./num-format";
import { cssColor } from "./text-color";
import { elements, textOf, type XNode } from "./xml";

export const NUMBER_STYLES = new Set(["number:number-style", "number:percentage-style", "number:currency-style", "number:date-style", "number:time-style"]);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const quote = (s: string) => (s ? `"${s.replace(/"/g, "")}"` : "");

/** A date or time style as a code; null for parts a code can't hold. */
function dateCode(st: XNode): string | null {
  // In a time style, the first unit may run past its usual limit (elapsed time, [h]).
  const elapsed = st.name === "number:time-style" && st.attrs["number:truncate-on-overflow"] === "false";
  let first = true;
  let code = "";
  let color = "";
  for (const c of elements(st)) {
    const a = c.attrs;
    const long = a["number:style"] === "long";
    if (c.name === "style:text-properties") {
      const hex = cssColor(a["fo:color"]);
      if (hex && CODE_COLORS[hex]) color = `[${CODE_COLORS[hex]}]`;
    } else if (c.name === "number:year") code += long ? "yyyy" : "yy";
    else if (c.name === "number:month") code += a["number:textual"] === "true" ? (long ? "mmmm" : "mmm") : long ? "mm" : "m";
    else if (c.name === "number:day") code += long ? "dd" : "d";
    else if (c.name === "number:day-of-week") code += long ? "dddd" : "ddd";
    else if (c.name === "number:hours" || c.name === "number:minutes" || c.name === "number:seconds") {
      const unit = c.name === "number:hours" ? "h" : c.name === "number:minutes" ? "m" : "s";
      const part = long ? unit + unit : unit;
      code += elapsed && first ? `[${part}]` : part;
      first = false;
      const places = Math.min(3, Number(a["number:decimal-places"] ?? 0) || 0);
      if (unit === "s" && places) code += "." + "0".repeat(places);
    } else if (c.name === "number:am-pm") code += "AM/PM";
    else if (c.name === "number:text") {
      const t = textOf(c);
      code += /^[\s/:.,-]+$/.test(t) ? t : quote(t);
    } else if (c.name !== "style:map") return null;
  }
  return code ? color + code : null;
}

/** A code's date or time section as a date or time style. */
function dateStyleXml(src: string, name: string): string | null {
  const s = parseDateSection(src);
  if (s.unsupported) return null;
  const long = (yes: boolean) => (yes ? ' number:style="long"' : "");
  const isDate = s.tokens.some((t) => t.t === "y" || t.t === "m" || t.t === "d");
  let elapsed = false;
  let body = "";
  s.tokens.forEach((tok, i) => {
    const next = s.tokens[i + 1];
    if (tok.t === "lit") body += `<number:text>${esc(tok.s)}</number:text>`;
    else if (tok.t === "y") body += `<number:year${long(tok.n > 2)}/>`;
    else if (tok.t === "m") body += `<number:month${long(tok.n === 2 || tok.n >= 4)}${tok.n >= 3 ? ' number:textual="true"' : ""}/>`;
    else if (tok.t === "d") body += tok.n <= 2 ? `<number:day${long(tok.n === 2)}/>` : `<number:day-of-week${long(tok.n >= 4)}/>`;
    else if (tok.t === "h") body += `<number:hours${long(tok.n >= 2)}/>`;
    else if (tok.t === "min") body += `<number:minutes${long(tok.n >= 2)}/>`;
    else if (tok.t === "s") body += `<number:seconds${long(tok.n >= 2)}${next?.t === "frac" ? ` number:decimal-places="${next.n}"` : ""}/>`;
    else if (tok.t === "ampm") body += "<number:am-pm/>";
    else if (tok.t === "elapsed") {
      elapsed = true;
      const el = { h: "hours", m: "minutes", s: "seconds" }[tok.unit];
      body += `<number:${el}${long(tok.n >= 2)}${tok.unit === "s" && next?.t === "frac" ? ` number:decimal-places="${next.n}"` : ""}/>`;
    }
  });
  const kind = isDate ? "number:date-style" : "number:time-style";
  const color = s.color ? `<style:text-properties fo:color="#${s.color.toLowerCase()}"/>` : "";
  return `<${kind} style:name="${name}"${elapsed && !isDate ? ' number:truncate-on-overflow="false"' : ""}>${color}${body}</${kind}>`;
}

/** One style's own section as a code; null if it can't be read. */
function sectionCode(st: XNode | undefined): string | null {
  if (!st || !NUMBER_STYLES.has(st.name)) return null;
  if (st.name === "number:date-style" || st.name === "number:time-style") return dateCode(st);
  let code = "";
  let color = "";
  for (const c of elements(st)) {
    const a = c.attrs;
    if (c.name === "style:text-properties") {
      const hex = cssColor(a["fo:color"]);
      if (hex && CODE_COLORS[hex]) color = `[${CODE_COLORS[hex]}]`;
    } else if (c.name === "number:number") {
      // Without decimal places, a number style is General.
      if (a["number:decimal-places"] === undefined) {
        code += "General";
        continue;
      }
      const dec = Math.min(30, Number(a["number:decimal-places"]) || 0);
      const minDec = Math.min(dec, Number(a["number:min-decimal-places"] ?? dec) || 0);
      const minInt = Math.min(4, Number(a["number:min-integer-digits"] ?? 1) || 0);
      const zeros = "0".repeat(minInt);
      const int = a["number:grouping"] === "true" ? "#,###".slice(0, Math.max(2, 5 - minInt)) + zeros : zeros || "#";
      const factor = Number(a["number:display-factor"] ?? 1);
      const commas = factor > 1 ? Math.round(Math.log10(factor) / 3) : 0;
      code += int + (dec ? "." + "0".repeat(minDec) + "#".repeat(dec - minDec) : "") + ",".repeat(commas);
    } else if (c.name === "number:scientific-number") {
      const dec = Math.min(30, Number(a["number:decimal-places"] ?? 2) || 0);
      const minInt = Math.max(1, Math.min(4, Number(a["number:min-integer-digits"] ?? 1) || 1));
      code += "0".repeat(minInt) + (dec ? "." + "0".repeat(dec) : "") + "E+" + "0".repeat(Math.max(1, Math.min(4, Number(a["number:min-exponent-digits"] ?? 2) || 2)));
    } else if (c.name === "number:text") {
      const t = textOf(c);
      code += st.name === "number:percentage-style" && t.includes("%") ? t.split("%").map(quote).join("%") : quote(t);
    } else if (c.name === "number:currency-symbol") code += quote(textOf(c));
    else if (c.name === "number:fraction") return null;
  }
  return code ? color + code : null;
}

/** A number style as a format code, its mapped styles (value()>=0, value()<0) as sections; undefined for General and others. */
export function odfCode(name: string | undefined, styles: Map<string, XNode>): string | undefined {
  const st = name ? styles.get(name) : undefined;
  const own = sectionCode(st);
  if (!st || own === null) return undefined;
  const maps = elements(st).filter((c) => c.name === "style:map");
  const cond = (m: XNode) => (m.attrs["style:condition"] ?? "").replace(/\s/g, "");
  const applied = (m: XNode | undefined) => (m ? sectionCode(styles.get(m.attrs["style:apply-style-name"] ?? "")) : null);
  const pos = maps.find((m) => cond(m) === "value()>=0" || cond(m) === "value()>0");
  const neg = maps.find((m) => cond(m) === "value()<0");
  let code: string | null = own;
  if (pos && neg) code = [applied(pos), applied(neg)].includes(null) ? null : `${applied(pos)};${applied(neg)};${own}`;
  else if (pos) code = applied(pos) === null ? null : `${applied(pos)};${own}`;
  return code && code !== "General" ? code : undefined;
}

function styleXml(p: SectionParts, name: string, maps: string): string {
  const text = (s: string) => (s ? `<number:text>${esc(s)}</number:text>` : "");
  const kind = p.percent ? "number:percentage-style" : "number:number-style";
  const body = !p.digits
    ? ""
    : p.expDigits
      ? `<number:scientific-number number:decimal-places="${p.decimals}" number:min-integer-digits="${Math.max(1, p.minInt)}" number:min-exponent-digits="${p.expDigits}"/>`
      : `<number:number number:decimal-places="${p.decimals}" number:min-decimal-places="${p.minDecimals}" number:min-integer-digits="${p.minInt}"${p.grouping ? ' number:grouping="true"' : ""}${p.scale ? ` number:display-factor="${1000 ** p.scale}"` : ""}/>`;
  const color = p.color ? `<style:text-properties fo:color="#${p.color.toLowerCase()}"/>` : "";
  return `<${kind} style:name="${name}">${color}${text(p.prefix)}${body}${text(p.suffix)}${maps}</${kind}>`;
}

/** Number styles for a format code under the given name (its sections as name P0, P1 with maps); null if it can't be written. */
export function odfNumberStyles(code: string, name: string): string | null {
  const sections = splitSections(code);
  if (isDateSection(sections[0]!)) return dateStyleXml(sections[0]!, name);
  const parts = sections.slice(0, 3).map(sectionParts);
  if (!parts.length || parts.some((p) => p === null)) return null;
  const [a, b, c] = parts as SectionParts[];
  if (!b) return styleXml(a!, name, "");
  const map = (cond: string, to: string) => `<style:map style:condition="${cond}" style:apply-style-name="${to}"/>`;
  if (!c) return styleXml(a!, `${name}P0`, "") + styleXml(b, name, map("value()&gt;=0", `${name}P0`));
  return styleXml(a!, `${name}P0`, "") + styleXml(b, `${name}P1`, "") + styleXml(c, name, map("value()&gt;0", `${name}P0`) + map("value()&lt;0", `${name}P1`));
}
