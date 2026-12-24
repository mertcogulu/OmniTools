import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

/** A closed 10 × 20 × 30 mm box. */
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

/** The same box as a binary STL, shifted by +5 on every axis. */
function boxStl(): Buffer {
  const v = BOX_OBJ.split("\n").filter((l) => l.startsWith("v ")).map((l) => l.split(" ").slice(1).map((x) => Number(x) + 5));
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
  buf.write("test box", 0);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, k) => t.forEach((vi, c) => v[vi]!.forEach((x, a) => buf.writeFloatLE(x, 84 + k * 50 + 12 + c * 12 + a * 4))));
  return buf;
}

const pick = (page: Page, name: string, buffer: Buffer) => page.getByTestId("file-input").setInputFiles({ name, mimeType: "application/octet-stream", buffer });

test.describe("3D mesh tools", () => {
  test("STL to OBJ and OBJ to STL, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/stl-to-obj/");
    await pick(page, "box.stl", boxStl());
    await expect(page.getByTestId("mesh-summary")).toHaveText("8 unique vertices · 12 triangles");
    const obj = await downloadResult(page, "box.obj");
    expect(obj.name).toBe("box.obj");
    const text = readFileSync(obj.path, "utf8");
    expect(text.split("\n").filter((l) => l.startsWith("v ")).length).toBe(8);
    expect(text.split("\n").filter((l) => l.startsWith("f ")).length).toBe(12);

    await page.goto("/en/tools/obj-to-stl/");
    await pick(page, "box.obj", Buffer.from(BOX_OBJ));
    await expect(page.getByTestId("mesh-summary")).toHaveText("8 vertices · 12 triangles");
    const stl = await downloadResult(page, "box.stl");
    expect(readFileSync(stl.path).length).toBe(84 + 12 * 50);
    await page.getByTestId("stl-kind").selectOption("ascii");
    const ascii = await downloadResult(page, "box-ascii.stl");
    expect(readFileSync(ascii.path, "utf8")).toMatch(/^solid Box\n  facet normal/);

    await pick(page, "broken.obj", Buffer.from("v 0 0 0\nf 1 2 3\n"));
    await expect(page.getByTestId("mesh-error")).toHaveText("A face refers to a vertex that doesn't exist.");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("dimensions, triangle counter and bounding box", async ({ page }) => {
    await page.goto("/en/tools/3d-model-dimensions/");
    await pick(page, "box.obj", Buffer.from(BOX_OBJ));
    await expect(page.getByTestId("dims-mm")).toHaveText("10 × 20 × 30 mm");
    await page.getByTestId("mesh-unit").selectOption("cm");
    await expect(page.getByTestId("dims-mm")).toHaveText("100 × 200 × 300 mm");
    await page.getByTestId("mesh-unit").selectOption("mm");
    await page.getByTestId("mesh-target").fill("60");
    await expect(page.getByTestId("mesh-scale")).toHaveText("Scale 200% → 20 × 40 × 60 mm");
    const scaled = await downloadResult(page, "scaled.stl");
    expect(scaled.name).toBe("box-scaled.stl");

    await page.goto("/en/tools/mesh-triangle-counter/");
    await pick(page, "box.stl", boxStl());
    await expect(page.getByTestId("mesh-watertight")).toHaveText("Watertight: the mesh is closed.");
    await expect(page.getByTestId("count-triangles")).toHaveText("12");
    await expect(page.getByTestId("mesh-volume")).toHaveText("6 cm³");
    await pick(page, "tri.obj", Buffer.from("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"));
    await expect(page.getByTestId("mesh-watertight")).toHaveText("Not watertight: 3 open and 0 non-manifold edges.");

    await page.goto("/en/tools/3d-bounding-box-calculator/");
    await pick(page, "box.stl", boxStl());
    await expect(page.getByTestId("bbox-min")).toHaveText("(5, 5, 5)");
    await expect(page.getByTestId("bbox-center")).toHaveText("(10, 15, 20)");
    await page.getByTestId("bbox-place").selectOption("center");
    const moved = await downloadResult(page, "centered.stl");
    expect(moved.name).toBe("box-center.stl");
  });

  test("print material estimator, manual and from a model, in Turkish too", async ({ page }) => {
    await page.goto("/en/tools/3d-print-material-estimator/");
    await page.getByTestId("print-volume").fill("8");
    await page.getByTestId("print-area").fill("24");
    await page.getByTestId("print-shell").fill("0.8");
    // 1.92 + 0.2 × 6.08 = 3.136 cm³ × 1.24 g/cm³
    await expect(page.getByTestId("print-grams")).toHaveText("3.9 g");
    await expect(page.getByTestId("print-meters")).toHaveText("1.3 m");
    await pick(page, "box.obj", Buffer.from(BOX_OBJ));
    await page.getByTestId("print-infill").fill("100");
    await expect(page.getByTestId("print-grams")).toHaveText("7.4 g");
    await page.getByTestId("print-material").selectOption("Resin");
    await expect(page.getByTestId("print-meters")).toHaveCount(0);

    await page.goto("/tr/tools/3d-print-material-estimator/");
    await expect(page.getByText("Dosya yok mu?")).toBeVisible();
  });
});
