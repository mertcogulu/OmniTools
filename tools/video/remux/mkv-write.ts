/**
 * A Matroska / WebM file from frames that are either new bytes (just encoded) or byte ranges of a
 * source file (copied as they are): clusters starting on video keyframes, Cues, a real Duration,
 * and a BlockGroup with BlockDuration for each track's last frame.
 */
import { concat, el, floatEl, ID, sizeBytes, strEl, uintEl, writeSegment, type SegmentCluster } from "../remux/mkv";

export interface OutFrame {
  /** Presentation time, milliseconds. */
  time: number;
  /** Decode time in seconds, for interleaving tracks. */
  dts: number;
  key: boolean;
  /** Milliseconds. */
  duration: number;
  data: Uint8Array | [number, number];
}
export interface OutTrack {
  number: number;
  video: boolean;
  /** The complete TrackEntry element. */
  entry: Uint8Array;
  frames: OutFrame[];
}

const CLUSTER_SPAN = 2;
const CLUSTER_BYTES = 8 * 1024 * 1024;

export function ebmlHead(doc: "webm" | "matroska"): Uint8Array {
  return el(ID.EBML, concat(uintEl(0x4286, 1), uintEl(0x42f7, 1), uintEl(0x42f2, 4), uintEl(0x42f3, 8), strEl(0x4282, doc), uintEl(0x4287, 4), uintEl(0x4285, 2)));
}

export function muxMatroska(source: Blob | null, tracks: OutTrack[], opts: { doc: "webm" | "matroska"; info?: Uint8Array[] }): Blob {
  type Ref = { t: number; f: OutFrame };
  const order: Ref[] = [];
  const at = tracks.map(() => 0);
  for (;;) {
    let pick = -1;
    for (let t = 0; t < tracks.length; t++) if (at[t] < tracks[t].frames.length && (pick < 0 || tracks[t].frames[at[t]].dts < tracks[pick].frames[at[pick]].dts)) pick = t;
    if (pick < 0) break;
    order.push({ t: pick, f: tracks[pick].frames[at[pick]++] });
  }
  const size = (f: OutFrame) => (f.data instanceof Uint8Array ? f.data.length : f.data[1] - f.data[0]);
  const video = tracks.findIndex((t) => t.video);

  const groups: Ref[][] = [];
  let cur: Ref[] = [];
  let bytes = 0;
  let start = 0;
  let lo = 0;
  let hi = 0;
  for (const r of order) {
    const n = size(r.f);
    const videoKey = r.t === video && r.f.key;
    const far = cur.length > 0 && Math.max(hi, r.f.time) - Math.min(lo, r.f.time) > 30000;
    if (!cur.length || far || bytes + n > CLUSTER_BYTES || (videoKey && r.f.dts - start >= CLUSTER_SPAN) || (video < 0 && r.f.dts - start >= CLUSTER_SPAN)) {
      if (cur.length) groups.push(cur);
      cur = [];
      bytes = 0;
      start = r.f.dts;
      lo = hi = r.f.time;
    }
    cur.push(r);
    bytes += n;
    lo = Math.min(lo, r.f.time);
    hi = Math.max(hi, r.f.time);
  }
  if (cur.length) groups.push(cur);

  const last = new Set<OutFrame>();
  tracks.forEach((t) => {
    let best: OutFrame | null = null;
    for (const f of t.frames) if (!best || f.time >= best.time) best = f;
    if (best) last.add(best);
  });

  let duration = 0;
  let prevVideo: number | null = null;
  const clusters: SegmentCluster[] = groups.map((g) => {
    const time = Math.min(...g.map((r) => r.f.time));
    const body: (Blob | Uint8Array)[] = [];
    let total = 0;
    for (const r of g) {
      const t = tracks[r.t];
      const n = size(r.f);
      const rel = r.f.time - time;
      const payload = r.f.data instanceof Uint8Array ? r.f.data : source!.slice(r.f.data[0], r.f.data[1]);
      const blockHead = [0x80 | t.number, (rel >> 8) & 0xff, rel & 0xff];
      if (last.has(r.f)) {
        const extra = [uintEl(ID.BlockDuration, Math.max(1, Math.round(r.f.duration)))];
        if (!r.f.key) {
          const ref = Math.max(-32768, Math.min(-1, (prevVideo ?? r.f.time - 1) - r.f.time));
          extra.push(el(ID.ReferenceBlock, Uint8Array.of((ref >> 8) & 0xff, ref & 0xff)));
        }
        const after = concat(...extra);
        const header = concat([0xa1], sizeBytes(4 + n), blockHead, [0]);
        const head = concat([0xa0], sizeBytes(header.length + n + after.length), header);
        body.push(head, payload, after);
        total += head.length + n + after.length;
      } else {
        const head = concat([0xa3], sizeBytes(4 + n), blockHead, [r.f.key ? 0x80 : 0]);
        body.push(head, payload);
        total += head.length + n;
      }
      if (t.video) prevVideo = r.f.time;
      duration = Math.max(duration, r.f.time + r.f.duration);
    }
    const first = g[0];
    const cueOk = video >= 0 ? first.t === video && first.f.key : true;
    return { time, body, size: total, cue: cueOk ? { time: first.f.time, track: tracks[first.t].number } : null };
  });
  const info = el(ID.Info, concat(uintEl(ID.TimecodeScale, 1_000_000), floatEl(ID.Duration, duration), ...(opts.info ?? []), strEl(ID.MuxingApp, "Tulyra"), strEl(ID.WritingApp, "Tulyra")));
  return writeSegment({ ebml: ebmlHead(opts.doc), info, tracks: el(ID.Tracks, concat(...tracks.map((t) => t.entry))), extra: [], clusters, type: opts.doc === "webm" ? "video/webm" : "video/x-matroska" });
}
