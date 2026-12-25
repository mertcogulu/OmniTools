/**
 * LZMA encoder (own code): a range coder and the LZMA symbol coding of the specification, with a
 * hash-chain match finder and greedy parsing with one step of lazy matching and repeat-distance
 * checks. Not as tight as 7-Zip's optimal parser, but every stream it writes is standard LZMA
 * (lc=3, lp=0, pb=2) that any LZMA decoder reads.
 */

const STATES = 12;
const POS_STATES = 16;
const LEN_MAX = 273;
const END_POS_MODEL = 14;
const FULL_DISTANCES = 128;

const CHUNK = 1 << 20;

/** Range encoder writing into 1 MB chunks, so a large stream is never copied to grow. */
class RangeEncoder {
  private low = 0;
  private range = 0xffffffff;
  private cache = 0;
  private cacheSize = 1;
  private buf = new Uint8Array(CHUNK);
  private pos = 0;
  private readonly chunks: Uint8Array[] = [];
  private put(b: number) {
    if (this.pos === CHUNK) {
      this.chunks.push(this.buf);
      this.buf = new Uint8Array(CHUNK);
      this.pos = 0;
    }
    this.buf[this.pos++] = b;
  }
  private shiftLow() {
    if (this.low < 0xff000000 || this.low >= 0x100000000) {
      const carry = this.low >= 0x100000000 ? 1 : 0;
      let temp = this.cache;
      do {
        this.put((temp + carry) & 0xff);
        temp = 0xff;
      } while (--this.cacheSize !== 0);
      this.cache = Math.floor(this.low / 0x1000000) & 0xff;
    }
    this.cacheSize++;
    this.low = (this.low % 0x1000000) * 256;
  }
  bit(probs: Uint16Array, i: number, bit: number) {
    const p = probs[i]!;
    const bound = (this.range >>> 11) * p;
    if (bit === 0) {
      this.range = bound;
      probs[i] = p + ((2048 - p) >> 5);
    } else {
      this.low += bound;
      this.range -= bound;
      probs[i] = p - (p >> 5);
    }
    while (this.range < 0x1000000) {
      this.range *= 256;
      this.shiftLow();
    }
  }
  direct(value: number, count: number) {
    for (let i = count - 1; i >= 0; i--) {
      this.range = this.range >>> 1;
      if (Math.floor(value / 2 ** i) & 1) this.low += this.range;
      while (this.range < 0x1000000) {
        this.range *= 256;
        this.shiftLow();
      }
    }
  }
  tree(probs: Uint16Array, base: number, bits: number, symbol: number) {
    let m = 1;
    for (let i = bits - 1; i >= 0; i--) {
      const b = (symbol >>> i) & 1;
      this.bit(probs, base + m, b);
      m = (m << 1) | b;
    }
  }
  reverse(probs: Uint16Array, base: number, bits: number, symbol: number) {
    let m = 1;
    for (let i = 0; i < bits; i++) {
      const b = symbol & 1;
      symbol >>>= 1;
      this.bit(probs, base + m, b);
      m = (m << 1) | b;
    }
  }
  finish(): Uint8Array[] {
    for (let i = 0; i < 5; i++) this.shiftLow();
    if (this.pos) this.chunks.push(this.buf.subarray(0, this.pos));
    return this.chunks;
  }
}

const LEN_LOW = 2;
const LEN_MID = LEN_LOW + POS_STATES * 8;
const LEN_HIGH = LEN_MID + POS_STATES * 8;
const LEN_SIZE = LEN_HIGH + 256;

function encodeLen(rc: RangeEncoder, p: Uint16Array, len: number, posState: number) {
  const l = len - 2;
  if (l < 8) {
    rc.bit(p, 0, 0);
    rc.tree(p, LEN_LOW + posState * 8, 3, l);
  } else if (l < 16) {
    rc.bit(p, 0, 1);
    rc.bit(p, 1, 0);
    rc.tree(p, LEN_MID + posState * 8, 3, l - 8);
  } else {
    rc.bit(p, 0, 1);
    rc.bit(p, 1, 1);
    rc.tree(p, LEN_HIGH, 8, l - 16);
  }
}

export interface LzmaLevel {
  /** Candidates looked at per position. */
  depth: number;
  /** Look one byte ahead before taking a match. */
  lazy: boolean;
  /** Stop searching at a match this long. */
  niceLength: number;
}

export const LZMA_LEVELS: Record<"fast" | "normal" | "max", LzmaLevel> = {
  fast: { depth: 4, lazy: false, niceLength: 32 },
  normal: { depth: 24, lazy: true, niceLength: 64 },
  max: { depth: 96, lazy: true, niceLength: 273 },
};

/** Dictionary size for an input: the input rounded up, between 64 KB and 64 MB. */
export function dictionaryFor(size: number, max = 64 * 1024 * 1024): number {
  let d = 1 << 16;
  while (d < size && d < max) d *= 2;
  return d;
}

/** 7z coder properties for LZMA (lc=3, lp=0, pb=2) with this dictionary. */
export function lzmaProps(dict: number): Uint8Array {
  return Uint8Array.from([93, dict & 0xff, (dict >>> 8) & 0xff, (dict >>> 16) & 0xff, (dict >>> 24) & 0xff]);
}

/**
 * Encodes `data` as a raw LZMA stream without an end marker (7z stores the size), returned in
 * pieces. `progress` is told how many input bytes are done, now and then.
 */
export function encodeLzma(data: Uint8Array, level: LzmaLevel, dict: number, progress?: (done: number) => void): Uint8Array[] {
  const rc = new RangeEncoder();
  const n = data.length;
  const lc = 3;
  const pbMask = 3;
  const literal = new Uint16Array(0x300 << lc).fill(1024);
  const isMatch = new Uint16Array(STATES * POS_STATES).fill(1024);
  const isRep = new Uint16Array(STATES).fill(1024);
  const isRepG0 = new Uint16Array(STATES).fill(1024);
  const isRepG1 = new Uint16Array(STATES).fill(1024);
  const isRepG2 = new Uint16Array(STATES).fill(1024);
  const isRep0Long = new Uint16Array(STATES * POS_STATES).fill(1024);
  const posSlotProbs = new Uint16Array(4 * 64).fill(1024);
  const posDecoders = new Uint16Array(1 + FULL_DISTANCES - END_POS_MODEL).fill(1024);
  const align = new Uint16Array(16).fill(1024);
  const lenProbs = new Uint16Array(LEN_SIZE).fill(1024);
  const repLenProbs = new Uint16Array(LEN_SIZE).fill(1024);
  let state = 0;
  const reps = [0, 0, 0, 0];

  // Hash chains over 3-byte prefixes; `prev` is a ring the size of the dictionary.
  const HASH_BITS = 18;
  const head = new Int32Array(1 << HASH_BITS).fill(-1);
  const window = Math.min(dict, Math.max(1, n));
  const prev = new Int32Array(window);
  const hash3 = (p: number) => Math.imul((data[p]! << 16) | (data[p + 1]! << 8) | data[p + 2]!, -1640531535) >>> (32 - HASH_BITS);
  let inserted = 0;
  const insertUpTo = (p: number) => {
    for (; inserted < p && inserted + 2 < n; inserted++) {
      const h = hash3(inserted);
      prev[inserted % window] = head[h]!;
      head[h] = inserted;
    }
  };
  const matchLen = (a: number, b: number, limit: number) => {
    let l = 0;
    while (l < limit && data[a + l] === data[b + l]) l++;
    return l;
  };
  // Results of findMatch and repMatch, kept in variables to avoid an allocation per byte.
  let foundLen = 0;
  let foundDist = 0;
  /** Longest match at p: its length and distance - 1 go to foundLen and foundDist. */
  const findMatch = (p: number): void => {
    foundLen = 0;
    foundDist = 0;
    const limit = Math.min(LEN_MAX, n - p);
    if (limit < 2 || p + 2 >= n) return;
    insertUpTo(p);
    let best = 0;
    let bestDist = 0;
    let cand = head[hash3(p)]!;
    for (let d = 0; d < level.depth && cand >= 0; d++) {
      const dist = p - cand;
      if (dist > dict || dist > window) break;
      if (data[cand + best] === data[p + best]) {
        const l = matchLen(cand, p, limit);
        if (l > best) {
          best = l;
          bestDist = dist - 1;
          if (l >= level.niceLength || l === limit) break;
        }
      }
      const next = prev[cand % window]!;
      if (next >= cand) break;
      cand = next;
    }
    foundLen = best;
    foundDist = bestDist;
  };
  let repLen = 0;
  let repIndex = 0;
  /** Longest match at one of the four last distances: repLen and repIndex. */
  const repMatch = (p: number): void => {
    const limit = Math.min(LEN_MAX, n - p);
    repLen = 0;
    repIndex = 0;
    for (let r = 0; r < 4; r++) {
      const from = p - reps[r]! - 1;
      if (from < 0 || data[from] !== data[p]) continue;
      const l = matchLen(from, p, limit);
      if (l > repLen) {
        repLen = l;
        repIndex = r;
      }
    }
  };

  const putLiteral = (p: number) => {
    const posState = p & pbMask;
    rc.bit(isMatch, (state << 4) + posState, 0);
    const prevByte = p > 0 ? data[p - 1]! : 0;
    const base = 0x300 * (prevByte >> (8 - lc));
    const symbol = data[p]!;
    let context = 1;
    if (state < 7) {
      for (let i = 7; i >= 0; i--) {
        const b = (symbol >> i) & 1;
        rc.bit(literal, base + context, b);
        context = (context << 1) | b;
      }
    } else {
      const matchByte = data[p - reps[0]! - 1]!;
      let same = true;
      for (let i = 7; i >= 0; i--) {
        const b = (symbol >> i) & 1;
        if (same) {
          const mb = (matchByte >> i) & 1;
          rc.bit(literal, base + ((1 + mb) << 8) + context, b);
          same = mb === b;
        } else rc.bit(literal, base + context, b);
        context = (context << 1) | b;
      }
    }
    state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
  };
  const putRep = (p: number, index: number, len: number) => {
    const posState = p & pbMask;
    rc.bit(isMatch, (state << 4) + posState, 1);
    rc.bit(isRep, state, 1);
    if (index === 0) {
      rc.bit(isRepG0, state, 0);
      rc.bit(isRep0Long, (state << 4) + posState, len === 1 ? 0 : 1);
    } else {
      rc.bit(isRepG0, state, 1);
      if (index === 1) rc.bit(isRepG1, state, 0);
      else {
        rc.bit(isRepG1, state, 1);
        rc.bit(isRepG2, state, index === 2 ? 0 : 1);
      }
      const dist = reps[index]!;
      for (let k = index; k > 0; k--) reps[k] = reps[k - 1]!;
      reps[0] = dist;
    }
    if (len === 1) state = state < 7 ? 9 : 11;
    else {
      encodeLen(rc, repLenProbs, len, posState);
      state = state < 7 ? 8 : 11;
    }
  };
  const putMatch = (p: number, len: number, dist: number) => {
    const posState = p & pbMask;
    rc.bit(isMatch, (state << 4) + posState, 1);
    rc.bit(isRep, state, 0);
    encodeLen(rc, lenProbs, len, posState);
    const lenState = Math.min(len - 2, 3);
    let slot: number;
    if (dist < 4) slot = dist;
    else {
      const bits = 31 - Math.clz32(dist);
      slot = 2 * bits + ((dist >>> (bits - 1)) & 1);
    }
    rc.tree(posSlotProbs, lenState * 64, 6, slot);
    if (slot >= 4) {
      const footer = (slot >> 1) - 1;
      const base = (2 | (slot & 1)) * 2 ** footer;
      const reduced = dist - base;
      if (slot < END_POS_MODEL) rc.reverse(posDecoders, base - slot, footer, reduced);
      else {
        rc.direct(Math.floor(reduced / 16), footer - 4);
        rc.reverse(align, 0, 4, reduced & 15);
      }
    }
    reps[3] = reps[2]!;
    reps[2] = reps[1]!;
    reps[1] = reps[0]!;
    reps[0] = dist;
    state = state < 7 ? 7 : 10;
  };

  let p = 0;
  let nextReport = 1 << 20;
  let pendingLen = -1;
  let pendingDist = 0;
  while (p < n) {
    if (p >= nextReport) {
      progress?.(p);
      nextReport = p + (1 << 20);
    }
    let mainLen: number;
    let mainDist: number;
    if (pendingLen >= 0) {
      mainLen = pendingLen;
      mainDist = pendingDist;
      pendingLen = -1;
    } else {
      findMatch(p);
      mainLen = foundLen;
      mainDist = foundDist;
    }
    if (p > 0) repMatch(p);
    else repLen = 0;
    if (repLen >= 2 && repLen + 1 >= mainLen) {
      putRep(p, repIndex, repLen);
      p += repLen;
      continue;
    }
    // Short matches far away cost more than literals.
    const usable = mainLen >= 3 || (mainLen === 2 && mainDist < 128);
    if (usable && !(mainLen === 3 && mainDist >= 1 << 16)) {
      if (level.lazy && mainLen < level.niceLength && p + 1 < n) {
        findMatch(p + 1);
        if (foundLen > mainLen + 1 || (foundLen > mainLen && foundDist < mainDist >>> 7)) {
          // A better match starts one byte later: send this byte as a literal (or short repeat).
          if (p > 0 && data[p] === data[p - reps[0]! - 1]) putRep(p, 0, 1);
          else putLiteral(p);
          p++;
          pendingLen = foundLen;
          pendingDist = foundDist;
          continue;
        }
      }
      putMatch(p, mainLen, mainDist);
      p += mainLen;
      continue;
    }
    if (p > 0 && state >= 7 && data[p] === data[p - reps[0]! - 1]) putRep(p, 0, 1);
    else putLiteral(p);
    p++;
  }
  progress?.(n);
  return rc.finish();
}
