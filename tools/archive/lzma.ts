/**
 * LZMA and LZMA2 decoders (own code, from the LZMA specification in the LZMA SDK and the LZMA2
 * chunk format of xz and 7-Zip). Output goes into one buffer whose size is known in advance, as
 * 7z records it; that buffer is also the dictionary.
 */

export class LzmaError extends Error {
  constructor(detail: string) {
    super(`corrupt: ${detail}`);
    this.name = "LzmaError";
  }
}

const PROB_INIT = 1024;
const STATES = 12;
const POS_STATES_MAX = 16;
const END_POS_MODEL = 14;
const FULL_DISTANCES = 128;
const ALIGN_BITS = 4;

class RangeDecoder {
  range = 0xffffffff;
  code = 0;
  pos: number;
  constructor(
    private readonly buf: Uint8Array,
    start: number,
    readonly end: number,
  ) {
    if (end - start < 5 || buf[start] !== 0) throw new LzmaError("range coder start");
    this.pos = start + 1;
    for (let i = 0; i < 4; i++) this.code = this.code * 256 + buf[this.pos++]!;
    if (this.code === this.range) throw new LzmaError("range coder start");
  }
  private byte(): number {
    // Reading past the input yields zeros; the caller checks how far it got.
    return this.pos < this.end ? this.buf[this.pos++]! : (this.pos++, 0);
  }
  bit(probs: Uint16Array, i: number): number {
    const p = probs[i]!;
    const bound = (this.range >>> 11) * p;
    let bit: number;
    if (this.code < bound) {
      this.range = bound;
      probs[i] = p + ((2048 - p) >> 5);
      bit = 0;
    } else {
      this.range -= bound;
      this.code -= bound;
      probs[i] = p - (p >> 5);
      bit = 1;
    }
    if (this.range < 0x1000000) {
      this.range *= 256;
      this.code = this.code * 256 + this.byte();
    }
    return bit;
  }
  direct(count: number): number {
    let result = 0;
    for (let i = 0; i < count; i++) {
      this.range = this.range >>> 1;
      let bit = 0;
      if (this.code >= this.range) {
        this.code -= this.range;
        bit = 1;
      }
      result = result * 2 + bit;
      if (this.range < 0x1000000) {
        this.range *= 256;
        this.code = this.code * 256 + this.byte();
      }
    }
    return result;
  }
  tree(probs: Uint16Array, base: number, bits: number): number {
    let m = 1;
    for (let i = 0; i < bits; i++) m = (m << 1) + this.bit(probs, base + m);
    return m - (1 << bits);
  }
  reverse(probs: Uint16Array, base: number, bits: number): number {
    let m = 1;
    let symbol = 0;
    for (let i = 0; i < bits; i++) {
      const bit = this.bit(probs, base + m);
      m = (m << 1) + bit;
      symbol |= bit << i;
    }
    return symbol;
  }
}

/** Length decoder probabilities: choice, choice2, low[16][8], mid[16][8], high[256]. */
const LEN_SIZE = 2 + POS_STATES_MAX * 8 * 2 + 256;
const LEN_LOW = 2;
const LEN_MID = LEN_LOW + POS_STATES_MAX * 8;
const LEN_HIGH = LEN_MID + POS_STATES_MAX * 8;

function decodeLen(rc: RangeDecoder, p: Uint16Array, posState: number): number {
  if (rc.bit(p, 0) === 0) return rc.tree(p, LEN_LOW + posState * 8, 3);
  if (rc.bit(p, 1) === 0) return 8 + rc.tree(p, LEN_MID + posState * 8, 3);
  return 16 + rc.tree(p, LEN_HIGH, 8);
}

export class LzmaDecoder {
  lc = 0;
  lp = 0;
  pb = 0;
  private literal = new Uint16Array(0x300);
  private readonly isMatch = new Uint16Array(STATES * POS_STATES_MAX);
  private readonly isRep = new Uint16Array(STATES);
  private readonly isRepG0 = new Uint16Array(STATES);
  private readonly isRepG1 = new Uint16Array(STATES);
  private readonly isRepG2 = new Uint16Array(STATES);
  private readonly isRep0Long = new Uint16Array(STATES * POS_STATES_MAX);
  private readonly posSlot = new Uint16Array(4 * 64);
  private readonly posDecoders = new Uint16Array(1 + FULL_DISTANCES - END_POS_MODEL);
  private readonly align = new Uint16Array(1 << ALIGN_BITS);
  private readonly len = new Uint16Array(LEN_SIZE);
  private readonly repLen = new Uint16Array(LEN_SIZE);
  private state = 0;
  private rep0 = 0;
  private rep1 = 0;
  private rep2 = 0;
  private rep3 = 0;
  /** Output position where the current dictionary starts (LZMA2 dictionary resets). */
  dictStart = 0;
  pos = 0;

  constructor(
    readonly out: Uint8Array,
    readonly dictSize: number,
  ) {}

  setProps(byte: number) {
    if (byte >= 9 * 5 * 5) throw new LzmaError("properties");
    this.lc = byte % 9;
    this.lp = Math.floor(byte / 9) % 5;
    this.pb = Math.floor(byte / 45);
    const size = 0x300 << (this.lc + this.lp);
    if (this.literal.length !== size) this.literal = new Uint16Array(size);
  }

  resetState() {
    for (const p of [this.literal, this.isMatch, this.isRep, this.isRepG0, this.isRepG1, this.isRepG2, this.isRep0Long, this.posSlot, this.posDecoders, this.align, this.len, this.repLen]) p.fill(PROB_INIT);
    this.state = 0;
    this.rep0 = this.rep1 = this.rep2 = this.rep3 = 0;
  }

  /**
   * Decodes until `limit` bytes of output (or an end marker) from `rc`. Returns true when an end
   * marker was read.
   */
  decode(rc: RangeDecoder, limit: number): boolean {
    const { out, literal, isMatch, isRep, isRepG0, isRepG1, isRepG2, isRep0Long } = this;
    const pbMask = (1 << this.pb) - 1;
    const lpMask = (1 << this.lp) - 1;
    const lc = this.lc;
    let { state, rep0, rep1, rep2, rep3, pos } = this;
    const start = this.dictStart;
    try {
      while (pos < limit) {
        const posState = pos & pbMask;
        if (rc.bit(isMatch, (state << 4) + posState) === 0) {
          const prev = pos > start ? out[pos - 1]! : 0;
          const base = 0x300 * (((pos & lpMask) << lc) + (prev >> (8 - lc)));
          let symbol = 1;
          if (state < 7) {
            while (symbol < 0x100) symbol = (symbol << 1) | rc.bit(literal, base + symbol);
          } else {
            let matchByte = out[pos - rep0 - 1]!;
            while (symbol < 0x100) {
              const matchBit = (matchByte >> 7) & 1;
              matchByte <<= 1;
              const bit = rc.bit(literal, base + ((1 + matchBit) << 8) + symbol);
              symbol = (symbol << 1) | bit;
              if (matchBit !== bit) break;
            }
            while (symbol < 0x100) symbol = (symbol << 1) | rc.bit(literal, base + symbol);
          }
          out[pos++] = symbol & 0xff;
          state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
          continue;
        }
        let len: number;
        if (rc.bit(isRep, state) === 1) {
          if (pos === start) throw new LzmaError("repeat at start");
          if (rc.bit(isRepG0, state) === 0) {
            if (rc.bit(isRep0Long, (state << 4) + posState) === 0) {
              state = state < 7 ? 9 : 11;
              out[pos] = out[pos - rep0 - 1]!;
              pos++;
              continue;
            }
          } else {
            let dist: number;
            if (rc.bit(isRepG1, state) === 0) dist = rep1;
            else {
              if (rc.bit(isRepG2, state) === 0) dist = rep2;
              else {
                dist = rep3;
                rep3 = rep2;
              }
              rep2 = rep1;
            }
            rep1 = rep0;
            rep0 = dist;
          }
          len = decodeLen(rc, this.repLen, posState);
          state = state < 7 ? 8 : 11;
        } else {
          rep3 = rep2;
          rep2 = rep1;
          rep1 = rep0;
          len = decodeLen(rc, this.len, posState);
          state = state < 7 ? 7 : 10;
          // Distance.
          const lenState = len < 3 ? len : 3;
          const slot = rc.tree(this.posSlot, lenState * 64, 6);
          if (slot < 4) rep0 = slot;
          else {
            const direct = (slot >> 1) - 1;
            let dist = (2 + (slot & 1)) * 2 ** direct;
            if (slot < END_POS_MODEL) dist += rc.reverse(this.posDecoders, dist - slot, direct);
            else {
              dist += rc.direct(direct - ALIGN_BITS) * 16;
              dist += rc.reverse(this.align, 0, ALIGN_BITS);
            }
            rep0 = dist;
          }
          if (rep0 === 0xffffffff) {
            // End marker.
            this.save(state, rep0, rep1, rep2, rep3, pos);
            return true;
          }
        }
        len += 2;
        if (rep0 >= pos - start || rep0 >= this.dictSize) throw new LzmaError("distance");
        const end = Math.min(pos + len, limit);
        const from = pos - rep0 - 1;
        if (rep0 + 1 >= len) out.copyWithin(pos, from, from + (end - pos));
        else for (let i = 0; pos < end; i++) out[pos++] = out[from + i]!;
        pos = end;
      }
    } finally {
      this.save(state, rep0, rep1, rep2, rep3, pos);
    }
    if (rc.pos > rc.end + 4) throw new LzmaError("input ended");
    return false;
  }

  private save(state: number, rep0: number, rep1: number, rep2: number, rep3: number, pos: number) {
    this.state = state;
    this.rep0 = rep0;
    this.rep1 = rep1;
    this.rep2 = rep2;
    this.rep3 = rep3;
    this.pos = pos;
  }
}

/** Decodes a raw LZMA stream (7z coder 030101): `props` are the 5 property bytes. */
export function decodeLzma(input: Uint8Array, props: Uint8Array, size: number): Uint8Array {
  if (props.length < 5) throw new LzmaError("properties");
  const dictSize = Math.max(4096, (props[1]! | (props[2]! << 8) | (props[3]! << 16) | (props[4]! << 24)) >>> 0);
  const out = new Uint8Array(size);
  const d = new LzmaDecoder(out, dictSize);
  d.setProps(props[0]!);
  d.resetState();
  if (size === 0) return out;
  const rc = new RangeDecoder(input, 0, input.length);
  d.decode(rc, size);
  if (d.pos < size) throw new LzmaError("stream ended early");
  return out;
}

/** LZMA2 dictionary size from its one property byte. */
export function lzma2DictSize(prop: number): number {
  if (prop > 40) throw new LzmaError("lzma2 properties");
  return prop === 40 ? 0xffffffff : (2 | (prop & 1)) * 2 ** (11 + (prop >> 1));
}

/** Decodes an LZMA2 stream (7z coder 21) into `size` bytes. */
export function decodeLzma2(input: Uint8Array, prop: number, size: number): Uint8Array {
  const out = new Uint8Array(size);
  const d = new LzmaDecoder(out, lzma2DictSize(prop));
  let at = 0;
  let needProps = true;
  let needDictReset = true;
  for (;;) {
    if (at >= input.length) throw new LzmaError("lzma2 end missing");
    const control = input[at++]!;
    if (control === 0) break;
    if (control === 1 || control === 2) {
      // Uncompressed chunk; 1 also resets the dictionary.
      if (at + 2 > input.length) throw new LzmaError("lzma2 chunk");
      const n = ((input[at]! << 8) | input[at + 1]!) + 1;
      at += 2;
      if (control === 1) {
        d.dictStart = d.pos;
        needDictReset = false;
      } else if (needDictReset) throw new LzmaError("lzma2 dictionary");
      if (at + n > input.length || d.pos + n > size) throw new LzmaError("lzma2 chunk size");
      out.set(input.subarray(at, at + n), d.pos);
      d.pos += n;
      at += n;
      continue;
    }
    if (control < 0x80) throw new LzmaError("lzma2 control");
    if (at + 4 > input.length) throw new LzmaError("lzma2 chunk");
    const unpacked = ((control & 0x1f) << 16) + (input[at]! << 8) + input[at + 1]! + 1;
    const packed = (input[at + 2]! << 8) + input[at + 3]! + 1;
    at += 4;
    const reset = (control >> 5) & 3;
    if (reset === 3) {
      d.dictStart = d.pos;
      needDictReset = false;
    } else if (needDictReset) throw new LzmaError("lzma2 dictionary");
    if (reset >= 2) {
      if (at >= input.length) throw new LzmaError("lzma2 chunk");
      const p = input[at++]!;
      d.setProps(p);
      if (d.lc + d.lp > 4) throw new LzmaError("lzma2 properties");
      needProps = false;
    } else if (needProps) throw new LzmaError("lzma2 properties missing");
    if (reset >= 1) d.resetState();
    if (at + packed > input.length || d.pos + unpacked > size) throw new LzmaError("lzma2 chunk size");
    const rc = new RangeDecoder(input, at, at + packed);
    const target = d.pos + unpacked;
    d.decode(rc, target);
    if (d.pos !== target) throw new LzmaError("lzma2 chunk short");
    at += packed;
  }
  if (d.pos !== size) throw new LzmaError("lzma2 size");
  return out;
}
