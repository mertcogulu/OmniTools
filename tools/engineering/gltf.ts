/**
 * glTF 2.0 containers: GLB reading and writing, .gltf ↔ .glb conversion and
 * triangle extraction for the 3D viewer (unit-tested, own code).
 *
 * Conversion is container-level: meshes, materials, animations and extensions
 * are copied unchanged; only where buffers and images live changes.
 */

export type GltfJson = {
  asset?: { version?: string; generator?: string };
  buffers?: { uri?: string; byteLength: number; [k: string]: unknown }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number; [k: string]: unknown }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; normalized?: boolean; count: number; type: string; sparse?: unknown; min?: number[]; max?: number[] }[];
  images?: { uri?: string; bufferView?: number; mimeType?: string; name?: string; [k: string]: unknown }[];
  meshes?: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; mode?: number; material?: number; extensions?: Record<string, unknown> }[] }[];
  nodes?: { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; name?: string }[];
  scenes?: { nodes?: number[] }[];
  scene?: number;
  materials?: { name?: string; pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  textures?: unknown[];
  animations?: unknown[];
  skins?: unknown[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  [k: string]: unknown;
};

export type GltfError = "not_glb" | "bad_version" | "truncated" | "bad_json" | "not_gltf2" | "bad_reference";

export class GltfParseError extends Error {
  constructor(
    readonly reason: GltfError,
    readonly detail = "",
  ) {
    super(detail ? `${reason}: ${detail}` : reason);
  }
}

const MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const isGlb = (b: Uint8Array) => b.length >= 12 && new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0, true) === MAGIC;

function checkVersion(json: GltfJson): GltfJson {
  const v = json?.asset?.version;
  if (typeof v !== "string" || !v.startsWith("2.")) throw new GltfParseError("not_gltf2", String(v ?? ""));
  return json;
}

export function parseGltfJson(text: string): GltfJson {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    throw new GltfParseError("bad_json");
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new GltfParseError("bad_json");
  return checkVersion(json as GltfJson);
}

export function parseGlb(bytes: Uint8Array): { json: GltfJson; bin: Uint8Array | null } {
  if (!isGlb(bytes)) throw new GltfParseError("not_glb");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(4, true) !== 2) throw new GltfParseError("bad_version", String(dv.getUint32(4, true)));
  const length = dv.getUint32(8, true);
  if (length > bytes.length) throw new GltfParseError("truncated");
  let off = 12;
  let json: GltfJson | null = null;
  let bin: Uint8Array | null = null;
  while (off + 8 <= length) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const start = off + 8;
    if (start + len > length) throw new GltfParseError("truncated");
    const data = bytes.subarray(start, start + len);
    if (type === JSON_CHUNK && !json) json = parseGltfJson(dec.decode(data));
    else if (type === BIN_CHUNK && !bin) bin = data;
    off = start + len + ((4 - (len % 4)) % 4);
  }
  if (!json) throw new GltfParseError("bad_json");
  return { json, bin };
}

export function writeGlb(json: GltfJson, bin: Uint8Array | null): Uint8Array {
  const jsonBytes = enc.encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binLen = bin ? bin.length + ((4 - (bin.length % 4)) % 4) : 0;
  const total = 12 + 8 + jsonBytes.length + jsonPad + (bin ? 8 + binLen : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length + jsonPad, true);
  dv.setUint32(16, JSON_CHUNK, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonBytes.length + jsonPad);
  if (bin) {
    const o = 20 + jsonBytes.length + jsonPad;
    dv.setUint32(o, binLen, true);
    dv.setUint32(o + 4, BIN_CHUNK, true);
    out.set(bin, o + 8);
  }
  return out;
}

/* ---------- data URIs ---------- */

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Bytes and MIME type of a data: URI, or null if it isn't one. */
export function parseDataUri(uri: string): { bytes: Uint8Array; mime: string } | null {
  const m = /^data:([^;,]*)((?:;[^;,]*)*?)(;base64)?,([\s\S]*)$/i.exec(uri);
  if (!m) return null;
  const bytes = m[3] ? base64ToBytes(m[4]!) : enc.encode(decodeURIComponent(m[4]!));
  return { bytes, mime: m[1] || "application/octet-stream" };
}

const IMAGE_MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", ktx2: "image/ktx2", gif: "image/gif", bmp: "image/bmp" };
export const imageMime = (name: string) => IMAGE_MIME[name.toLowerCase().split(/[?#]/)[0]!.split(".").pop() ?? ""] ?? "application/octet-stream";
const EXT_OF: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/ktx2": "ktx2", "image/gif": "gif", "image/bmp": "bmp" };

/** A relative URI from a .gltf, normalised the way the resource files are keyed ("textures/a b.png"). */
export function resourceKey(uri: string): string {
  let u = uri;
  try {
    u = decodeURIComponent(uri);
  } catch {
    /* keep as written */
  }
  return u.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
}

/** Look up a resource by its full relative path, then by its file name alone. */
function findResource(resources: Map<string, Uint8Array>, uri: string): Uint8Array | undefined {
  const key = resourceKey(uri);
  return resources.get(key) ?? resources.get(key.split("/").pop()!);
}

const align4 = (n: number) => (n + 3) & ~3;

/* ---------- .gltf → .glb ---------- */

export interface ToGlbResult {
  glb: Uint8Array;
  /** Relative URIs that weren't among the supplied files. */
  missing: string[];
  embeddedImages: number;
}

/**
 * Pack a .gltf and its resources into one .glb. `resources` maps
 * `resourceKey(fileName)` to bytes (external .bin files and textures).
 */
export function gltfToGlb(source: GltfJson, resources: Map<string, Uint8Array>): ToGlbResult {
  const json: GltfJson = structuredClone(source);
  const missing: string[] = [];
  const parts: Uint8Array[] = [];
  let size = 0;
  const append = (b: Uint8Array) => {
    const off = size;
    parts.push(b);
    size = align4(size + b.length);
    return off;
  };
  // Buffers: concatenate, remembering where each one starts.
  const bases: number[] = [];
  for (const buf of json.buffers ?? []) {
    let data: Uint8Array | undefined;
    if (buf.uri !== undefined) data = parseDataUri(buf.uri)?.bytes ?? findResource(resources, buf.uri);
    if (!data) {
      missing.push(buf.uri ?? "(buffer)");
      data = new Uint8Array(buf.byteLength);
    }
    bases.push(append(data.length >= buf.byteLength ? data.subarray(0, buf.byteLength) : data));
  }
  for (const bv of json.bufferViews ?? []) {
    const base = bases[bv.buffer];
    if (base === undefined) throw new GltfParseError("bad_reference", `bufferView.buffer ${bv.buffer}`);
    bv.byteOffset = (bv.byteOffset ?? 0) + base;
    bv.buffer = 0;
  }
  // Images given by URI move into buffer views.
  let embeddedImages = 0;
  for (const img of json.images ?? []) {
    if (img.uri === undefined) continue;
    const data = parseDataUri(img.uri);
    const bytes = data?.bytes ?? findResource(resources, img.uri);
    if (!bytes) {
      missing.push(img.uri);
      continue;
    }
    const mime = img.mimeType ?? (data ? data.mime : imageMime(img.uri));
    json.bufferViews ??= [];
    json.bufferViews.push({ buffer: 0, byteOffset: append(bytes), byteLength: bytes.length });
    img.bufferView = json.bufferViews.length - 1;
    img.mimeType = mime;
    delete img.uri;
    embeddedImages++;
  }
  const bin = new Uint8Array(size);
  let o = 0;
  for (const p of parts) {
    bin.set(p, o);
    o = align4(o + p.length);
  }
  if (size > 0) json.buffers = [{ byteLength: size }];
  else delete json.buffers;
  return { glb: writeGlb(json, size > 0 ? bin : null), missing, embeddedImages };
}

/* ---------- .glb → .gltf ---------- */

export interface ToGltfResult {
  /** The .gltf text. */
  gltf: string;
  /** Separate files the .gltf refers to (empty when embedded). */
  files: { name: string; bytes: Uint8Array }[];
}

/**
 * Unpack a .glb. "embedded" writes one .gltf with the binary chunk as a data
 * URI; "separate" writes a .gltf, a .bin and every embedded image as its own file.
 */
export function glbToGltf(bytes: Uint8Array, mode: "embedded" | "separate", baseName: string): ToGltfResult {
  const { json: src, bin } = parseGlb(bytes);
  const json: GltfJson = structuredClone(src);
  const files: ToGltfResult["files"] = [];
  const safe = baseName.replace(/[^\w.-]+/g, "_") || "model";
  // The GLB-stored buffer is the first one without a URI.
  const glbBuffer = (json.buffers ?? []).findIndex((b) => b.uri === undefined);
  if (mode === "separate" && json.images?.length) {
    json.images.forEach((img, i) => {
      if (img.bufferView === undefined) return;
      const bv = json.bufferViews?.[img.bufferView];
      if (!bv || bv.buffer !== glbBuffer || !bin) return;
      const data = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
      const ext = EXT_OF[img.mimeType ?? ""] ?? "bin";
      const name = `${safe}_image${i}.${ext}`;
      files.push({ name, bytes: data.slice() });
      img.uri = encodeURI(name);
      delete img.bufferView;
    });
  }
  if (glbBuffer >= 0 && bin) {
    const buf = json.buffers![glbBuffer]!;
    const data = bin.subarray(0, buf.byteLength);
    if (mode === "embedded") buf.uri = `data:application/octet-stream;base64,${bytesToBase64(data)}`;
    else {
      buf.uri = encodeURI(`${safe}.bin`);
      files.unshift({ name: `${safe}.bin`, bytes: data.slice() });
    }
  }
  return { gltf: JSON.stringify(json, null, 2) + "\n", files };
}

/* ---------- summary ---------- */

export interface GltfSummary {
  generator: string;
  meshes: number;
  primitives: number;
  nodes: number;
  materials: number;
  textures: number;
  images: number;
  animations: number;
  skins: number;
  extensionsUsed: string[];
  extensionsRequired: string[];
}

export function summarize(json: GltfJson): GltfSummary {
  return {
    generator: json.asset?.generator ?? "",
    meshes: json.meshes?.length ?? 0,
    primitives: (json.meshes ?? []).reduce((n, m) => n + (m.primitives?.length ?? 0), 0),
    nodes: json.nodes?.length ?? 0,
    materials: json.materials?.length ?? 0,
    textures: json.textures?.length ?? 0,
    images: json.images?.length ?? 0,
    animations: json.animations?.length ?? 0,
    skins: json.skins?.length ?? 0,
    extensionsUsed: json.extensionsUsed ?? [],
    extensionsRequired: json.extensionsRequired ?? [],
  };
}

/* ---------- triangles for the viewer ---------- */

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMPONENT_SIZE: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

/** Buffers' bytes, in buffer order, from the GLB chunk, data URIs or supplied files. */
export function resolveBuffers(json: GltfJson, bin: Uint8Array | null, resources: Map<string, Uint8Array> = new Map()): { buffers: (Uint8Array | null)[]; missing: string[] } {
  const missing: string[] = [];
  let usedBin = false;
  const buffers = (json.buffers ?? []).map((b) => {
    if (b.uri === undefined) {
      if (bin && !usedBin) {
        usedBin = true;
        return bin;
      }
      missing.push("(GLB binary chunk)");
      return null;
    }
    const d = parseDataUri(b.uri)?.bytes ?? findResource(resources, b.uri) ?? null;
    if (!d) missing.push(b.uri);
    return d;
  });
  return { buffers, missing };
}

/** Accessor values as floats (normalised integers mapped to [-1, 1] or [0, 1]). */
function readAccessor(json: GltfJson, buffers: (Uint8Array | null)[], index: number): { data: Float64Array; size: number } {
  const acc = json.accessors?.[index];
  if (!acc) throw new GltfParseError("bad_reference", `accessor ${index}`);
  if (acc.sparse) throw new GltfParseError("bad_reference", "sparse accessors aren't supported");
  const size = COMPONENTS[acc.type];
  const csize = COMPONENT_SIZE[acc.componentType];
  if (!size || !csize) throw new GltfParseError("bad_reference", `accessor ${index} type`);
  const out = new Float64Array(acc.count * size);
  if (acc.bufferView === undefined) return { data: out, size };
  const bv = json.bufferViews?.[acc.bufferView];
  const buf = bv ? buffers[bv.buffer] : null;
  if (!bv || !buf) throw new GltfParseError("bad_reference", `accessor ${index} data`);
  const stride = bv.byteStride || size * csize;
  const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  if (acc.count > 0 && start + stride * (acc.count - 1) + size * csize > buf.length) throw new GltfParseError("truncated");
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = acc.normalized;
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < size; c++) {
      const o = start + i * stride + c * csize;
      let v: number;
      switch (acc.componentType) {
        case 5126:
          v = dv.getFloat32(o, true);
          break;
        case 5125:
          v = dv.getUint32(o, true);
          break;
        case 5123:
          v = dv.getUint16(o, true);
          if (n) v /= 65535;
          break;
        case 5122:
          v = dv.getInt16(o, true);
          if (n) v = Math.max(v / 32767, -1);
          break;
        case 5121:
          v = dv.getUint8(o);
          if (n) v /= 255;
          break;
        default:
          v = dv.getInt8(o);
          if (n) v = Math.max(v / 127, -1);
      }
      out[i * size + c] = v;
    }
  }
  return { data: out, size };
}

type Mat4 = Float64Array;
const identity = (): Mat4 => new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
/** Column-major a × b. */
function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
  return o;
}
function nodeMatrix(n: NonNullable<GltfJson["nodes"]>[number]): Mat4 {
  if (n.matrix?.length === 16) return new Float64Array(n.matrix);
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const m = new Float64Array([
    (1 - 2 * (y! * y! + z! * z!)) * sx!,
    2 * (x! * y! + z! * w!) * sx!,
    2 * (x! * z! - y! * w!) * sx!,
    0,
    2 * (x! * y! - z! * w!) * sy!,
    (1 - 2 * (x! * x! + z! * z!)) * sy!,
    2 * (y! * z! + x! * w!) * sy!,
    0,
    2 * (x! * z! + y! * w!) * sz!,
    2 * (y! * z! - x! * w!) * sz!,
    (1 - 2 * (x! * x! + y! * y!)) * sz!,
    0,
    tx!,
    ty!,
    tz!,
    1,
  ]);
  return m;
}

export interface ViewerMesh {
  /** 9 numbers per triangle, world space. */
  positions: Float32Array;
  /** 3 numbers (RGB 0–1) per triangle, from the material's base colour. */
  colors: Float32Array;
  /** Primitives skipped: points and lines, or compressed (Draco, meshopt) data. */
  skipped: number;
}

/** All triangles of the default scene with node transforms applied, up to `maxTriangles`. */
export function gltfTriangles(json: GltfJson, buffers: (Uint8Array | null)[], maxTriangles = 5_000_000): ViewerMesh {
  const pos: number[] = [];
  const col: number[] = [];
  let skipped = 0;
  let tris = 0;
  const nodes = json.nodes ?? [];
  const sceneIdx = json.scene ?? 0;
  const roots = json.scenes?.[sceneIdx]?.nodes ?? (json.scenes?.length ? [] : nodes.map((_, i) => i).filter((i) => !nodes.some((n) => n.children?.includes(i))));
  const visiting = new Set<number>();
  const emit = (meshIndex: number, m: Mat4) => {
    for (const prim of json.meshes?.[meshIndex]?.primitives ?? []) {
      const mode = prim.mode ?? 4;
      if (mode < 4 || prim.attributes.POSITION === undefined || prim.extensions?.KHR_draco_mesh_compression) {
        skipped++;
        continue;
      }
      let p: Float64Array;
      try {
        p = readAccessor(json, buffers, prim.attributes.POSITION).data;
      } catch {
        skipped++;
        continue;
      }
      const count = p.length / 3;
      const idx = prim.indices !== undefined ? readAccessor(json, buffers, prim.indices).data : Float64Array.from({ length: count }, (_, i) => i);
      const order: number[] = [];
      if (mode === 4) for (let i = 0; i + 2 < idx.length; i += 3) order.push(idx[i]!, idx[i + 1]!, idx[i + 2]!);
      else if (mode === 5) for (let i = 0; i + 2 < idx.length; i++) order.push(...(i % 2 ? [idx[i + 1]!, idx[i]!, idx[i + 2]!] : [idx[i]!, idx[i + 1]!, idx[i + 2]!]));
      else for (let i = 1; i + 1 < idx.length; i++) order.push(idx[0]!, idx[i]!, idx[i + 1]!);
      const bc = json.materials?.[prim.material ?? -1]?.pbrMetallicRoughness?.baseColorFactor ?? [0.8, 0.8, 0.8, 1];
      for (let t = 0; t + 2 < order.length; t += 3) {
        if (tris >= maxTriangles) throw new GltfParseError("truncated", "too_many_triangles");
        for (let k = 0; k < 3; k++) {
          const v = order[t + k]!;
          if (v >= count) throw new GltfParseError("bad_reference", "index out of range");
          const x = p[v * 3]!,
            y = p[v * 3 + 1]!,
            z = p[v * 3 + 2]!;
          pos.push(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!);
        }
        col.push(bc[0] ?? 0.8, bc[1] ?? 0.8, bc[2] ?? 0.8);
        tris++;
      }
    }
  };
  const walk = (i: number, parent: Mat4) => {
    const n = nodes[i];
    if (!n || visiting.has(i)) return;
    visiting.add(i);
    const m = mul(parent, nodeMatrix(n));
    if (n.mesh !== undefined) emit(n.mesh, m);
    for (const c of n.children ?? []) walk(c, m);
    visiting.delete(i);
  };
  if (nodes.length) for (const r of roots) walk(r, identity());
  else (json.meshes ?? []).forEach((_, i) => emit(i, identity()));
  return { positions: new Float32Array(pos), colors: new Float32Array(col), skipped };
}
