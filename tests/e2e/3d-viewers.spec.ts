import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { expect, test, type Page } from "@playwright/test";
import { parseGlb, parseGltfJson, writeGlb, type GltfJson } from "../../tools/engineering/gltf";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const BOX_OBJ = `o Box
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

function boxStl(): Buffer {
  const v = BOX_OBJ.split("\n").filter((l) => l.startsWith("v ")).map((l) => l.split(" ").slice(1).map(Number));
  const tris = BOX_OBJ.split("\n")
    .filter((l) => l.startsWith("f "))
    .flatMap((l) => {
      const i = l.split(" ").slice(1).map((x) => Number(x) - 1);
      return [
        [i[0]!, i[1]!, i[2]!],
        [i[0]!, i[2]!, i[3]!],
      ];
    });
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, k) => t.forEach((vi, c) => v[vi]!.forEach((x, a) => buf.writeFloatLE(x, 84 + k * 50 + 12 + c * 12 + a * 4))));
  return buf;
}

/** A red quad as .gltf JSON plus its .bin and a texture. */
function quad(): { json: GltfJson; bin: Uint8Array; png: Uint8Array } {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  const idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const bin = new Uint8Array(60);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), 48);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const json: GltfJson = {
    asset: { version: "2.0", generator: "Tulyra test" },
    buffers: [{ uri: "quad.bin", byteLength: 60 }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 12 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5123, count: 6, type: "SCALAR" },
    ],
    images: [{ uri: "textures/wood.png" }],
    textures: [{ source: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
  };
  return { json, bin, png };
}

function quadGlb(): Buffer {
  const { json, bin, png } = quad();
  const full = new Uint8Array(68);
  full.set(bin);
  full.set(png, 60);
  json.buffers = [{ byteLength: 68 }];
  json.bufferViews!.push({ buffer: 0, byteOffset: 60, byteLength: 8 });
  json.images = [{ bufferView: 2, mimeType: "image/png" }];
  return Buffer.from(writeGlb(json, full));
}

const file = (name: string, buffer: Buffer | Uint8Array, mimeType = "application/octet-stream") => ({ name, mimeType, buffer: Buffer.from(buffer) });

/** Share of canvas pixels that differ from the background. */
async function drawnShare(page: Page): Promise<number> {
  return page.getByTestId("mesh-viewer").evaluate((c: HTMLCanvasElement) => {
    const img = new Image();
    return new Promise<number>((resolve) => {
      img.onload = () => {
        const cv = document.createElement("canvas");
        cv.width = 80;
        cv.height = 60;
        const ctx = cv.getContext("2d")!;
        ctx.drawImage(img, 0, 0, 80, 60);
        const d = ctx.getImageData(0, 0, 80, 60).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i]! - 242) + Math.abs(d[i + 1]! - 245) + Math.abs(d[i + 2]! - 247) > 30) n++;
        resolve(n / (80 * 60));
      };
      img.src = c.toDataURL("image/png");
    });
  });
}

test.describe("3D viewers and glTF converters", () => {
  test("STL and OBJ viewers draw the model, rotate by keyboard and save a PNG, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/stl-viewer/");
    await page.getByTestId("file-input").setInputFiles(file("box.stl", boxStl()));
    await expect(page.getByTestId("viewer-stats")).toContainText("12");
    await expect(page.getByTestId("viewer-stats")).toContainText("10 × 20 × 30 units");
    await expect.poll(() => drawnShare(page)).toBeGreaterThan(0.05);
    const before = await page.getByTestId("mesh-viewer").evaluate((c: HTMLCanvasElement) => c.toDataURL());
    await page.getByTestId("mesh-viewer").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => page.getByTestId("mesh-viewer").evaluate((c: HTMLCanvasElement) => c.toDataURL())).not.toBe(before);
    const [png] = await Promise.all([page.waitForEvent("download"), page.getByTestId("viewer-snapshot").click()]);
    expect(png.suggestedFilename()).toBe("box-view.png");

    await page.goto("/en/tools/obj-viewer/");
    await page.getByTestId("file-input").setInputFiles(file("box.obj", Buffer.from(BOX_OBJ), "text/plain"));
    await expect(page.getByTestId("viewer-stats")).toContainText("Objects");
    await expect.poll(() => drawnShare(page)).toBeGreaterThan(0.05);
    await page.getByTestId("file-input").setInputFiles(file("bad.obj", Buffer.from("v 0 0 0\nf 1 2 3\n"), "text/plain"));
    await expect(page.getByTestId("viewer-error")).toHaveText("A face refers to a vertex that doesn't exist.");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("glTF viewer needs the .bin; GLB viewer shows the scene summary", async ({ page }) => {
    const { json, bin, png } = quad();
    await page.goto("/en/tools/gltf-viewer/");
    await page.getByTestId("file-input").setInputFiles([file("quad.gltf", Buffer.from(JSON.stringify(json)), "model/gltf+json")]);
    await expect(page.getByTestId("viewer-error")).toHaveText("These files are needed but weren't added: quad.bin.");
    await page.getByTestId("file-input").setInputFiles([file("quad.gltf", Buffer.from(JSON.stringify(json)), "model/gltf+json"), file("quad.bin", bin), file("wood.png", png, "image/png")]);
    await expect(page.getByTestId("viewer-stats")).toContainText("Tulyra test");
    await expect.poll(() => drawnShare(page)).toBeGreaterThan(0.02);

    await page.goto("/en/tools/glb-viewer/");
    await page.getByTestId("file-input").setInputFiles(file("quad.glb", quadGlb()));
    await expect(page.getByTestId("viewer-stats")).toContainText("1 textures, 1 images");
    await page.getByTestId("file-input").setInputFiles(file("fake.glb", Buffer.from("not a glb file at all")));
    await expect(page.getByTestId("viewer-error")).toHaveText("This isn't a GLB file.");
  });

  test("glTF to GLB packs the .bin and texture; GLB to glTF unpacks both ways, in Turkish", async ({ page }) => {
    const { json, bin, png } = quad();
    await page.goto("/en/tools/gltf-to-glb/");
    await page.getByTestId("file-input").setInputFiles([file("quad.gltf", Buffer.from(JSON.stringify(json)), "model/gltf+json"), file("quad.bin", bin), file("wood.png", png, "image/png")]);
    await expect(page.getByTestId("glb-images")).toHaveText("Images packed in: 1");
    const glb = await downloadResult(page, "quad.glb");
    expect(glb.name).toBe("quad.glb");
    const parsed = parseGlb(new Uint8Array(readFileSync(glb.path)));
    expect(parsed.json.images).toEqual([{ bufferView: 2, mimeType: "image/png" }]);
    expect(parsed.json.buffers).toEqual([{ byteLength: 68 }]);

    await page.goto("/tr/tools/glb-to-gltf/");
    await page.getByTestId("file-input").setInputFiles(file("Quad Model.glb", quadGlb()));
    const embedded = await downloadResult(page, "quad.gltf");
    expect(embedded.name).toBe("Quad Model.gltf");
    expect(parseGltfJson(readFileSync(embedded.path, "utf8")).buffers![0]!.uri).toMatch(/^data:application\/octet-stream;base64,/);
    await page.getByTestId("glb-mode-separate").check();
    await expect(page.getByTestId("gltf-files")).toContainText("Quad_Model.bin");
    const zip = await downloadResult(page, "quad.zip");
    expect(zip.name).toBe("Quad Model.zip");
    expect(Object.keys(unzipSync(new Uint8Array(readFileSync(zip.path)))).sort()).toEqual(["Quad Model.gltf", "Quad_Model.bin", "Quad_Model_image0.png"]);
  });
});
