/** WebCodecs codec strings from container codec configuration (RFC 6381 style). */
import { u32 } from "../remux/bytes";

const hex2 = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
const dec2 = (n: number) => String(n).padStart(2, "0");

/** From an avcC payload, or an SPS NAL unit (header byte first): avc1.PPCCLL. */
export const avcCodec = (avcC: Uint8Array) => `avc1.${hex2(avcC[1])}${hex2(avcC[2])}${hex2(avcC[3])}`;
export const avcCodecFromSps = (sps: Uint8Array) => `avc1.${hex2(sps[1])}${hex2(sps[2])}${hex2(sps[3])}`;

/** From a vpcC payload (full box: version/flags first). */
export function vp9Codec(vpcC: Uint8Array): string {
  const profile = vpcC[4];
  const level = vpcC[5];
  const depth = vpcC[6] >> 4;
  return `vp09.${dec2(profile)}.${dec2(level)}.${dec2(depth)}`;
}

/** From an av1C payload. */
export function av1Codec(av1C: Uint8Array): string {
  const profile = av1C[1] >> 5;
  const level = av1C[1] & 31;
  const tier = av1C[2] >> 7 ? "H" : "M";
  const high = (av1C[2] >> 6) & 1;
  const twelve = (av1C[2] >> 5) & 1;
  return `av01.${profile}.${dec2(level)}${tier}.${dec2(high ? (twelve ? 12 : 10) : 8)}`;
}

/** From an hvcC payload (ISO/IEC 14496-15 Annex E). */
export function hevcCodec(hvcC: Uint8Array, format = "hvc1"): string {
  const space = hvcC[1] >> 6;
  const tier = (hvcC[1] >> 5) & 1;
  const idc = hvcC[1] & 31;
  const flags = u32(hvcC, 2);
  let reversed = 0;
  for (let i = 0; i < 32; i++) if (flags & (1 << i)) reversed |= 1 << (31 - i);
  const constraints = Array.from(hvcC.subarray(6, 12));
  while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
  const tail = constraints.map((b) => b.toString(16).toUpperCase()).join(".");
  return `${format}.${["", "A", "B", "C"][space]}${idc}.${(reversed >>> 0).toString(16).toUpperCase()}.${tier ? "H" : "L"}${hvcC[12]}${tail ? "." + tail : ""}`;
}

/** mp4a.40.N from an AAC AudioSpecificConfig. */
export function aacCodec(asc: Uint8Array | undefined): string {
  let type = asc && asc.length ? asc[0] >> 3 : 2;
  if (type === 31 && asc && asc.length > 1) type = 32 + (((asc[0] & 7) << 3) | (asc[1] >> 5));
  return `mp4a.40.${type || 2}`;
}
