/**
 * AES-GCM file encryption, password strength and entropy, CSP and Permissions-Policy builders (unit-tested).
 */

/* ---------- AES-256-GCM file container ---------- */

/**
 * Layout (all integers big-endian):
 *   0  magic "TLYA" (4 bytes)   4  version = 1 (1 byte)   5  PBKDF2-SHA-256 iterations (uint32)
 *   9  salt (16 bytes)          25 IV (12 bytes)          37 AES-256-GCM ciphertext + 16-byte tag
 * Plaintext: name length (uint16) · UTF-8 file name · file bytes.
 */
export const MAGIC = [0x54, 0x4c, 0x59, 0x41];
export const VERSION = 1;
export const ITERATIONS = 600_000;
export const HEADER_BYTES = 37;
export const ENC_EXTENSION = ".tlya";

async function deriveKey(password: string, salt: Uint8Array, iterations: number, usage: KeyUsage) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, base, { name: "AES-GCM", length: 256 }, false, [usage]);
}

export async function encryptFile(data: Uint8Array, name: string, password: string, iterations = ITERATIONS): Promise<Uint8Array> {
  const nameBytes = new TextEncoder().encode(name.slice(0, 255));
  const plain = new Uint8Array(2 + nameBytes.length + data.length);
  new DataView(plain.buffer).setUint16(0, nameBytes.length);
  plain.set(nameBytes, 2);
  plain.set(data, 2 + nameBytes.length);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, iterations, "encrypt");
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
  const out = new Uint8Array(HEADER_BYTES + cipher.length);
  out.set(MAGIC, 0);
  out[4] = VERSION;
  new DataView(out.buffer).setUint32(5, iterations);
  out.set(salt, 9);
  out.set(iv, 25);
  out.set(cipher, HEADER_BYTES);
  return out;
}

export type DecryptResult = { ok: true; name: string; data: Uint8Array } | { ok: false; error: "not_ours" | "version" | "wrong_password" };

export const isEncrypted = (b: Uint8Array) => b.length >= HEADER_BYTES + 16 && MAGIC.every((m, i) => b[i] === m);

export async function decryptFile(blob: Uint8Array, password: string): Promise<DecryptResult> {
  if (!isEncrypted(blob)) return { ok: false, error: "not_ours" };
  if (blob[4] !== VERSION) return { ok: false, error: "version" };
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const iterations = view.getUint32(5);
  if (iterations < 1 || iterations > 10_000_000) return { ok: false, error: "not_ours" };
  const key = await deriveKey(password, blob.slice(9, 25), iterations, "decrypt");
  let plain: Uint8Array;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: blob.slice(25, 37) }, key, blob.slice(HEADER_BYTES)));
  } catch {
    return { ok: false, error: "wrong_password" };
  }
  const len = new DataView(plain.buffer).getUint16(0);
  if (2 + len > plain.length) return { ok: false, error: "not_ours" };
  return { ok: true, name: new TextDecoder().decode(plain.subarray(2, 2 + len)), data: plain.slice(2 + len) };
}

/* ---------- entropy ---------- */

export const CHAR_CLASSES = { lower: 26, upper: 26, digits: 10, symbols: 33 } as const;
export type CharClass = keyof typeof CHAR_CLASSES;

/** Character classes present in a text, and the pool size they imply (other characters add 100 as a rough allowance). */
export function poolOf(text: string): { classes: CharClass[]; pool: number; other: boolean } {
  const classes: CharClass[] = [];
  if (/[a-z]/.test(text)) classes.push("lower");
  if (/[A-Z]/.test(text)) classes.push("upper");
  if (/\d/.test(text)) classes.push("digits");
  if (/[!-/:-@[-`{-~ ]/.test(text)) classes.push("symbols");
  const other = /[^\x20-\x7e]/u.test(text);
  return { classes, pool: classes.reduce((s, c) => s + CHAR_CLASSES[c], 0) + (other ? 100 : 0), other };
}

/** Bits of entropy of a secret chosen uniformly at random: length × log2(pool). */
export const entropyBits = (length: number, pool: number) => (length > 0 && pool > 1 ? length * Math.log2(pool) : 0);

/** Seconds to try half of 2^bits guesses at `perSecond`. */
export const crackSeconds = (bits: number, perSecond: number) => 2 ** (bits - 1) / perSecond;

/** Guess rates for the time-to-crack table, per second. */
export const ATTACKS = { onlineThrottled: 100 / 3600, online: 10, offlineSlow: 1e4, offlineFast: 1e10 } as const;
export type Attack = keyof typeof ATTACKS;

/** Largest whole unit for a duration: [value, unit]; "instant" under a second, "centuries" past 100 years. */
export function humanDuration(seconds: number): [number, "instant" | "seconds" | "minutes" | "hours" | "days" | "months" | "years" | "centuries"] {
  if (!(seconds >= 1)) return [0, "instant"];
  const units: [number, "seconds" | "minutes" | "hours" | "days" | "months" | "years"][] = [
    [31_557_600, "years"],
    [2_629_800, "months"],
    [86_400, "days"],
    [3600, "hours"],
    [60, "minutes"],
    [1, "seconds"],
  ];
  if (seconds >= 100 * 31_557_600) return [Math.floor(seconds / (100 * 31_557_600)), "centuries"];
  for (const [s, u] of units) if (seconds >= s) return [Math.floor(seconds / s), u];
  return [Math.floor(seconds), "seconds"];
}

/* ---------- strength (pattern-aware estimate) ---------- */

/** Very common passwords and words (compiled for this project; a short list, not a breach corpus). */
export const COMMON = (
  "123456 password 12345678 qwerty 123456789 12345 1234 111111 1234567 dragon 123123 baseball abc123 football monkey letmein 696969 shadow master 666666 qwertyuiop " +
  "123321 mustang 1234567890 michael 654321 superman 1qaz2wsx 7777777 121212 000000 qazwsx 123qwe killer trustno1 jordan jennifer zxcvbnm asdfgh hunter buster soccer " +
  "harley batman andrew tigger sunshine iloveyou 2000 charlie robert thomas hockey ranger daniel starwars klaster 112233 george computer michelle jessica pepper 1111 " +
  "zxcvbn 555555 11111111 131313 freedom 777777 pass maggie 159753 aaaaaa ginger princess joshua cheese amanda summer love ashley nicole chelsea biteme matthew access " +
  "yankees 987654321 dallas austin thunder taylor matrix welcome admin administrator login passw0rd password1 qwerty123 iloveyou1 secret letmein1 monkey1 dragon1 " +
  "football1 baseball1 abcdef abcd1234 hello hello123 whatever flower lovely charlie1 sifre parola sifre123 parola123 galatasaray fenerbahce besiktas istanbul ankara"
).split(" ");
const COMMON_RANK = new Map(COMMON.map((w, i) => [w, i + 1]));

const LEET: Record<string, string> = { "4": "a", "@": "a", "3": "e", "1": "i", "!": "i", "0": "o", "5": "s", $: "s", "7": "t", "+": "t", "8": "b", "9": "g" };
const KEY_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "1234567890", "qwertzuiop", "azertyuiop"];
const ALPHABET = "abcdefghijklmnopqrstuvwxyz";
const DIGITS = "0123456789";

export type FindingKind = "common" | "sequence" | "keyboard" | "repeat" | "year" | "date" | "short" | "oneClass";

export interface Segment {
  start: number;
  end: number;
  kind: "common" | "sequence" | "keyboard" | "repeat" | "year" | "date" | "random";
  bits: number;
}

export interface StrengthResult {
  bits: number;
  /** Entropy if the password were random characters from its pool (an upper bound). */
  naiveBits: number;
  segments: Segment[];
  findings: FindingKind[];
  score: 0 | 1 | 2 | 3 | 4;
}

const unleet = (s: string) => [...s.toLowerCase()].map((c) => LEET[c] ?? c).join("");
const caseBits = (s: string) => (s === s.toLowerCase() ? 0 : s === s.toUpperCase() || (s[0] === s[0]!.toUpperCase() && s.slice(1) === s.slice(1).toLowerCase()) ? 1 : Math.min(s.length, 4));

function inRun(s: string, runs: string[]): boolean {
  const l = s.toLowerCase();
  return runs.some((r) => r.includes(l) || [...r].reverse().join("").includes(l));
}

/** Best match starting at i: the longest recognised pattern (≥ 3 characters), or null. */
function matchAt(pw: string, i: number): Segment | null {
  let best: Segment | null = null;
  const offer = (end: number, kind: Segment["kind"], bits: number) => {
    if (!best || end - i > best.end - best.start || (end - i === best.end - best.start && bits < best.bits)) best = { start: i, end, kind, bits };
  };
  for (let end = pw.length; end >= i + 3; end--) {
    const sub = pw.slice(i, end);
    const lower = sub.toLowerCase();
    const plainRank = COMMON_RANK.get(lower);
    const leetRank = plainRank ?? COMMON_RANK.get(unleet(sub));
    if (leetRank) {
      const subs = plainRank ? 0 : [...sub].filter((c) => c in LEET).length;
      offer(end, "common", Math.log2(leetRank + 1) + caseBits(sub) + subs);
    }
    if (inRun(sub, [ALPHABET, DIGITS])) offer(end, "sequence", Math.log2(26) + 1 + Math.log2(sub.length));
    else if (inRun(sub, KEY_ROWS)) offer(end, "keyboard", Math.log2(40) + 1 + Math.log2(sub.length));
    if (/^(.)\1+$/.test(sub)) offer(end, "repeat", Math.log2(95) + Math.log2(sub.length));
    else {
      const unit = /^(.{2,}?)\1+$/.exec(sub);
      if (unit) offer(end, "repeat", Math.min(...[unit[1]!].map((u) => u.length * Math.log2(poolOf(u).pool || 26))) + Math.log2(sub.length / unit[1]!.length));
    }
    if (/^(19|20)\d\d$/.test(sub)) offer(end, "year", Math.log2(200));
    if (/^(0?[1-9]|[12]\d|3[01])[./-]?(0?[1-9]|1[0-2])[./-]?((19|20)?\d\d)$/.test(sub) && sub.length >= 6) offer(end, "date", Math.log2(366 * 100));
  }
  return best;
}

export function passwordStrength(pw: string): StrengthResult {
  const chars = [...pw];
  const text = chars.join("");
  const pool = poolOf(text).pool;
  const naiveBits = entropyBits(chars.length, pool);
  // Cheapest cover of the password with patterns and random characters (dynamic programming over positions).
  const n = text.length;
  const cost: number[] = new Array(n + 1).fill(Infinity);
  const from: (Segment | null)[] = new Array(n + 1).fill(null);
  cost[0] = 0;
  const randomBit = Math.log2(Math.max(pool, 10));
  for (let i = 0; i < n; i++) {
    if (cost[i] === Infinity) continue;
    const r = cost[i]! + randomBit;
    if (r < cost[i + 1]!) {
      cost[i + 1] = r;
      from[i + 1] = { start: i, end: i + 1, kind: "random", bits: randomBit };
    }
    for (let end = n; end >= i + 3; end--) {
      const m = matchAt(text.slice(0, end), i);
      if (m && m.end === end && cost[i]! + m.bits < cost[end]!) {
        cost[end] = cost[i]! + m.bits;
        from[end] = m;
      }
    }
  }
  const segments: Segment[] = [];
  for (let at = n; at > 0; ) {
    const s = from[at]!;
    segments.unshift(s);
    at = s.start;
  }
  // Merge neighbouring random characters into one segment.
  const merged: Segment[] = [];
  for (const s of segments) {
    const last = merged[merged.length - 1];
    if (last && last.kind === "random" && s.kind === "random") {
      last.end = s.end;
      last.bits += s.bits;
    } else merged.push({ ...s });
  }
  // Arranging several parts costs a little extra; never more than a random password of the same length.
  const bits = n ? Math.min(naiveBits, cost[n]! + (merged.length > 1 ? Math.log2(merged.length) : 0)) : 0;
  const findings = new Set<FindingKind>();
  for (const s of merged) if (s.kind !== "random") findings.add(s.kind);
  if (chars.length < 8) findings.add("short");
  if (poolOf(text).classes.length === 1 && !poolOf(text).other && chars.length) findings.add("oneClass");
  const score = (bits < 28 ? 0 : bits < 36 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4) as StrengthResult["score"];
  return { bits, naiveBits, segments: merged, findings: [...findings], score };
}

/* ---------- Content-Security-Policy ---------- */

export const CSP_DIRECTIVES = [
  "default-src",
  "script-src",
  "style-src",
  "img-src",
  "font-src",
  "connect-src",
  "media-src",
  "object-src",
  "frame-src",
  "worker-src",
  "manifest-src",
  "child-src",
  "frame-ancestors",
  "base-uri",
  "form-action",
] as const;
export type CspDirective = (typeof CSP_DIRECTIVES)[number];
export const CSP_KEYWORDS = ["'self'", "'none'", "'unsafe-inline'", "'unsafe-eval'", "'strict-dynamic'", "'wasm-unsafe-eval'", "data:", "blob:", "https:"] as const;

export interface CspPolicy {
  directives: Partial<Record<CspDirective, string[]>>;
  upgradeInsecure: boolean;
  reportUri: string;
}

const SOURCE = /^(?:\*|'(?:self|none|unsafe-inline|unsafe-eval|strict-dynamic|wasm-unsafe-eval|unsafe-hashes|report-sample)'|'(?:nonce-[A-Za-z0-9+/_-]+=*|sha(?:256|384|512)-[A-Za-z0-9+/_-]+=*)'|[a-z][a-z0-9+.-]*:|(?:[a-z][a-z0-9+.-]*:\/\/)?(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::(?:\d{1,5}|\*))?(?:\/[^\s;,]*)?)$/i;

export const validSource = (s: string) => SOURCE.test(s);

export type CspWarning = "unsafe_inline_script" | "unsafe_eval" | "no_object_src" | "no_base_uri" | "wildcard" | "none_mixed" | "meta_ignored" | "no_default";

export function buildCsp(p: CspPolicy): { header: string; invalid: string[]; warnings: CspWarning[] } {
  const parts: string[] = [];
  const invalid: string[] = [];
  const warnings = new Set<CspWarning>();
  for (const d of CSP_DIRECTIVES) {
    const raw = p.directives[d];
    if (!raw) continue;
    let sources = [...new Set(raw.map((s) => s.trim()).filter(Boolean))];
    for (const s of sources) if (!validSource(s)) invalid.push(s);
    sources = sources.filter(validSource);
    if (sources.includes("'none'") && sources.length > 1) {
      warnings.add("none_mixed");
      sources = ["'none'"];
    }
    if (!sources.length) continue;
    if (sources.includes("*")) warnings.add("wildcard");
    parts.push(`${d} ${sources.join(" ")}`);
  }
  const eff = (d: CspDirective) => p.directives[d]?.filter(validSource) ?? (d.endsWith("-src") && d !== "worker-src" ? p.directives["default-src"]?.filter(validSource) : undefined);
  const script = eff("script-src");
  if (script?.includes("'unsafe-inline'") && !script.includes("'strict-dynamic'") && !script.some((s) => /^'(nonce|sha)/.test(s))) warnings.add("unsafe_inline_script");
  if (script?.includes("'unsafe-eval'")) warnings.add("unsafe_eval");
  const obj = eff("object-src");
  if (!obj || !(obj.length === 1 && obj[0] === "'none'")) warnings.add("no_object_src");
  if (!p.directives["base-uri"]?.length) warnings.add("no_base_uri");
  if (!p.directives["default-src"]?.length) warnings.add("no_default");
  if (p.upgradeInsecure) parts.push("upgrade-insecure-requests");
  const report = p.reportUri.trim();
  if (report && /^(https:\/\/|\/)\S+$/.test(report)) parts.push(`report-uri ${report}`);
  else if (report) invalid.push(report);
  if (p.directives["frame-ancestors"]?.length || report) warnings.add("meta_ignored");
  return { header: parts.join("; "), invalid, warnings: [...warnings] };
}

/** Read an existing policy (header value or a full "Content-Security-Policy: ..." line). */
export function parseCsp(text: string): CspPolicy {
  const value = text.replace(/^\s*content-security-policy(?:-report-only)?\s*:\s*/i, "");
  const p: CspPolicy = { directives: {}, upgradeInsecure: false, reportUri: "" };
  for (const part of value.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    const d = name?.toLowerCase();
    if (!d) continue;
    if (d === "upgrade-insecure-requests") p.upgradeInsecure = true;
    else if (d === "report-uri") p.reportUri = sources[0] ?? "";
    else if ((CSP_DIRECTIVES as readonly string[]).includes(d)) p.directives[d as CspDirective] = sources;
  }
  return p;
}

/** The policy as a header line, a meta tag, an nginx directive and an Apache directive. */
export function cspSnippets(header: string) {
  const metaSafe = header
    .split("; ")
    .filter((d) => !/^(frame-ancestors|report-uri|sandbox)\b/.test(d))
    .join("; ");
  const q = header.replace(/"/g, '\\"');
  return {
    header: `Content-Security-Policy: ${header}`,
    meta: `<meta http-equiv="Content-Security-Policy" content="${metaSafe.replace(/"/g, "&quot;")}">`,
    nginx: `add_header Content-Security-Policy "${q}" always;`,
    apache: `Header always set Content-Security-Policy "${q}"`,
  };
}

/* ---------- Permissions-Policy ---------- */

export const PERMISSIONS = [
  "accelerometer",
  "autoplay",
  "bluetooth",
  "browsing-topics",
  "camera",
  "clipboard-read",
  "clipboard-write",
  "display-capture",
  "encrypted-media",
  "fullscreen",
  "geolocation",
  "gyroscope",
  "hid",
  "identity-credentials-get",
  "idle-detection",
  "local-fonts",
  "magnetometer",
  "microphone",
  "midi",
  "payment",
  "picture-in-picture",
  "publickey-credentials-create",
  "publickey-credentials-get",
  "screen-wake-lock",
  "serial",
  "storage-access",
  "usb",
  "web-share",
  "xr-spatial-tracking",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export interface PermissionRule {
  /** "none" → (), "self" → (self), "all" → *, "origins" → (self? "https://…") */
  allow: "none" | "self" | "all" | "origins";
  self: boolean;
  origins: string[];
}

const ORIGIN = /^https?:\/\/(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?$/i;
export const validOrigin = (s: string) => ORIGIN.test(s);

export function buildPermissionsPolicy(rules: Partial<Record<Permission, PermissionRule>>) {
  const header: string[] = [];
  const iframe: string[] = [];
  const invalid: string[] = [];
  for (const f of PERMISSIONS) {
    const r = rules[f];
    if (!r) continue;
    if (r.allow === "none") {
      header.push(`${f}=()`);
      iframe.push(`${f} 'none'`);
    } else if (r.allow === "self") {
      header.push(`${f}=(self)`);
      iframe.push(`${f} 'self'`);
    } else if (r.allow === "all") {
      header.push(`${f}=*`);
      iframe.push(`${f} *`);
    } else {
      const origins = [...new Set(r.origins.map((o) => o.trim().replace(/\/$/, "")).filter(Boolean))];
      for (const o of origins) if (!validOrigin(o)) invalid.push(o);
      const ok = origins.filter(validOrigin);
      const list = [...(r.self ? ["self"] : []), ...ok.map((o) => `"${o}"`)];
      header.push(`${f}=(${list.join(" ")})`);
      iframe.push(list.length ? `${f} ${[...(r.self ? ["'self'"] : []), ...ok].join(" ")}` : `${f} 'none'`);
    }
  }
  const value = header.join(", ");
  const q = value.replace(/"/g, '\\"');
  return {
    value,
    invalid,
    header: `Permissions-Policy: ${value}`,
    iframe: `allow="${iframe.join("; ").replace(/"/g, "&quot;")}"`,
    nginx: `add_header Permissions-Policy "${q}" always;`,
    apache: `Header always set Permissions-Policy "${q}"`,
  };
}
