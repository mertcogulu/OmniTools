/**
 * MAC address (EUI-48) validation and formatting. Accepts the usual notations:
 * 00:1A:2B:3C:4D:5E, 00-1A-2B-3C-4D-5E, 001A.2B3C.4D5E and 001A2B3C4D5E.
 * Mixed separators are rejected.
 */

export type MacNotation = "colon" | "hyphen" | "dot" | "bare";

export type MacResult =
  | {
      ok: true;
      input: string;
      notation: MacNotation;
      bytes: number[];
      formats: { colon: string; hyphen: string; dot: string; bare: string };
      /** First 3 bytes, the organisationally unique identifier (when universally administered). */
      oui: string;
      multicast: boolean;
      local: boolean;
      broadcast: boolean;
      zero: boolean;
    }
  | { ok: false; input: string; error: "length" | "chars" | "separators" };

const PATTERNS: [MacNotation, RegExp][] = [
  ["colon", /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i],
  ["hyphen", /^[0-9a-f]{2}(-[0-9a-f]{2}){5}$/i],
  ["dot", /^[0-9a-f]{4}(\.[0-9a-f]{4}){2}$/i],
  ["bare", /^[0-9a-f]{12}$/i],
];

export function parseMac(raw: string): MacResult {
  const input = raw.trim();
  const match = PATTERNS.find(([, re]) => re.test(input));
  if (!match) {
    const hex = input.replace(/[:\-.\s]/g, "");
    if (/[^0-9a-f]/i.test(hex)) return { ok: false, input, error: "chars" };
    if (hex.length !== 12) return { ok: false, input, error: "length" };
    return { ok: false, input, error: "separators" };
  }
  const hex = input.replace(/[:\-.]/g, "").toLowerCase();
  const bytes = Array.from({ length: 6 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  const pairs = hex.match(/../g)!;
  const upper = pairs.map((p) => p.toUpperCase());
  return {
    ok: true,
    input,
    notation: match[0],
    bytes,
    formats: {
      colon: upper.join(":"),
      hyphen: upper.join("-"),
      dot: (hex.match(/..../g) as string[]).join("."),
      bare: hex.toUpperCase(),
    },
    oui: upper.slice(0, 3).join(":"),
    multicast: (bytes[0] & 1) === 1,
    local: (bytes[0] & 2) === 2,
    broadcast: bytes.every((b) => b === 0xff),
    zero: bytes.every((b) => b === 0),
  };
}

/** One address per line; blank lines are skipped. */
export function parseMacs(text: string, max = 1000): MacResult[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, max)
    .map(parseMac);
}
