/** Seeded fake data for testing: names, e-mails on reserved domains, numbers, dates, choices and more (unit-tested). */

export type ColumnType = "id" | "firstName" | "lastName" | "fullName" | "email" | "integer" | "decimal" | "boolean" | "date" | "choice" | "uuid" | "words" | "city" | "country" | "phone";

export interface Column {
  name: string;
  type: ColumnType;
  /** integer, decimal: range; date: ISO dates. */
  min: string;
  max: string;
  /** decimal places, word count. */
  digits: number;
  /** choice: comma-separated values. */
  choices: string;
  /** Share of empty values 0–100. */
  blanks: number;
}

export const COLUMN_TYPES: ColumnType[] = ["id", "firstName", "lastName", "fullName", "email", "integer", "decimal", "boolean", "date", "choice", "uuid", "words", "city", "country", "phone"];

const FIRST = ["Ada", "Alan", "Grace", "Linus", "Ayşe", "Mehmet", "Elif", "Can", "Zeynep", "Emre", "Olga", "Ivan", "Sofia", "Lucas", "Mia", "Noah", "Emma", "Liam", "Yuki", "Kenji", "Amara", "Omar", "Fatima", "Leila", "Diego", "Lucía", "Wei", "Priya", "Arjun", "Hana", "Mateo", "Nora", "Jonas", "Ines", "Kwame", "Sara"];
const LAST = ["Smith", "Yılmaz", "Kaya", "Demir", "Şahin", "Ivanova", "Petrov", "García", "Müller", "Rossi", "Tanaka", "Kim", "Nguyen", "Okafor", "Haddad", "Silva", "Novak", "Johansson", "Dubois", "Kowalski", "Chen", "Patel", "Öztürk", "Jensen", "Moreau", "Costa", "Mensah", "Larsen"];
const CITIES = ["Istanbul", "Ankara", "Izmir", "Berlin", "Paris", "Tokyo", "Lagos", "Toronto", "São Paulo", "Mumbai", "Sydney", "Moscow", "Madrid", "Seoul", "Cairo", "Mexico City", "London", "New York", "Nairobi", "Buenos Aires", "Lisbon", "Oslo"];
const COUNTRIES = ["TR", "DE", "FR", "JP", "NG", "CA", "BR", "IN", "AU", "RU", "ES", "KR", "EG", "MX", "GB", "US", "KE", "AR", "PT", "NO", "IT", "NL"];
const WORDS = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat".split(" ");
/** Domains reserved for examples (RFC 2606), so generated addresses never reach anyone. */
const DOMAINS = ["example.com", "example.org", "example.net"];

/** mulberry32: small, fast, seedable; not for anything secret. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const ascii = (s: string) =>
  s
    .replace(/ı/g, "i")
    .replace(/İ/g, "I")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]/g, "");

export type Value = string | number | boolean | null;

export interface GenerateError {
  column: number;
  error: "bad_range" | "no_choices" | "bad_name" | "duplicate_name";
}

export function validateColumns(cols: Column[]): GenerateError | null {
  const seen = new Set<string>();
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i]!;
    const name = c.name.trim();
    if (!name) return { column: i, error: "bad_name" };
    if (seen.has(name)) return { column: i, error: "duplicate_name" };
    seen.add(name);
    if (c.type === "integer" || c.type === "decimal") {
      const lo = Number(c.min);
      const hi = Number(c.max);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi || (c.type === "integer" && (!Number.isInteger(lo) || !Number.isInteger(hi)))) return { column: i, error: "bad_range" };
    }
    if (c.type === "date") {
      const lo = Date.parse(`${c.min}T00:00:00Z`);
      const hi = Date.parse(`${c.max}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(c.min) || !/^\d{4}-\d{2}-\d{2}$/.test(c.max) || Number.isNaN(lo) || Number.isNaN(hi) || lo > hi) return { column: i, error: "bad_range" };
    }
    if (c.type === "choice" && !c.choices.split(",").some((x) => x.trim())) return { column: i, error: "no_choices" };
  }
  return null;
}

/** Rows of typed values; the same seed always gives the same data. */
export function generateRows(cols: Column[], count: number, seed: number, locale = "en"): Value[][] {
  const r = rng(seed);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const countryNames = (() => {
    try {
      const dn = new Intl.DisplayNames([locale], { type: "region" });
      return (code: string) => dn.of(code) ?? code;
    } catch {
      return (code: string) => code;
    }
  })();
  const rows: Value[][] = [];
  for (let i = 0; i < count; i++) {
    // One person per row, so name and e-mail columns agree.
    const first = pick(FIRST);
    const last = pick(LAST);
    const row: Value[] = [];
    for (const c of cols) {
      if (c.type !== "id" && c.blanks > 0 && r() * 100 < c.blanks) {
        row.push(null);
        continue;
      }
      switch (c.type) {
        case "id":
          row.push(i + 1);
          break;
        case "firstName":
          row.push(first);
          break;
        case "lastName":
          row.push(last);
          break;
        case "fullName":
          row.push(`${first} ${last}`);
          break;
        case "email":
          row.push(`${ascii(first).toLowerCase()}.${ascii(last).toLowerCase()}${Math.floor(r() * 100)}@${pick(DOMAINS)}`);
          break;
        case "integer": {
          const lo = Number(c.min);
          const hi = Number(c.max);
          row.push(lo + Math.floor(r() * (hi - lo + 1)));
          break;
        }
        case "decimal": {
          const lo = Number(c.min);
          const hi = Number(c.max);
          const d = Math.min(10, Math.max(0, c.digits));
          row.push(Number((lo + r() * (hi - lo)).toFixed(d)));
          break;
        }
        case "boolean":
          row.push(r() < 0.5);
          break;
        case "date": {
          const lo = Date.parse(`${c.min}T00:00:00Z`) / 86400000;
          const hi = Date.parse(`${c.max}T00:00:00Z`) / 86400000;
          row.push(new Date((lo + Math.floor(r() * (hi - lo + 1))) * 86400000).toISOString().slice(0, 10));
          break;
        }
        case "choice":
          row.push(pick(c.choices.split(",").map((x) => x.trim()).filter(Boolean)));
          break;
        case "uuid": {
          const h = Array.from({ length: 32 }, () => Math.floor(r() * 16).toString(16));
          h[12] = "4";
          h[16] = "89ab"[Math.floor(r() * 4)]!;
          const s = h.join("");
          row.push(`${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`);
          break;
        }
        case "words":
          row.push(Array.from({ length: Math.min(50, Math.max(1, c.digits)) }, () => pick(WORDS)).join(" "));
          break;
        case "city":
          row.push(pick(CITIES));
          break;
        case "country":
          row.push(countryNames(pick(COUNTRIES)));
          break;
        case "phone":
          // 555-0100 to 555-0199 are reserved for fiction in North America.
          row.push(`+1 ${200 + Math.floor(r() * 800)} 555 01${String(Math.floor(r() * 100)).padStart(2, "0")}`);
          break;
      }
    }
    rows.push(row);
  }
  return rows;
}

export function toJson(cols: Column[], rows: Value[][], style: "pretty" | "compact" | "ndjson"): string {
  const objs = rows.map((row) => Object.fromEntries(cols.map((c, i) => [c.name.trim(), row[i] ?? null])));
  if (style === "ndjson") return objs.map((o) => JSON.stringify(o)).join("\n") + (objs.length ? "\n" : "");
  return JSON.stringify(objs, null, style === "pretty" ? 2 : undefined) + "\n";
}

export const toCells = (rows: Value[][]) => rows.map((row) => row.map((v) => (v === null ? "" : String(v))));
