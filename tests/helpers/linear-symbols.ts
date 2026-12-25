/**
 * Linear barcodes for tests, written from the symbology tables independently of the reader:
 * EAN-8, UPC-E, Code 39, Interleaved 2 of 5 and Codabar (the site's own encoder covers EAN-13,
 * UPC-A and Code 128). Each gives a row of units, true for dark, to draw with photographGrid.
 */
import { CODE128_PATTERNS, gs1CheckDigit, type Barcode } from "@/tools/qr/barcode";

/** EAN L (odd) set; R is its complement and G is R reversed. */
const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const R = L.map((p) => p.replace(/./g, (b) => (b === "0" ? "1" : "0")));
const G = R.map((p) => [...p].reverse().join(""));

const bits = (s: string) => [...s].map((c) => c === "1");

export function ean8(seven: string): { units: boolean[]; text: string } {
  const d = seven + gs1CheckDigit(seven);
  let s = "101";
  for (let i = 0; i < 4; i++) s += L[Number(d[i])];
  s += "01010";
  for (let i = 4; i < 8; i++) s += R[Number(d[i])];
  return { units: bits(s + "101"), text: d };
}

/** UPC-E from a number system (0 or 1) and six digits; the check digit comes from the UPC-A it stands for. */
export function upcE(system: 0 | 1, six: string, upcA: string): { units: boolean[]; text: string } {
  const check = gs1CheckDigit(upcA);
  // Even (G) or odd (L) per digit for number system 0, by check digit.
  const parity = ["EEEOOO", "EEOEOO", "EEOOEO", "EEOOOE", "EOEEOO", "EOOEEO", "EOOOEE", "EOEOEO", "EOEOOE", "EOOEOE"][check]!;
  let s = "101";
  for (let i = 0; i < 6; i++) {
    const even = (parity[i] === "E") === (system === 0);
    s += (even ? G : L)[Number(six[i])];
  }
  return { units: bits(s + "010101"), text: `${system}${six}${check}` };
}

/** Units of alternating bars and spaces (bar first) from narrow/wide flags. */
function fromFlags(flags: string, narrow: number, wide: number, gap: number): boolean[] {
  const out: boolean[] = [];
  [...flags].forEach((f, k) => {
    for (let n = 0; n < (f === "1" ? wide : narrow); n++) out.push(k % 2 === 0);
  });
  for (let n = 0; n < gap; n++) out.push(false);
  return out;
}

/** Code 39 elements, bar first, 1 = wide (ISO/IEC 16388 table). */
const C39: Record<string, string> = {
  "0": "000110100", "1": "100100001", "2": "001100001", "3": "101100000", "4": "000110001", "5": "100110000", "6": "001110000", "7": "000100101", "8": "100100100", "9": "001100100",
  A: "100001001", B: "001001001", C: "101001000", D: "000011001", E: "100011000", F: "001011000", G: "000001101", H: "100001100", I: "001001100", J: "000011100",
  K: "100000011", L: "001000011", M: "101000010", N: "000010011", O: "100010010", P: "001010010", Q: "000000111", R: "100000110", S: "001000110", T: "000010110",
  U: "110000001", V: "011000001", W: "111000000", X: "010010001", Y: "110010000", Z: "011010000", "-": "010000101", ".": "110000100", " ": "011000100", "*": "010010100",
  $: "010101000", "/": "010100010", "+": "010001010", "%": "000101010",
};

/** Code 39 with narrow 2 units and wide `wide` units (ratio wide/2). */
export function code39(text: string, wide = 5): boolean[] {
  const chars = `*${text}*`;
  return [...chars].flatMap((c, k) => fromFlags(C39[c]!, 2, wide, k === chars.length - 1 ? 0 : 2));
}

const ITF = ["00110", "10001", "01001", "11000", "00101", "10100", "01100", "00011", "10010", "01010"];

/** Interleaved 2 of 5 (an even count of digits), narrow 2 units and wide `wide` units. */
export function itf(digits: string, wide = 5): boolean[] {
  const out: boolean[] = [...fromFlags("0000", 2, wide, 0)];
  for (let i = 0; i < digits.length; i += 2) {
    const a = ITF[Number(digits[i])]!;
    const b = ITF[Number(digits[i + 1])]!;
    let flags = "";
    for (let k = 0; k < 5; k++) flags += a[k]! + b[k]!;
    out.push(...fromFlags(flags, 2, wide, 0));
  }
  out.push(...fromFlags("100", 2, wide, 0));
  return out;
}

/** Codabar elements, bar first, 1 = wide. */
const CODABAR: Record<string, string> = {
  "0": "0000011", "1": "0000110", "2": "0001001", "3": "1100000", "4": "0010010", "5": "1000010", "6": "0100001", "7": "0100100", "8": "0110000", "9": "1001000",
  "-": "0001100", $: "0011000", ":": "1000101", "/": "1010001", ".": "1010100", "+": "0010101", A: "0011010", B: "0101001", C: "0001011", D: "0001110",
};

/** Codabar with start and stop letters included in `text` (for example "A40156B"). */
export function codabar(text: string, wide = 5): boolean[] {
  return [...text].flatMap((c, k) => fromFlags(CODABAR[c]!, 2, wide, k === text.length - 1 ? 0 : 2));
}

/** Units of a barcode from the site's encoder. */
export const unitsOf = (b: Barcode): boolean[] => b.runs.flatMap((r) => Array<boolean>(r.width).fill(r.bar));

/** Code 128 from explicit symbol values (start first, no check or stop), for FNC1 and shifts. */
export function code128Raw(values: number[]): boolean[] {
  let sum = values[0]!;
  for (let k = 1; k < values.length; k++) sum += values[k]! * k;
  return [...values, sum % 103, 106].flatMap((v) => [...CODE128_PATTERNS[v]!].flatMap((w, k) => Array<boolean>(Number(w)).fill(k % 2 === 0)));
}
