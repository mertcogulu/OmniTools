/** STL (ASCII and binary) and OBJ reading and writing, mesh measurements and 3D-print material estimates (unit-tested). */

export interface Mesh {
  /** 9 numbers per triangle: x1 y1 z1 x2 y2 z2 x3 y3 z3. */
  positions: Float32Array;
  name: string;
  /** Number of objects or groups in an OBJ file (1 for STL). */
  objects: number;
}

export type MeshError = "empty" | "not_stl" | "not_obj" | "truncated" | "bad_index";

export class MeshParseError extends Error {
  constructor(readonly reason: MeshError) {
    super(reason);
  }
}

const decoder = new TextDecoder();

/** Binary when the size matches the triangle count in the header; ASCII when it reads as "solid … facet". */
export function isBinaryStl(bytes: Uint8Array): boolean {
  if (bytes.length < 84) return false;
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
  if (84 + n * 50 === bytes.length) return true;
  const head = decoder.decode(bytes.subarray(0, Math.min(bytes.length, 1024))).trimStart().toLowerCase();
  return !(head.startsWith("solid") && /facet|endsolid/.test(decoder.decode(bytes.subarray(0, Math.min(bytes.length, 4096))).toLowerCase()));
}

export function parseStl(bytes: Uint8Array): Mesh {
  if (!bytes.length) throw new MeshParseError("empty");
  if (isBinaryStl(bytes)) {
    if (bytes.length < 84) throw new MeshParseError("not_stl");
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = dv.getUint32(80, true);
    if (84 + n * 50 > bytes.length) throw new MeshParseError("truncated");
    const positions = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) {
      const o = 84 + t * 50 + 12; // skip the stored normal
      for (let k = 0; k < 9; k++) positions[t * 9 + k] = dv.getFloat32(o + k * 4, true);
    }
    const name = decoder.decode(bytes.subarray(0, 80)).replace(/\0[\s\S]*$/, "").replace(/^solid\s*/i, "").trim();
    return { positions, name, objects: 1 };
  }
  const text = decoder.decode(bytes);
  const name = /^\s*solid[ \t]*([^\r\n]*)/i.exec(text)?.[1]?.trim() ?? "";
  const nums: number[] = [];
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) nums.push(Number(m[1]), Number(m[2]), Number(m[3]));
  if (!nums.length) throw new MeshParseError("not_stl");
  if (nums.length % 9 !== 0 || nums.some((x) => !Number.isFinite(x))) throw new MeshParseError("truncated");
  return { positions: Float32Array.from(nums), name, objects: 1 };
}

/** Reads vertices and faces; polygons are split into triangles as a fan. Normals and texture coordinates are ignored. */
export function parseObj(text: string): Mesh {
  if (!text.trim()) throw new MeshParseError("empty");
  const verts: number[] = [];
  const out: number[] = [];
  const groups = new Set<string>();
  let sawFace = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("v ") || line.startsWith("v\t")) {
      const p = line.split(/\s+/);
      verts.push(Number(p[1]), Number(p[2]), Number(p[3]));
    } else if (line.startsWith("f ") || line.startsWith("f\t")) {
      sawFace = true;
      const count = verts.length / 3;
      const idx = line
        .split(/\s+/)
        .slice(1)
        .map((tok) => {
          const n = parseInt(tok.split("/")[0]!, 10);
          return n < 0 ? count + n : n - 1;
        });
      if (idx.length < 3 || idx.some((i) => !Number.isInteger(i) || i < 0 || i >= count)) throw new MeshParseError("bad_index");
      for (let k = 1; k + 1 < idx.length; k++)
        for (const i of [idx[0]!, idx[k]!, idx[k + 1]!]) out.push(verts[i * 3]!, verts[i * 3 + 1]!, verts[i * 3 + 2]!);
    } else if (/^[og]\s+\S/.test(line)) groups.add(line.slice(2).trim());
  }
  if (!sawFace) throw new MeshParseError("not_obj");
  if (out.some((x) => !Number.isFinite(x))) throw new MeshParseError("bad_index");
  return { positions: Float32Array.from(out), name: [...groups][0] ?? "", objects: Math.max(1, groups.size) };
}

/** Reads STL or OBJ by file name, falling back to the content. */
export function parseMesh(bytes: Uint8Array, fileName: string): Mesh {
  const ext = fileName.toLowerCase().split(".").pop();
  if (ext === "obj") return parseObj(decoder.decode(bytes));
  if (ext === "stl") return parseStl(bytes);
  const head = decoder.decode(bytes.subarray(0, 2048));
  return /^\s*(?:#|v |o |g |mtllib)/m.test(head) && !/^\s*solid/i.test(head) ? parseObj(decoder.decode(bytes)) : parseStl(bytes);
}

/** Welds identical corner positions: returns unique vertices and triangle indices. */
export function weld(mesh: Mesh): { vertices: Float32Array; indices: Uint32Array } {
  const p = mesh.positions;
  const bits = new Uint32Array(p.buffer, p.byteOffset, p.length);
  const map = new Map<string, number>();
  const indices = new Uint32Array(p.length / 3);
  const verts: number[] = [];
  for (let i = 0; i < indices.length; i++) {
    // -0 and 0 are the same point.
    const key = `${p[i * 3] === 0 ? 0 : bits[i * 3]},${p[i * 3 + 1] === 0 ? 0 : bits[i * 3 + 1]},${p[i * 3 + 2] === 0 ? 0 : bits[i * 3 + 2]}`;
    let id = map.get(key);
    if (id === undefined) {
      id = verts.length / 3;
      map.set(key, id);
      verts.push(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
    }
    indices[i] = id;
  }
  return { vertices: Float32Array.from(verts), indices };
}

export interface MeshStats {
  triangles: number;
  vertices: number;
  edges: number;
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  center: [number, number, number];
  /** Surface area in model units². */
  area: number;
  /** Enclosed volume in model units³ (meaningful for closed meshes). */
  volume: number;
  /** Edges not shared by exactly two triangles. */
  openEdges: number;
  nonManifoldEdges: number;
  degenerate: number;
  watertight: boolean;
}

export function meshStats(mesh: Mesh): MeshStats {
  const p = mesh.positions;
  const n = p.length / 9;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let a = 0; a < 3; a++) {
      const v = p[i + a]!;
      if (v < min[a]!) min[a] = v;
      if (v > max[a]!) max[a] = v;
    }
  if (!n) for (let a = 0; a < 3; a++) min[a] = max[a] = 0;
  let area = 0;
  let volume = 0;
  let degenerate = 0;
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [p[o]!, p[o + 1]!, p[o + 2]!, p[o + 3]!, p[o + 4]!, p[o + 5]!, p[o + 6]!, p[o + 7]!, p[o + 8]!];
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const a2 = Math.hypot(nx, ny, nz);
    if (a2 === 0) degenerate++;
    area += a2 / 2;
    // Signed volume of the tetrahedron with the origin (divergence theorem).
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  const { vertices, indices } = weld(mesh);
  const nv = vertices.length / 3;
  const edgeCount = new Map<number, number>();
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      const a = indices[t * 3 + k]!;
      const b = indices[t * 3 + ((k + 1) % 3)]!;
      if (a === b) continue;
      const key = a < b ? a * nv + b : b * nv + a;
      edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1);
    }
  let openEdges = 0;
  let nonManifoldEdges = 0;
  for (const c of edgeCount.values()) {
    if (c === 1) openEdges++;
    else if (c > 2) nonManifoldEdges++;
  }
  const size: [number, number, number] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  return {
    triangles: n,
    vertices: nv,
    edges: edgeCount.size,
    min,
    max,
    size,
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    area,
    volume: Math.abs(volume),
    openEdges,
    nonManifoldEdges,
    degenerate,
    watertight: n > 0 && openEdges === 0 && nonManifoldEdges === 0,
  };
}

const fmt = (x: number) => {
  if (x === 0) return "0";
  const s = Number(x.toPrecision(7)).toString();
  return s.includes("e") ? x.toExponential(6) : s;
};

export function writeObj(mesh: Mesh, name: string): string {
  const { vertices, indices } = weld(mesh);
  const lines = ["# Exported by Tulyra", `o ${name.replace(/\s+/g, "_") || "mesh"}`];
  for (let i = 0; i < vertices.length; i += 3) lines.push(`v ${fmt(vertices[i]!)} ${fmt(vertices[i + 1]!)} ${fmt(vertices[i + 2]!)}`);
  for (let i = 0; i < indices.length; i += 3) lines.push(`f ${indices[i]! + 1} ${indices[i + 1]! + 1} ${indices[i + 2]! + 1}`);
  return lines.join("\n") + "\n";
}

function normal(p: Float32Array, o: number): [number, number, number] {
  const ux = p[o + 3]! - p[o]!, uy = p[o + 4]! - p[o + 1]!, uz = p[o + 5]! - p[o + 2]!;
  const vx = p[o + 6]! - p[o]!, vy = p[o + 7]! - p[o + 1]!, vz = p[o + 8]! - p[o + 2]!;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

export function writeStlBinary(mesh: Mesh, name: string): Uint8Array {
  const p = mesh.positions;
  const n = p.length / 9;
  const out = new Uint8Array(84 + n * 50);
  const header = new TextEncoder().encode(`Tulyra ${name}`.slice(0, 79));
  // A binary header must not start with "solid", or some readers take it for ASCII.
  out.set(header.subarray(0, 80));
  const dv = new DataView(out.buffer);
  dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50;
    const nn = normal(p, t * 9);
    for (let k = 0; k < 3; k++) dv.setFloat32(o + k * 4, nn[k]!, true);
    for (let k = 0; k < 9; k++) dv.setFloat32(o + 12 + k * 4, p[t * 9 + k]!, true);
  }
  return out;
}

export function writeStlAscii(mesh: Mesh, name: string): string {
  const p = mesh.positions;
  const id = name.replace(/\s+/g, "_") || "mesh";
  const lines = [`solid ${id}`];
  for (let o = 0; o < p.length; o += 9) {
    const nn = normal(p, o);
    lines.push(`  facet normal ${nn.map(fmt).join(" ")}`, "    outer loop");
    for (let k = 0; k < 9; k += 3) lines.push(`      vertex ${fmt(p[o + k]!)} ${fmt(p[o + k + 1]!)} ${fmt(p[o + k + 2]!)}`);
    lines.push("    endloop", "  endfacet");
  }
  lines.push(`endsolid ${id}`);
  return lines.join("\n") + "\n";
}

/** Returns a copy moved so that the bounding box starts at 0 (or is centred on 0), optionally scaled. */
export function transformMesh(mesh: Mesh, place: "keep" | "origin" | "center", scale = 1): Mesh {
  const s = meshStats(mesh);
  const shift = place === "origin" ? s.min : place === "center" ? s.center : [0, 0, 0];
  const p = new Float32Array(mesh.positions.length);
  for (let i = 0; i < p.length; i++) p[i] = (mesh.positions[i]! - shift[i % 3]!) * scale;
  return { ...mesh, positions: p };
}

/* ---------- units and 3D printing ---------- */

export type LengthUnit = "mm" | "cm" | "m" | "in";
export const MM_PER: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4 };

export interface Material {
  id: string;
  /** g/cm³ */
  density: number;
}

/** Typical filament densities (manufacturer data varies by a few percent). */
export const MATERIALS: Material[] = [
  { id: "PLA", density: 1.24 },
  { id: "PETG", density: 1.27 },
  { id: "ABS", density: 1.04 },
  { id: "ASA", density: 1.07 },
  { id: "TPU", density: 1.21 },
  { id: "Nylon", density: 1.14 },
  { id: "PC", density: 1.2 },
  { id: "Resin", density: 1.15 },
];

export interface PrintEstimateInput {
  /** Part volume in cm³. */
  volume: number;
  /** Surface area in cm². */
  area: number;
  /** Shell (walls, top and bottom) thickness in mm. */
  shell: number;
  /** Infill 0–100 %. */
  infill: number;
  density: number;
  /** Filament diameter in mm (0 for resin, where length is not shown). */
  diameter: number;
  /** Price per kg. */
  pricePerKg: number;
}

export interface PrintEstimate {
  /** Plastic actually printed, cm³. */
  printed: number;
  shellVolume: number;
  grams: number;
  /** Filament length in metres. */
  meters: number;
  cost: number;
}

/**
 * Printed volume ≈ shell + infill × (inside of the shell). The shell is the surface area × thickness,
 * capped at the part volume, so small or thin parts come out solid.
 */
export function estimatePrint(i: PrintEstimateInput): PrintEstimate {
  const shellVolume = Math.min(i.volume, (i.area * i.shell) / 10);
  const printed = shellVolume + (Math.min(100, Math.max(0, i.infill)) / 100) * (i.volume - shellVolume);
  const grams = printed * i.density;
  const r = i.diameter / 20; // cm
  const meters = i.diameter > 0 ? printed / (Math.PI * r * r) / 100 : 0;
  return { printed, shellVolume, grams, meters, cost: (grams / 1000) * i.pricePerKg };
}
