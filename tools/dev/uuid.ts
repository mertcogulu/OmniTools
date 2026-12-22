/**
 * UUID generation (RFC 9562). Version 4 is random; version 7 starts with the
 * time in milliseconds, so IDs sort by creation time. Randomness comes from
 * crypto.getRandomValues.
 */
export type UuidVersion = 4 | 7;

export interface UuidOptions {
  version: UuidVersion;
  uppercase: boolean;
  hyphens: boolean;
}

type Fill = (bytes: Uint8Array) => Uint8Array;
const cryptoFill: Fill = (b) => crypto.getRandomValues(b);

function format(bytes: Uint8Array, { uppercase, hyphens }: UuidOptions): string {
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const s = hyphens ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` : hex;
  return uppercase ? s.toUpperCase() : s;
}

/**
 * Generate `count` UUIDs. Version 7 IDs made in the same millisecond use the
 * 12-bit rand_a field as a counter (RFC 9562 §6.2, method 1), so a batch is
 * strictly increasing.
 */
export function generateUuids(count: number, options: UuidOptions, now = Date.now(), fill: Fill = cryptoFill): string[] {
  const out: string[] = [];
  let ms = now;
  let counter = -1;
  for (let i = 0; i < count; i++) {
    const b = fill(new Uint8Array(16));
    if (options.version === 7) {
      if (counter < 0) counter = ((b[6] & 0x0f) << 8 | b[7]) & 0x7ff; // start in the lower half, leaving room to count
      else if (++counter > 0xfff) {
        counter = 0;
        ms++;
      }
      let t = ms;
      for (let k = 5; k >= 0; k--) {
        b[k] = t % 256;
        t = Math.floor(t / 256);
      }
      b[6] = 0x70 | (counter >> 8);
      b[7] = counter & 0xff;
    } else {
      b[6] = (b[6] & 0x0f) | 0x40;
    }
    b[8] = (b[8] & 0x3f) | 0x80; // RFC variant
    out.push(format(b, options));
  }
  return out;
}

/** Creation time of a version 7 UUID, in milliseconds since 1970. */
export function uuidV7Time(uuid: string): number | null {
  const hex = uuid.replace(/[-{}]/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex) || hex[12] !== "7") return null;
  return parseInt(hex.slice(0, 12), 16);
}
