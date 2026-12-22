/**
 * IPv4 and IPv6 addresses as BigInt: strict parsing, RFC 5952 formatting, subnets,
 * range-to-CIDR splitting and special-purpose address classification (RFC 6890 and successors).
 */
export type Family = 4 | 6;
export const BITS: Record<Family, number> = { 4: 32, 6: 128 };

const ZERO = BigInt(0);
const ONE = BigInt(1);
const big = (n: number) => BigInt(n);
const mask = (bits: number) => (ONE << big(bits)) - ONE;

export interface Address {
  family: Family;
  value: bigint;
  zone?: string;
}

/** Dotted decimal, four parts 0–255, no leading zeros (they are octal in some software). */
export function parseIPv4(text: string): bigint | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let v = ZERO;
  for (const p of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(p) || Number(p) > 255) return null;
    v = (v << big(8)) | big(Number(p));
  }
  return v;
}

export function parseIPv6(text: string): { value: bigint; zone?: string } | null {
  let s = text;
  let zone: string | undefined;
  const pct = s.indexOf("%");
  if (pct >= 0) {
    zone = s.slice(pct + 1);
    s = s.slice(0, pct);
    if (!/^[\w.-]+$/.test(zone)) return null;
  }
  // An embedded IPv4 tail (::ffff:192.0.2.1) stands for the last two groups.
  const lastColon = s.lastIndexOf(":");
  if (s.slice(lastColon + 1).includes(".")) {
    const v4 = parseIPv4(s.slice(lastColon + 1));
    if (v4 === null) return null;
    s = `${s.slice(0, lastColon + 1)}${(v4 >> big(16)).toString(16)}:${(v4 & big(0xffff)).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const group = (h: string) => (h === "" ? [] : h.split(":"));
  const head = group(halves[0]);
  const rest = halves.length === 2 ? group(halves[1]) : [];
  const groups = [...head, ...rest];
  if (!groups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g))) return null;
  const total = groups.length;
  if (halves.length === 1 ? total !== 8 : total > 7) return null;
  const values = [...head.map((g) => BigInt(`0x${g}`)), ...Array(8 - total).fill(ZERO), ...rest.map((g) => BigInt(`0x${g}`))];
  return { value: values.reduce((a, g) => (a << big(16)) | g, ZERO), zone };
}

export function parseAddress(input: string): Address | null {
  const t = input.trim().replace(/^\[|\]$/g, "");
  if (t.includes(":")) {
    const r = parseIPv6(t);
    return r ? { family: 6, value: r.value, zone: r.zone } : null;
  }
  const v = parseIPv4(t);
  return v === null ? null : { family: 4, value: v };
}

export function formatIPv4(v: bigint): string {
  return [24, 16, 8, 0].map((s) => ((v >> big(s)) & big(255)).toString()).join(".");
}

const groups6 = (v: bigint) => Array.from({ length: 8 }, (_, i) => Number((v >> big(112 - 16 * i)) & big(0xffff)));

/** RFC 5952: lower case, no leading zeros, the longest run (≥ 2) of zero groups as "::"; IPv4-mapped keeps its dotted tail. */
export function formatIPv6(v: bigint): string {
  if (v >> big(32) === big(0xffff)) return `::ffff:${formatIPv4(v & mask(32))}`;
  const g = groups6(v);
  let best = -1;
  let bestLen = 1;
  for (let i = 0; i < 8; ) {
    if (g[i] !== 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && g[j] === 0) j++;
    if (j - i > bestLen) [best, bestLen] = [i, j - i];
    i = j;
  }
  const hex = g.map((x) => x.toString(16));
  if (best < 0) return hex.join(":");
  return `${hex.slice(0, best).join(":")}::${hex.slice(best + bestLen).join(":")}`;
}

export const expandIPv6 = (v: bigint) => groups6(v).map((x) => x.toString(16).padStart(4, "0")).join(":");
export const formatAddress = (family: Family, v: bigint) => (family === 4 ? formatIPv4(v) : formatIPv6(v));

export const prefixMask = (family: Family, prefix: number) => (mask(BITS[family]) ^ mask(BITS[family] - prefix)) & mask(BITS[family]);

/** A contiguous IPv4 netmask such as 255.255.240.0 → 20, or null. */
export function maskToPrefix(text: string): number | null {
  const v = parseIPv4(text.trim());
  if (v === null) return null;
  for (let p = 0; p <= 32; p++) if (prefixMask(4, p) === v) return p;
  return null;
}

/** "10.0.0.1/24", "10.0.0.1 255.255.255.0", "10.0.0.1/255.255.255.0", "2001:db8::/48"; no prefix = host. */
export function parseCidr(input: string): { address: Address; prefix: number } | null {
  const m = /^\s*(\S+?)(?:\s*\/\s*(\S+)|\s+(\d+\.\d+\.\d+\.\d+))?\s*$/.exec(input);
  if (!m) return null;
  const address = parseAddress(m[1]);
  if (!address) return null;
  const p = m[2] ?? m[3];
  let prefix = BITS[address.family];
  if (p !== undefined) {
    if (/^\d{1,3}$/.test(p)) prefix = Number(p);
    else if (address.family === 4) {
      const fromMask = maskToPrefix(p);
      if (fromMask === null) return null;
      prefix = fromMask;
    } else return null;
  }
  if (prefix > BITS[address.family]) return null;
  return { address, prefix };
}

export interface Subnet {
  family: Family;
  prefix: number;
  address: bigint;
  network: bigint;
  last: bigint; // broadcast address for IPv4
  firstHost: bigint;
  lastHost: bigint;
  size: bigint;
  hosts: bigint;
  mask: bigint;
  wildcard: bigint;
}

export function subnet(family: Family, address: bigint, prefix: number): Subnet {
  const bits = BITS[family];
  const m = prefixMask(family, prefix);
  const network = address & m;
  const wildcard = mask(bits - prefix);
  const last = network | wildcard;
  const size = ONE << big(bits - prefix);
  // IPv4 reserves the network and broadcast addresses, except on /31 point-to-point links (RFC 3021) and /32.
  const reserve = family === 4 && prefix < 31;
  return {
    family,
    prefix,
    address,
    network,
    last,
    firstHost: reserve ? network + ONE : network,
    lastHost: reserve ? last - ONE : last,
    size,
    hosts: reserve ? size - big(2) : size,
    mask: m,
    wildcard,
  };
}

/** The smallest list of CIDR blocks that exactly covers start…end. */
export function rangeToCidrs(family: Family, start: bigint, end: bigint, limit = 256): { blocks: { network: bigint; prefix: number }[]; truncated: boolean } {
  const bits = BITS[family];
  const blocks: { network: bigint; prefix: number }[] = [];
  let cur = start;
  while (cur <= end) {
    if (blocks.length >= limit) return { blocks, truncated: true };
    // Largest block aligned at cur that doesn't pass end.
    let size = bits;
    while (size > 0 && (cur & mask(size)) !== ZERO) size--;
    while (size > 0 && cur + mask(size) > end) size--;
    blocks.push({ network: cur, prefix: bits - size });
    cur += ONE << big(size);
  }
  return { blocks, truncated: false };
}

export function ipv4Class(v: bigint): "A" | "B" | "C" | "D" | "E" {
  const first = Number(v >> big(24));
  return first < 128 ? "A" : first < 192 ? "B" : first < 224 ? "C" : first < 240 ? "D" : "E";
}

export type AddressKind =
  | "unspecified" | "this-network" | "private" | "shared" | "loopback" | "link-local" | "ietf" | "documentation"
  | "benchmarking" | "multicast" | "reserved" | "broadcast" | "ipv4-mapped" | "nat64" | "teredo" | "6to4" | "unique-local" | "global";

const RANGES: [Family, string, number, AddressKind][] = [
  [4, "0.0.0.0", 32, "unspecified"],
  [4, "255.255.255.255", 32, "broadcast"],
  [4, "0.0.0.0", 8, "this-network"],
  [4, "10.0.0.0", 8, "private"],
  [4, "100.64.0.0", 10, "shared"],
  [4, "127.0.0.0", 8, "loopback"],
  [4, "169.254.0.0", 16, "link-local"],
  [4, "172.16.0.0", 12, "private"],
  [4, "192.0.0.0", 24, "ietf"],
  [4, "192.0.2.0", 24, "documentation"],
  [4, "192.168.0.0", 16, "private"],
  [4, "198.18.0.0", 15, "benchmarking"],
  [4, "198.51.100.0", 24, "documentation"],
  [4, "203.0.113.0", 24, "documentation"],
  [4, "224.0.0.0", 4, "multicast"],
  [4, "240.0.0.0", 4, "reserved"],
  [6, "::", 128, "unspecified"],
  [6, "::1", 128, "loopback"],
  [6, "::ffff:0:0", 96, "ipv4-mapped"],
  [6, "64:ff9b::", 96, "nat64"],
  [6, "2001::", 32, "teredo"],
  [6, "2001:db8::", 32, "documentation"],
  [6, "2002::", 16, "6to4"],
  [6, "fc00::", 7, "unique-local"],
  [6, "fe80::", 10, "link-local"],
  [6, "ff00::", 8, "multicast"],
  [6, "2000::", 3, "global"],
];

/** The first (most specific, as listed) special-purpose block containing the address. */
export function classify(family: Family, v: bigint): AddressKind {
  for (const [f, net, p, kind] of RANGES) {
    if (f !== family) continue;
    const n = parseAddress(net)!.value;
    if ((v & prefixMask(f, p)) === n) return kind;
  }
  return family === 4 ? "global" : "reserved";
}

export const toBinary = (family: Family, v: bigint) => {
  const s = v.toString(2).padStart(BITS[family], "0");
  return family === 4 ? s.match(/.{8}/g)!.join(".") : s.match(/.{16}/g)!.join(":");
};

/** IPv4 dotted value as an integer and hex, handy for databases and firewalls. */
export const ipv4Hex = (v: bigint) => `0x${v.toString(16).padStart(8, "0").toUpperCase()}`;

export interface Validation {
  input: string;
  ok: boolean;
  family?: Family;
  normalized?: string;
  kind?: AddressKind;
  reason?: "empty" | "leading-zero" | "octet-range" | "format";
}

export function validate(line: string): Validation {
  const input = line.trim();
  if (!input) return { input, ok: false, reason: "empty" };
  const a = parseAddress(input);
  if (a) return { input, ok: true, family: a.family, normalized: formatAddress(a.family, a.value) + (a.zone ? `%${a.zone}` : ""), kind: classify(a.family, a.value) };
  if (/^\d+(\.\d+){3}$/.test(input)) {
    const parts = input.split(".");
    if (parts.some((p) => Number(p) > 255)) return { input, ok: false, reason: "octet-range" };
    if (parts.some((p) => /^0\d/.test(p))) return { input, ok: false, reason: "leading-zero" };
  }
  return { input, ok: false, reason: "format" };
}
