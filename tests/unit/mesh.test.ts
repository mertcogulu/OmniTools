import { describe, expect, it } from "vitest";
import { estimatePrint, isBinaryStl, meshStats, MeshParseError, parseMesh, parseObj, parseStl, transformMesh, writeObj, writeStlAscii, writeStlBinary, type Mesh } from "@/tools/engineering/mesh";

/** A closed 10 × 20 × 30 box as an OBJ with quads. */
const BOX_OBJ = `# box
o Box
v 0 0 0
v 10 0 0
v 10 20 0
v 0 20 0
v 0 0 30
v 10 0 30
v 10 20 30
v 0 20 30
f 1 4 3 2
f 5 6 7 8
f 1 2 6 5
f 2 3 7 6
f 3 4 8 7
f 4 1 5 8
`;
const enc = new TextEncoder();

describe("OBJ", () => {
  it("reads quads as triangles and measures a closed box", () => {
    const m = parseObj(BOX_OBJ);
    expect(m.name).toBe("Box");
    const s = meshStats(m);
    expect(s.triangles).toBe(12);
    expect(s.vertices).toBe(8);
    expect(s.edges).toBe(18);
    expect(s.size).toEqual([10, 20, 30]);
    expect(s.center).toEqual([5, 10, 15]);
    expect(s.area).toBeCloseTo(2 * (200 + 300 + 600), 6);
    expect(s.volume).toBeCloseTo(6000, 6);
    expect(s.watertight).toBe(true);
  });
  it("handles negative indices, v/vt/vn faces and errors", () => {
    const m = parseObj("v 0 0 0\nv 1 0 0\nv 0 1 0\nf -3/1/1 -2/2/1 -1/3/1\n");
    const s = meshStats(m);
    expect(s.triangles).toBe(1);
    expect(s.area).toBeCloseTo(0.5);
    expect(s.openEdges).toBe(3);
    expect(s.watertight).toBe(false);
    expect(() => parseObj("v 0 0 0\nf 1 2 3")).toThrow(MeshParseError);
    expect(() => parseObj("v 0 0 0")).toThrow(MeshParseError);
    expect(() => parseObj("  ")).toThrow(MeshParseError);
  });
});

describe("STL", () => {
  it("round-trips binary and ASCII STL and OBJ", () => {
    const box = parseObj(BOX_OBJ);
    const bin = writeStlBinary(box, "box");
    expect(bin.length).toBe(84 + 12 * 50);
    expect(isBinaryStl(bin)).toBe(true);
    const fromBin = parseStl(bin);
    expect(meshStats(fromBin).volume).toBeCloseTo(6000, 4);
    const ascii = writeStlAscii(box, "my box");
    expect(ascii.startsWith("solid my_box\n  facet normal 0 0 -1\n")).toBe(true);
    const fromAscii = parseStl(enc.encode(ascii));
    expect(fromAscii.name).toBe("my_box");
    expect(isBinaryStl(enc.encode(ascii))).toBe(false);
    expect(meshStats(fromAscii).watertight).toBe(true);
    const obj = writeObj(fromAscii, "box");
    expect(obj.split("\n").filter((l) => l.startsWith("v ")).length).toBe(8);
    expect(meshStats(parseMesh(enc.encode(obj), "x.obj")).volume).toBeCloseTo(6000, 4);
    expect(parseMesh(bin, "x.stl").positions.length).toBe(12 * 9);
  });
  it("rejects bad STL", () => {
    expect(() => parseStl(new Uint8Array())).toThrow(MeshParseError);
    expect(() => parseStl(enc.encode("solid x\nendsolid x"))).toThrow(MeshParseError);
    expect(() => parseStl(enc.encode("solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nendloop\nendfacet\nendsolid"))).toThrow(MeshParseError);
  });
});

describe("transform and print estimate", () => {
  it("moves and scales", () => {
    const m: Mesh = { ...parseObj(BOX_OBJ) };
    const c = meshStats(transformMesh(m, "center", 2));
    expect(c.min).toEqual([-10, -20, -30]);
    expect(c.size).toEqual([20, 40, 60]);
    const shifted: Mesh = { ...m, positions: m.positions.map((x) => x + 5) };
    expect(meshStats(transformMesh(shifted, "origin")).min).toEqual([0, 0, 0]);
  });
  it("estimates filament", () => {
    // 20 mm cube: 8 cm³, 24 cm² surface; 0.8 mm shell → 1.92 cm³ shell.
    const e = estimatePrint({ volume: 8, area: 24, shell: 0.8, infill: 20, density: 1.24, diameter: 1.75, pricePerKg: 20 });
    expect(e.shellVolume).toBeCloseTo(1.92, 6);
    expect(e.printed).toBeCloseTo(1.92 + 0.2 * 6.08, 6);
    expect(e.grams).toBeCloseTo(3.136 * 1.24, 6);
    expect(e.meters).toBeCloseTo(3.136 / (Math.PI * 0.0875 ** 2) / 100, 6);
    expect(e.cost).toBeCloseTo((3.136 * 1.24 * 20) / 1000, 6);
    expect(estimatePrint({ volume: 1, area: 100, shell: 2, infill: 0, density: 1, diameter: 0, pricePerKg: 0 }).printed).toBe(1);
  });
});
