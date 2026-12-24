import { describe, expect, it } from "vitest";
import { bytesToBase64, glbToGltf, gltfToGlb, gltfTriangles, GltfParseError, isGlb, parseGlb, parseGltfJson, resolveBuffers, resourceKey, summarize, writeGlb, type GltfJson } from "@/tools/engineering/gltf";

/** A unit quad (two triangles, indexed) in buffer 0, moved by a node. */
function quad(): { json: GltfJson; bin: Uint8Array } {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  const idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const bin = new Uint8Array(48 + 12);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), 48);
  const json: GltfJson = {
    asset: { version: "2.0", generator: "test" },
    buffers: [{ byteLength: 60 }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 12 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }],
    nodes: [{ mesh: 0, translation: [10, 0, 0], scale: [2, 2, 2] }],
    scenes: [{ nodes: [0] }],
    scene: 0,
  };
  return { json, bin };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

describe("GLB container", () => {
  it("writes and reads a GLB with padded chunks", () => {
    const { json, bin } = quad();
    const glb = writeGlb(json, bin);
    expect(isGlb(glb)).toBe(true);
    expect(glb.length % 4).toBe(0);
    const back = parseGlb(glb);
    expect(back.json.asset?.generator).toBe("test");
    expect(Array.from(back.bin!.subarray(0, 60))).toEqual(Array.from(bin));
  });

  it("rejects bad files", () => {
    expect(() => parseGlb(new Uint8Array(20))).toThrow(GltfParseError);
    const glb = writeGlb(quad().json, null);
    expect(() => parseGlb(glb.subarray(0, glb.length - 8))).toThrow("truncated");
    expect(() => parseGltfJson('{"asset":{"version":"1.0"}}')).toThrow("not_gltf2");
    expect(() => parseGltfJson("{oops")).toThrow("bad_json");
  });
});

describe(".gltf ↔ .glb", () => {
  it("packs external buffers and images, merging several buffers", () => {
    const { json, bin } = quad();
    json.buffers = [
      { uri: "geo/part%201.bin", byteLength: 48 },
      { uri: `data:application/octet-stream;base64,${bytesToBase64(bin.subarray(48))}`, byteLength: 12 },
    ];
    json.bufferViews = [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 1, byteOffset: 0, byteLength: 12 },
    ];
    json.images = [{ uri: "tex.png" }, { uri: "missing.jpg" }];
    const res = gltfToGlb(json, new Map([[resourceKey("geo/part 1.bin"), bin.subarray(0, 48)], ["tex.png", PNG]]));
    expect(res.missing).toEqual(["missing.jpg"]);
    expect(res.embeddedImages).toBe(1);
    const { json: out, bin: outBin } = parseGlb(res.glb);
    expect(out.buffers).toEqual([{ byteLength: 48 + 12 + 8 }]);
    expect(out.bufferViews![1]).toMatchObject({ buffer: 0, byteOffset: 48 });
    expect(out.images![0]).toEqual({ bufferView: 2, mimeType: "image/png" });
    expect(Array.from(outBin!.subarray(60, 67))).toEqual(Array.from(PNG));
    const tri = gltfTriangles(out, resolveBuffers(out, outBin).buffers);
    expect(tri.positions.length).toBe(18);
  });

  it("unpacks a GLB to an embedded .gltf and to separate files", () => {
    const { json, bin } = quad();
    json.images = [{ bufferView: 2, mimeType: "image/png" }];
    json.bufferViews!.push({ buffer: 0, byteOffset: 60, byteLength: PNG.length });
    const full = new Uint8Array(68);
    full.set(bin);
    full.set(PNG, 60);
    json.buffers = [{ byteLength: 67 }];
    const glb = writeGlb(json, full);
    const emb = glbToGltf(glb, "embedded", "Model");
    expect(emb.files).toEqual([]);
    const ej = parseGltfJson(emb.gltf);
    expect(ej.buffers![0]!.uri).toMatch(/^data:application\/octet-stream;base64,/);
    expect(gltfTriangles(ej, resolveBuffers(ej, null).buffers).positions.length).toBe(18);
    const sep = glbToGltf(glb, "separate", "My model");
    expect(sep.files.map((f) => f.name)).toEqual(["My_model.bin", "My_model_image0.png"]);
    expect(Array.from(sep.files[1]!.bytes)).toEqual(Array.from(PNG));
    const sj = parseGltfJson(sep.gltf);
    expect(sj.buffers![0]!.uri).toBe("My_model.bin");
    expect(sj.images![0]).toEqual({ mimeType: "image/png", uri: "My_model_image0.png" });
    // Round trip back to GLB with the separate files.
    const again = gltfToGlb(sj, new Map(sep.files.map((f) => [resourceKey(f.name), f.bytes])));
    expect(again.missing).toEqual([]);
  });
});

describe("viewer triangles", () => {
  it("applies node transforms and material colours", () => {
    const { json, bin } = quad();
    const t = gltfTriangles(json, [bin]);
    expect(Array.from(t.positions.subarray(0, 9))).toEqual([10, 0, 0, 12, 0, 0, 12, 2, 0]);
    expect(Array.from(t.colors.subarray(0, 3))).toEqual([1, 0, 0]);
    expect(summarize(json)).toMatchObject({ meshes: 1, primitives: 1, nodes: 1, materials: 1 });
  });

  it("reads triangle strips, nested nodes with rotation, and skips lines", () => {
    const { json, bin } = quad();
    json.meshes = [{ primitives: [{ attributes: { POSITION: 0 }, mode: 5 }, { attributes: { POSITION: 0 }, mode: 1 }] }];
    // Parent rotates 90° about Z; child moves +1 on X (in the parent's frame → +1 on Y).
    json.nodes = [{ children: [1], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] }, { mesh: 0, translation: [1, 0, 0] }];
    json.scenes = [{ nodes: [0] }];
    const t = gltfTriangles(json, [bin]);
    expect(t.skipped).toBe(1);
    expect(t.positions.length).toBe(18);
    const first = Array.from(t.positions.subarray(0, 3)).map((v) => Math.round(v * 1e6) / 1e6 + 0);
    expect(first).toEqual([0, 1, 0]);
  });
});
