/**
 * Decoders for the executable filters 7-Zip puts in front of LZMA (own code, after the filter
 * descriptions in the LZMA SDK and xz): branch converters for x86 (BCJ), ARM, ARM Thumb, ARM64,
 * PowerPC and SPARC, the BCJ2 four-stream x86 filter, and Delta. Each turns absolute addresses
 * back into the relative ones the program had. They work in place on a whole stream.
 */

const isMsByte = (b: number) => b === 0 || b === 0xff;
const ALLOWED = [true, true, true, false, true, false, false, false];
const BIT_NUMBER = [0, 1, 2, 2, 3, 3, 3, 3];

export function x86Decode(buf: Uint8Array): void {
  let prevMask = 0;
  let prevPos = -5;
  const limit = buf.length - 5;
  let i = 0;
  while (i <= limit) {
    let b = buf[i]!;
    if (b !== 0xe8 && b !== 0xe9) {
      i++;
      continue;
    }
    const offset = i - prevPos;
    prevPos = i;
    if (offset > 5) prevMask = 0;
    else for (let k = 0; k < offset; k++) prevMask = (prevMask & 0x77) << 1;
    b = buf[i + 4]!;
    if (isMsByte(b) && ALLOWED[(prevMask >> 1) & 7] && prevMask >> 1 < 0x10) {
      let src = ((b << 24) | (buf[i + 3]! << 16) | (buf[i + 2]! << 8) | buf[i + 1]!) >>> 0;
      let dest: number;
      for (;;) {
        dest = (src - (i + 5)) >>> 0;
        if (prevMask === 0) break;
        const n = BIT_NUMBER[prevMask >> 1]!;
        b = (dest >>> (24 - n * 8)) & 0xff;
        if (!isMsByte(b)) break;
        src = (dest ^ (2 ** (32 - n * 8) - 1)) >>> 0;
      }
      buf[i + 4] = ((dest >>> 24) & 1) === 1 ? 0xff : 0;
      buf[i + 3] = (dest >>> 16) & 0xff;
      buf[i + 2] = (dest >>> 8) & 0xff;
      buf[i + 1] = dest & 0xff;
      i += 5;
      prevMask = 0;
    } else {
      i++;
      prevMask |= 1;
      if (isMsByte(b)) prevMask |= 0x10;
    }
  }
}

export function armDecode(buf: Uint8Array): void {
  for (let i = 0; i + 4 <= buf.length; i += 4) {
    if (buf[i + 3] !== 0xeb) continue;
    const src = ((buf[i + 2]! << 16) | (buf[i + 1]! << 8) | buf[i]!) * 4;
    const dest = ((src - (i + 8)) >>> 2) & 0xffffff;
    buf[i + 2] = dest >>> 16;
    buf[i + 1] = (dest >>> 8) & 0xff;
    buf[i] = dest & 0xff;
  }
}

export function armThumbDecode(buf: Uint8Array): void {
  for (let i = 0; i + 4 <= buf.length; i += 2) {
    if ((buf[i + 1]! & 0xf8) !== 0xf0 || (buf[i + 3]! & 0xf8) !== 0xf8) continue;
    const src = (((buf[i + 1]! & 7) << 19) | (buf[i]! << 11) | ((buf[i + 3]! & 7) << 8) | buf[i + 2]!) * 2;
    const dest = (src - (i + 4)) >>> 1;
    buf[i + 1] = 0xf0 | ((dest >>> 19) & 7);
    buf[i] = (dest >>> 11) & 0xff;
    buf[i + 3] = 0xf8 | ((dest >>> 8) & 7);
    buf[i + 2] = dest & 0xff;
    i += 2;
  }
}

export function ppcDecode(buf: Uint8Array): void {
  for (let i = 0; i + 4 <= buf.length; i += 4) {
    if (buf[i]! >> 2 !== 0x12 || (buf[i + 3]! & 3) !== 1) continue;
    const src = ((buf[i]! & 3) << 24) | (buf[i + 1]! << 16) | (buf[i + 2]! << 8) | (buf[i + 3]! & ~3);
    const dest = (src - i) >>> 0;
    buf[i] = 0x48 | ((dest >>> 24) & 3);
    buf[i + 1] = (dest >>> 16) & 0xff;
    buf[i + 2] = (dest >>> 8) & 0xff;
    buf[i + 3] = (buf[i + 3]! & 3) | (dest & 0xfc);
  }
}

export function sparcDecode(buf: Uint8Array): void {
  for (let i = 0; i + 4 <= buf.length; i += 4) {
    if (!((buf[i] === 0x40 && (buf[i + 1]! & 0xc0) === 0) || (buf[i] === 0x7f && (buf[i + 1]! & 0xc0) === 0xc0))) continue;
    const src = (((buf[i]! << 24) | (buf[i + 1]! << 16) | (buf[i + 2]! << 8) | buf[i + 3]!) << 2) >>> 0;
    let dest = ((src - i) >>> 0) >>> 2;
    dest = ((((0 - ((dest >>> 22) & 1)) << 22) & 0x3fffffff) | (dest & 0x3fffff) | 0x40000000) >>> 0;
    buf[i] = dest >>> 24;
    buf[i + 1] = (dest >>> 16) & 0xff;
    buf[i + 2] = (dest >>> 8) & 0xff;
    buf[i + 3] = dest & 0xff;
  }
}

export function arm64Decode(buf: Uint8Array): void {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  for (let i = 0; i + 4 <= buf.length; i += 4) {
    let instr = dv.getUint32(i, true);
    if (instr >>> 26 === 0x25) {
      // BL
      const pc = (0 - (i >>> 2)) >>> 0;
      instr = (0x94000000 | ((instr + pc) & 0x03ffffff)) >>> 0;
      dv.setUint32(i, instr, true);
    } else if (((instr & 0x9f000000) >>> 0) === 0x90000000) {
      // ADRP
      const src = ((instr >>> 29) & 3) | ((instr >>> 3) & 0x001ffffc);
      if (((src + 0x00020000) & 0x001c0000) !== 0) continue;
      const pc = (0 - (i >>> 12)) >>> 0;
      const dest = (src + pc) >>> 0;
      instr = (instr & 0x9000001f) >>> 0;
      instr = (instr | ((dest & 3) << 29) | ((dest & 0x0003fffc) << 3) | ((0 - (dest & 0x00020000)) & 0x00e00000)) >>> 0;
      dv.setUint32(i, instr, true);
    }
  }
}

export function deltaDecode(buf: Uint8Array, distance: number): void {
  for (let i = distance; i < buf.length; i++) buf[i] = (buf[i]! + buf[i - distance]!) & 0xff;
}

/** BCJ2: x86 code split into main, call and jump streams plus a range-coded selector stream. */
export function bcj2Decode(main: Uint8Array, call: Uint8Array, jump: Uint8Array, rcBuf: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  const probs = new Uint16Array(258).fill(1024);
  let rcPos = 0;
  const rcByte = () => {
    if (rcPos >= rcBuf.length) throw new Error("corrupt: bcj2 range stream");
    return rcBuf[rcPos++]!;
  };
  let code = 0;
  let range = 0xffffffff;
  for (let i = 0; i < 5; i++) code = ((code * 256) % 2 ** 32) + rcByte();
  let inPos = 0;
  let callPos = 0;
  let jumpPos = 0;
  let outPos = 0;
  let prev = 0;
  const readBE = (s: Uint8Array, at: number) => {
    if (at + 4 > s.length) throw new Error("corrupt: bcj2 address stream");
    return ((s[at]! << 24) | (s[at + 1]! << 16) | (s[at + 2]! << 8) | s[at + 3]!) >>> 0;
  };
  while (outPos < size) {
    // Copy plain bytes up to and including the next possible jump opcode.
    let found = false;
    while (inPos < main.length && outPos < size) {
      const b = main[inPos++]!;
      out[outPos++] = b;
      if ((b & 0xfe) === 0xe8 || (prev === 0x0f && (b & 0xf0) === 0x80)) {
        found = true;
        prev = b;
        break;
      }
      prev = b;
    }
    if (!found || outPos === size) break;
    const b = prev;
    // E8 calls are modelled by the byte before the opcode; E9 jumps and Jcc each have one model.
    const idx = b === 0xe8 ? (outPos >= 2 ? out[outPos - 2]! : 0) : b === 0xe9 ? 256 : 257;
    const p = probs[idx]!;
    const bound = (range >>> 11) * p;
    let bit: number;
    if (code < bound) {
      range = bound;
      probs[idx] = p + ((2048 - p) >> 5);
      bit = 0;
    } else {
      range -= bound;
      code -= bound;
      probs[idx] = p - (p >> 5);
      bit = 1;
    }
    if (range < 0x1000000) {
      range *= 256;
      code = code * 256 + rcByte();
    }
    if (bit === 0) continue;
    let src: number;
    if (b === 0xe8) {
      src = readBE(call, callPos);
      callPos += 4;
    } else {
      src = readBE(jump, jumpPos);
      jumpPos += 4;
    }
    const dest = (src - (outPos + 4)) >>> 0;
    for (let k = 0; k < 4 && outPos < size; k++) out[outPos++] = (dest >>> (8 * k)) & 0xff;
    prev = (dest >>> 24) & 0xff;
  }
  if (outPos !== size) throw new Error("corrupt: bcj2 size");
  return out;
}
