import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { parseIco } from "../../tools/image/ico";
import { assertNoFileUpload, downloadResult, fixture, imageSize, near, pixels, recordRequests } from "./helpers";

test.describe("SVG optimizer, favicon generator, social image resizer and OG image maker", () => {
  test("SVG optimizer shrinks the sample, follows options, reports errors and downloads", async ({ page }) => {
    await page.goto("/en/tools/svg-optimizer/");
    await expect(page.getByTestId("svgo-summary")).toContainText("→");
    const out = page.getByTestId("svgo-output");
    await expect(out).toContainText('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">');
    await expect(out).toContainText('fill="#fc0"');
    await expect(out).not.toContainText("inkscape");
    await expect(page.getByTestId("svgo-after")).toBeVisible();
    await page.getByTestId("svgo-keepTitleDesc").uncheck();
    await expect(out).not.toContainText("<title>");
    await page.getByTestId("svgo-precision").selectOption("keep");
    await expect(out).toContainText("54.123456");
    await page.getByTestId("svg-input").fill("<svg><g></svg>");
    await expect(page.getByTestId("svgo-error")).toBeVisible();
    await page.getByTestId("svg-input").fill('<svg xmlns="http://www.w3.org/2000/svg"><!-- x --><rect width="10.0" height="10.0"/></svg>');
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download SVG" }).click()]);
    expect(dl.suggestedFilename()).toBe("image.min.svg");
    expect(readFileSync((await dl.path())!, "utf8")).toBe('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>');
  });

  test("favicon generator builds a full package from letters and from an image, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/favicon-generator/");
    await expect(page.getByTestId("fav-previews").locator("img")).toHaveCount(5);
    await page.getByTestId("fav-name").fill("My Site");
    await page.getByTestId("fav-shape").selectOption("square");
    const zip = await downloadResult(page, "fav.zip");
    expect(zip.name).toBe("favicon-favicons.zip");
    const files = unzipSync(readFileSync(zip.path));
    expect(Object.keys(files).sort()).toEqual(["android-chrome-192x192.png", "android-chrome-512x512.png", "apple-touch-icon.png", "favicon-16x16.png", "favicon-32x32.png", "favicon-snippet.html", "favicon.ico", "site.webmanifest"]);
    expect(parseIco(files["favicon.ico"]!).map((e) => e.width)).toEqual([16, 32, 48]);
    expect(imageSize(files["android-chrome-512x512.png"]!)).toEqual({ width: 512, height: 512 });
    expect(JSON.parse(new TextDecoder().decode(files["site.webmanifest"])).name).toBe("My Site");
    const [corner] = await pixels(page, files["android-chrome-512x512.png"]!, [[2, 2]]);
    expect(near(corner!, [79, 70, 229, 255], 6)).toBe(true);
    await expect(page.getByTestId("fav-done")).toHaveText("Package ready: 8 files.");

    await page.getByTestId("fav-mode-image").check();
    await page.getByTestId("file-input").setInputFiles(fixture("graphic-alpha.png"));
    await page.getByTestId("fav-transparent").check();
    await page.getByTestId("fav-shape").selectOption("circle");
    const zip2 = await downloadResult(page, "fav2.zip");
    expect(zip2.name).toBe("graphic-alpha-favicons.zip");
    const f2 = unzipSync(readFileSync(zip2.path));
    const [c1] = await pixels(page, f2["android-chrome-192x192.png"]!, [[1, 1]]);
    expect(c1![3]).toBe(0);
    const [apple] = await pixels(page, f2["apple-touch-icon.png"]!, [[1, 1]]);
    expect(apple![3]).toBe(255);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("social image resizer exports several sizes as a ZIP and one size as an image", async ({ page }) => {
    await page.goto("/en/tools/social-media-image-resizer/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("soc-previews").locator("img")).toHaveCount(3);
    await page.getByTestId("soc-yt-thumb").check();
    await expect(page.getByTestId("soc-previews").locator("img")).toHaveCount(4);
    const zip = await downloadResult(page, "social.zip");
    expect(zip.name).toBe("photo-landscape-social.zip");
    const files = unzipSync(readFileSync(zip.path));
    const sizes = Object.entries(files).map(([n, b]) => [n, imageSize(b)] as const);
    expect(sizes).toContainEqual(["photo-landscape-ig-square-1080x1080.jpg", { width: 1080, height: 1080 }]);
    expect(sizes).toContainEqual(["photo-landscape-yt-thumb-1280x720.jpg", { width: 1280, height: 720 }]);
    for (const id of ["ig-square", "fb-post", "x-post"]) await page.getByTestId(`soc-${id}`).uncheck();
    await page.getByTestId("soc-mode").selectOption("fit");
    await page.getByTestId("soc-format").selectOption("image/png");
    const one = await downloadResult(page, "thumb.png");
    expect(one.name).toBe("photo-landscape-yt-thumb-1280x720.png");
    expect(imageSize(readFileSync(one.path))).toEqual({ width: 1280, height: 720 });
  });

  test("OG image maker draws 1200×630 with Turkish text and gives escaped meta tags", async ({ page }) => {
    await page.goto("/tr/tools/open-graph-image-maker/");
    await expect(page.getByTestId("og-preview")).toBeVisible();
    await page.getByTestId("og-title").fill("Şirket içi ğüşıöç İstanbul raporu");
    await page.getByTestId("og-gradient").uncheck();
    await page.getByTestId("file-input").setInputFiles(fixture("graphic.png"));
    await expect(page.getByTestId("og-logo-remove")).toBeVisible();
    const png = await downloadResult(page, "og.png");
    expect(png.name).toBe("Şirket içi ğüşıöç İstanbul raporu.png");
    const bytes = readFileSync(png.path);
    expect(imageSize(bytes)).toEqual({ width: 1200, height: 630 });
    const [bg] = await pixels(page, bytes, [[5, 5]]);
    expect(near(bg!, [30, 27, 75, 255], 4)).toBe(true);
    await page.getByTestId("og-url").fill('https://example.com/og.png?a=1&b="x"');
    await expect(page.getByTestId("og-tags")).toContainText('content="https://example.com/og.png?a=1&amp;b=&quot;x&quot;"');
    await expect(page.getByTestId("og-tags")).toContainText('og:image:alt" content="Şirket içi');
  });
});
