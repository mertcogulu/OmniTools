import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

const file = (name: string, bytes: Uint8Array) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });

/** A 40×20 PNG made in the browser: red, green, blue and white quarters in a row-major 2×2 grid. */
async function quadrants(page: Page): Promise<Uint8Array> {
  const data = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(40, 20);
    const ctx = canvas.getContext("2d")!;
    const fill = (c: string, x: number, y: number) => {
      ctx.fillStyle = c;
      ctx.fillRect(x, y, 20, 10);
    };
    fill("#ff0000", 0, 0);
    fill("#00ff00", 20, 0);
    fill("#0000ff", 0, 10);
    fill("#ffffff", 20, 10);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  return new Uint8Array(data);
}

test.describe("Image to Base64", () => {
  test("encodes a PNG as a data URI and an HTML snippet, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/image-to-base64/");
    await page.getByTestId("file-input").setInputFiles(fixture("graphic.png"));
    const original = await readFile(fixture("graphic.png"));
    const output = page.getByTestId("b64-output");
    await expect(output).toHaveValue(`data:image/png;base64,${original.toString("base64")}`);
    await expect(page.getByTestId("image-facts")).toContainText("PNG ·");
    await page.getByLabel("HTML <img>").check();
    await expect(output).toHaveValue(new RegExp(`^<img src="data:image/png;base64,${original.toString("base64").slice(0, 40).replace(/[+/]/g, "\\$&")}[^"]*" alt="graphic" width="\\d+" height="\\d+">$`));
    await page.getByLabel("Alternative text").fill('Logo "A"');
    await expect(output).toHaveValue(/alt="Logo &quot;A&quot;"/);
    await page.getByLabel("Base64 only").check();
    await expect(output).toHaveValue(original.toString("base64"));
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("identifies the type by content and refuses non-images", async ({ page }) => {
    await page.goto("/en/tools/image-to-base64/");
    await page.getByTestId("file-input").setInputFiles(fixture("pdf-named-as.jpg"));
    await expect(page.getByTestId("b64-error")).toContainText("isn't an image");
    const svg = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="8" height="4"><rect width="8" height="4" fill="red"/></svg>';
    await page.getByTestId("file-input").setInputFiles(file("icon.txt", new TextEncoder().encode(svg)));
    await expect(page.getByTestId("b64-output")).toHaveValue(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
    await expect(page.getByTestId("image-facts")).toContainText("SVG · 8 × 4 px");
  });
});

test.describe("Base64 to image", () => {
  test("decodes a data URI, trusts the bytes over the declared type, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/base64-to-image/");
    const jpg = await readFile(fixture("photo-landscape.jpg"));
    await page.getByTestId("text-input").fill(`<img src="data:image/png;base64,${jpg.toString("base64")}">`);
    await expect(page.getByTestId("image-facts")).toContainText("JPG · 64 × 48 px");
    await expect(page.getByTestId("b64-mismatch")).toContainText("image/png");
    const { path, name } = await downloadResult(page, "out.jpg");
    expect(name).toBe("image.jpg");
    expect(Buffer.compare(await readFile(path), jpg)).toBe(0);
  });

  test("explains invalid text and non-image data", async ({ page }) => {
    await page.goto("/en/tools/base64-to-image/");
    await page.getByTestId("text-input").fill("this is not base64!");
    await expect(page.getByTestId("b64-error")).toContainText("isn't valid Base64");
    await page.getByTestId("text-input").fill(Buffer.from("hello world").toString("base64"));
    await expect(page.getByTestId("b64-error")).toContainText("isn't an image");
    await expect(page.getByTestId("b64-preview")).toHaveCount(0);
  });
});

test.describe("Image color picker", () => {
  test("picks exact colors by pointer and keyboard, in Russian", async ({ page }) => {
    await page.goto("/ru/tools/image-color-picker/");
    await page.getByTestId("file-input").setInputFiles(file("сетка.png", await quadrants(page)));
    const canvas = page.getByTestId("picker-canvas");
    await expect(canvas).toBeVisible();
    // Starts at the centre pixel (20, 10): the white quarter.
    await expect(page.getByTestId("picked-hex")).toHaveText("#ffffff");
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.1, box.y + box.height * 0.2);
    await expect(page.getByTestId("picked-hex")).toHaveText("#ff0000");
    await expect(page.getByTestId("picked-rgb")).toHaveText("rgb(255 0 0)");
    await expect(page.getByTestId("picked-hsl")).toHaveText("hsl(0 100% 50%)");
    await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.2);
    await expect(page.getByTestId("picked-hex")).toHaveText("#00ff00");
    // Keyboard: from (36, 4) move down 10 into the white quarter, then left 30 into blue.
    await canvas.focus();
    await page.keyboard.press("Shift+ArrowDown");
    await expect(page.getByTestId("picked-hex")).toHaveText("#ffffff");
    for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowLeft");
    await expect(page.getByTestId("picked-hex")).toHaveText("#0000ff");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("picked-swatch")).toHaveCount(3);
    await expect(page.getByTestId("picked-swatch").first()).toHaveAttribute("title", "#0000ff");
  });

  test("refuses files that aren't raster images", async ({ page }) => {
    await page.goto("/en/tools/image-color-picker/");
    await page.getByTestId("file-input").setInputFiles(fixture("pdf-named-as.jpg"));
    await expect(page.getByTestId("picker-error")).toContainText("isn't an image");
  });
});
