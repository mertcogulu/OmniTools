import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { THEME_INIT_SCRIPT } from "../../components/layout/theme";
import { asPayload, fixture } from "./helpers";
import { docx, jpegWithLocation } from "../unit/meta-fixtures";

async function expectNoSeriousA11yViolations(page: Page) {
  // Tools load on demand; check the tool itself, not its loading placeholder.
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
}

test.describe("site", () => {
  test("root picks a language and lands on a localized home", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/(en|tr|ru)\/$/);
  });

  test("home shows real counts and only released tools", async ({ page }) => {
    await page.goto("/en/");
    await expect(page.getByText("428 tools ready to use", { exact: true })).toBeVisible();
    // No roadmap anywhere on the site (D-081): no counts of planned work, no links to it.
    await expect(page.getByText(/roadmap|planned/i)).toHaveCount(0);
    await expect(page.locator('a[href*="/roadmap"]')).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Merge PDF/ }).first()).toBeVisible();
    // Planned tools are never links.
    await expect(page.locator('a[href*="/tools/edit-existing-pdf-text"]')).toHaveCount(0);
  });

  test("planned tools have no page", async ({ page }) => {
    const res = await page.goto("/en/tools/edit-existing-pdf-text/");
    expect(res?.status()).toBe(404);
  });

  test("category pages show only released tools, and empty categories have no page", async ({ page }) => {
    await page.goto("/en/categories/pdf/");
    await expect(page.getByRole("link", { name: /Merge PDF/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Split PDF/ })).toBeVisible();
    await expect(page.getByText("Edit existing PDF text")).toHaveCount(0);
    await expect(page.getByText(/planned/i)).toHaveCount(0);
    // OCR & AI has no released tool yet: no card on the home page, no link in the footer, no page.
    await page.goto("/en/");
    await expect(page.locator('a[href="/en/categories/ocr-ai/"]')).toHaveCount(0);
    await expect(page.locator('a[href="/en/categories/video/"]').first()).toBeVisible();
    expect((await page.goto("/en/categories/ocr-ai/"))?.status()).toBe(404);
    await page.goto("/en/categories/video/");
    await expect(page.getByRole("link", { name: /Video to GIF/ })).toBeVisible();
    expect((await page.goto("/en/roadmap/"))?.status()).toBe(404);
  });

  test("search finds tools across languages and navigates", async ({ page, isMobile }) => {
    await page.goto("/en/");
    const box = page.getByRole("dialog").getByRole("combobox");
    // The shortcut works once the page is interactive; on slow machines keep trying until then.
    await expect(async () => {
      if (isMobile) await page.getByRole("button", { name: "Search tools" }).click();
      else await page.keyboard.press("/");
      await expect(box).toBeFocused({ timeout: 1000 });
    }).toPass({ timeout: 15000 });
    await box.fill("birleştir");
    await expect(page.getByRole("option", { name: /Merge PDF/ })).toBeVisible();
    await box.press("Enter");
    await expect(page).toHaveURL(/\/en\/tools\/merge-pdf\/$/);
  });

  test("home universal drop hands files to the tool without uploading", async ({ page }) => {
    await page.goto("/en/");
    await page.getByTestId("file-input").setInputFiles([fixture("a-2-pages.pdf"), fixture("c-1-page.pdf")]);
    await expect(page.getByText("Detected: PDF")).toBeVisible();
    await page.getByRole("button", { name: /Merge PDF/ }).click();
    await expect(page).toHaveURL(/\/en\/tools\/merge-pdf\/$/);
    await expect(page.getByTestId("file-list").locator("li")).toHaveCount(2);
  });

  test("language switcher keeps the current page", async ({ page, isMobile }) => {
    await page.goto("/en/tools/merge-pdf/");
    if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("link", { name: "Русский" }).filter({ visible: true }).click();
    await expect(page).toHaveURL(/\/ru\/tools\/merge-pdf\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Объединить PDF");
  });

  test("SEO: reviewed locale is indexable with hreflang; unreviewed locales are noindex", async ({ page }) => {
    await page.goto("/en/tools/merge-pdf/");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /index, follow/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/en\/tools\/merge-pdf\/$/);
    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute("content", /connect-src 'self'/);
    await page.goto("/tr/tools/merge-pdf/");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });

  test("dark theme toggles and persists", async ({ page }) => {
    await page.goto("/en/about/");
    // A click can land before hydration (ignored, or replayed later), so click only while the
    // theme is light and require the dark theme to be both applied and saved, and to stay so.
    const toggle = page.getByRole("button", { name: "Dark theme" });
    const darkAndSaved = () =>
      page.evaluate(() => document.documentElement.classList.contains("dark") && localStorage.getItem("tulyra:theme") === "dark");
    await expect(async () => {
      if (!(await darkAndSaved())) await toggle.click({ timeout: 2000 });
      await page.waitForTimeout(400);
      expect(await darkAndSaved()).toBe(true);
    }).toPass({ timeout: 30_000 });
    // A hydration error (React #418) re-renders <html> on the client and drops the class (D-106).
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.waitForLoadState("load");
    expect(errors).toEqual([]);
  });

  test("theme script reaches the page data as text, not as a client reference", async ({ request }) => {
    // A client reference makes hydration of <head> wait for a script chunk, which under load
    // broke hydration of the whole page (D-106). Check the React Server Components payload.
    const html = await (await request.get("/en/about/")).text();
    const payload = [...html.matchAll(/self\.__next_f\.push\((\[[\s\S]*?\])\)<\/script>/g)]
      .map((m) => JSON.parse(m[1]) as [number, string?])
      .filter((chunk) => chunk[0] === 1)
      .map((chunk) => chunk[1])
      .join("");
    expect(payload).toContain(`"__html":${JSON.stringify(THEME_INIT_SCRIPT)}`);
  });

  for (const path of ["/en/", "/ru/", "/en/tools/merge-pdf/", "/en/categories/pdf/", "/tr/about/"]) {
    test(`no serious accessibility violations on ${path}`, async ({ page }) => {
      await page.goto(path);
      await expectNoSeriousA11yViolations(page);
    });
  }

  test("no serious accessibility violations with files loaded, in dark mode", async ({ page }) => {
    await page.goto("/en/tools/merge-pdf/");
    await page.getByRole("button", { name: "Dark theme" }).click();
    await page.getByTestId("file-input").setInputFiles([fixture("a-2-pages.pdf"), fixture("encrypted.pdf")]);
    await expect(page.getByTestId("file-list")).toContainText("password-protected");
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in JPG to PDF with images and options", async ({ page }) => {
    await page.goto("/en/tools/jpg-to-pdf/");
    await page.getByTestId("file-input").setInputFiles([fixture("photo-landscape.jpg"), fixture("graphic.png")]);
    await expect(page.getByTestId("image-item").nth(1)).toContainText("isn't a JPG file");
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in PDF to PNG options and PDF to text results", async ({ page }) => {
    await page.goto("/en/tools/pdf-to-png/");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await expect(page.getByTestId("page")).toHaveCount(3);
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/pdf-to-text/");
    await page.getByTestId("file-input").setInputFiles(fixture("text-3-pages.pdf"));
    await page.getByRole("button", { name: /^Extract text/ }).click();
    await expect(page.getByTestId("text-preview")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the encrypted ZIP tools", async ({ page }) => {
    for (const slug of ["create-encrypted-zip", "extract-encrypted-zip-with-password"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    await page.getByTestId("file-input").setInputFiles(fixture("7zip-aes256.zip"));
    await page.getByTestId("dz-password").fill("Secret123");
    await page.getByTestId("dz-unlock").click();
    await expect(page.getByTestId("dz-unlocked")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the privacy metadata tools", async ({ page }) => {
    await page.goto("/en/tools/remove-image-location-metadata/");
    await page.getByTestId("file-input").setInputFiles([{ name: "trip.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpegWithLocation()) }, asPayload("folder/a.txt", "text/plain")]);
    await expect(page.getByTestId("loc-summary")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/remove-document-metadata/");
    await page.getByTestId("file-input").setInputFiles({ name: "plan.docx", mimeType: "application/octet-stream", buffer: Buffer.from(docx()) });
    await expect(page.getByTestId("dm-table")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the flashcard and quiz tools", async ({ page }) => {
    await page.goto("/en/tools/flashcard-editor/");
    await page.getByTestId("fc-import-box").locator("summary").click();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/flashcard-quiz/");
    await page.getByTestId("fq-sample").click();
    await page.getByTestId("fq-mode-type").check();
    await page.getByTestId("fq-start").click();
    await page.getByTestId("fq-check").click();
    await expect(page.getByTestId("fq-verdict")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/multiple-choice-quiz-builder/");
    await page.getByTestId("qb-text-0").fill("Q?");
    await page.getByTestId("qb-opt-0-0").fill("a");
    await page.getByTestId("qb-opt-0-1").fill("b");
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the printable planners", async ({ page }) => {
    for (const slug of ["weekly-planner", "daily-task-checklist", "habit-tracker", "cornell-notes-template", "printable-calendar"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expect(page.getByTestId("sheet-preview")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the resume and invoice builders", async ({ page }) => {
    for (const slug of ["resume-template-builder", "invoice-template-builder"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expect(page.getByTestId("sheet-preview")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the Kanban board and project timeline", async ({ page }) => {
    await page.goto("/en/tools/kanban-board/");
    await expect(page.getByTestId("kb-col-0")).toBeVisible();
    await page.getByTestId("kb-edit-0-0").click();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/project-timeline-maker/");
    await expect(page.getByTestId("pt-chart")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the PDF search, thumbnail and image tools", async ({ page }) => {
    await page.goto("/en/tools/pdf-text-search/");
    await page.getByTestId("file-input").setInputFiles(fixture("d-10-pages.pdf"));
    await page.getByTestId("pi-query").fill("D-1");
    await expect(page.getByTestId("pi-matches")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/pdf-page-thumbnails/");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await page.getByTestId("pi-make").click();
    await expect(page.getByTestId("pi-result")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/extract-pdf-images/");
    await page.getByTestId("file-input").setInputFiles(fixture("image-only.pdf"));
    await page.getByTestId("pi-extract").click();
    await expect(page.getByTestId("pi-result")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the audio tools", async ({ page }) => {
    // One second of a quiet 440 Hz tone, 16-bit mono WAV at 8 kHz.
    const n = 8000;
    const wav = Buffer.alloc(44 + n * 2);
    wav.write("RIFFxxxxWAVEfmt ", 0, "latin1");
    wav.writeUInt32LE(36 + n * 2, 4);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36, "latin1");
    wav.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / 8000)), 44 + i * 2);
    for (const slug of ["trim-audio", "fade-audio-in-and-out", "normalize-volume", "change-audio-sample-rate"]) {
      await page.goto(`/en/tools/${slug}/`);
      await page.getByTestId("file-input").setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav });
      await page.getByTestId("au-make").click();
      await expect(page.getByTestId("au-result")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
    await page.goto("/en/tools/remove-audio-silence/");
    await page.getByTestId("file-input").setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav });
    await expect(page.getByTestId("au-found")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/audio-waveform-viewer/");
    await page.getByTestId("file-input").setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav });
    await expect(page.getByTestId("wv-stats")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/wav-to-flac/");
    await page.getByTestId("file-input").setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav });
    await page.getByTestId("au-make").click();
    await expect(page.getByTestId("au-result")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/edit-audio-metadata/");
    await page.getByTestId("file-input").setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav });
    await page.getByTestId("au-make").click();
    await expect(page.getByTestId("au-result")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/audio-spectrum-viewer/");
    await page.getByTestId("file-input").setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav });
    await expect(page.getByTestId("sp-strongest")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/adjust-audio-speed/");
    await page.getByTestId("file-input").setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav });
    await page.getByTestId("au-make").click();
    await expect(page.getByTestId("au-result")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/merge-audio/");
    await page.getByTestId("file-input").setInputFiles([
      { name: "a.wav", mimeType: "audio/wav", buffer: wav },
      { name: "b.wav", mimeType: "audio/wav", buffer: wav },
    ]);
    await page.getByTestId("au-make").click();
    await expect(page.getByTestId("au-result")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/generate-test-tone/");
    await page.getByTestId("tg-sweep").selectOption("linear");
    await page.getByTestId("au-make").click();
    await expect(page.getByTestId("au-result")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the text, JSON and QR tools", async ({ page }) => {
    // Visits about a hundred tools; shared CI runners need more than the default minute.
    test.setTimeout(240_000);
    await page.goto("/en/tools/word-counter/");
    await page.getByLabel("Your text").fill("Some text to count.");
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/json-formatter/");
    await page.getByTestId("json-input").fill('{"a": }');
    await page.getByRole("button", { name: "Format" }).click();
    await expect(page.getByTestId("json-error")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/qr-code-generator/");
    await page.getByRole("button", { name: "Wi-Fi" }).click();
    await page.getByLabel("Network name (SSID)").fill("Home");
    await expect(page.getByTestId("qr-preview")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/vcard-qr-generator/");
    await page.getByLabel("First name").fill("Ada");
    await expect(page.getByTestId("qr-preview")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/calendar-qr-generator/");
    await page.getByLabel("Event name").fill("Meet");
    await page.getByLabel("Starts").fill("2027-03-05T19:30");
    await page.getByLabel("Ends (optional)").fill("2027-03-05T18:00");
    await expect(page.getByTestId("qr-event-error")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/ean-13-barcode-generator/");
    await page.getByTestId("barcode-input").fill("590123412345");
    await expect(page.getByTestId("barcode-preview")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/code-128-barcode-generator/");
    await page.getByTestId("barcode-input").fill("café");
    await expect(page.getByTestId("barcode-error")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/vcard-file-generator/");
    await page.getByTestId("vcard-firstName").fill("Ada");
    await expect(page.getByTestId("vcard-output")).not.toHaveValue("");
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/placeholder-image-generator/");
    await page.getByTestId("placeholder-width").fill("0");
    await expect(page.getByTestId("placeholder-error")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/edit-pdf-metadata/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/b-3-pages.pdf");
    await expect(page.getByTestId("meta-title")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/remove-pdf-metadata/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/b-3-pages.pdf");
    await expect(page.getByTestId("meta-before")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/add-pdf-page-numbers/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/b-3-pages.pdf");
    await expect(page.getByTestId("number-run")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/add-pdf-text-watermark/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/b-3-pages.pdf");
    await expect(page.getByTestId("watermark-run")).toBeVisible();
    await page.getByTestId("watermark-some-pages").check();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/add-pdf-image-watermark/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/b-3-pages.pdf");
    await page.getByTestId("watermark-image-input").setInputFiles("tests/fixtures/graphic-alpha.png");
    await expect(page.getByTestId("watermark-image-thumb")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    for (const slug of ["svg-optimizer", "favicon-generator", "social-media-image-resizer", "open-graph-image-maker"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["scientific-calculator", "csv-pivot-table", "chart-from-csv"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["stl-viewer", "gltf-viewer", "gltf-to-glb", "glb-to-gltf"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["fill-pdf-forms", "flatten-pdf-forms", "extract-pdf-form-data", "extract-pdf-links"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["printable-graph-paper", "printable-lined-paper", "calendar-event-generator", "matrix-calculator", "generate-sample-csv", "generate-sample-json"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["stl-to-obj", "3d-model-dimensions", "3d-print-material-estimator"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["html-formatter", "sql-formatter", "markdown-preview"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["citation-formatter-apa", "bibliography-sorter", "meeting-agenda-maker", "decision-matrix"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["aes-gcm-file-encryptor", "aes-gcm-file-decryptor", "password-strength-estimator", "password-entropy-estimator", "csp-header-builder", "permissions-policy-builder"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["csv-missing-value-report", "csv-data-profiler", "csv-to-html-table", "html-table-to-csv", "json-to-table-viewer", "flatten-nested-json"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["trip-cost-splitter", "unit-price-comparison", "cooking-portion-scaler", "recipe-unit-converter"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["css-grid-playground", "svg-path-preview", "color-blindness-simulator", "image-dominant-colors"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["cmyk-approximation-converter", "color-palette-generator", "css-color-name-finder", "css-clip-path-generator", "css-flexbox-playground"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["color-gradient-generator", "css-box-shadow-generator", "aspect-ratio-calculator", "typography-scale-generator"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["triangle-geometry-calculator", "density-calculator"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["ohms-law-calculator", "led-resistor-calculator", "parallel-resistor-calculator"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["gpa-calculator", "weighted-grade-calculator", "required-final-exam-score-calculator"]) {
      await page.goto(`/en/tools/${slug}/`);
      await expectNoSeriousA11yViolations(page);
    }
    await page.goto("/en/tools/email-signature-generator/");
    await page.getByTestId("sig-name").fill("Ada");
    await page.getByTestId("sig-email").fill("not-an-email");
    await expect(page.getByTestId("sig-warnings")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/spin-wheel-picker/");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByTestId("wheel-spin").click();
    await expect(page.getByTestId("wheel-history")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    for (const slug of ["crop-pdf-pages", "resize-pdf-pages"]) {
      await page.goto(`/en/tools/${slug}/`);
      await page.getByTestId("file-input").setInputFiles("tests/fixtures/b-3-pages.pdf");
      await page.getByTestId("geometry-some-pages").check();
      await expectNoSeriousA11yViolations(page);
    }
    for (const slug of ["duplicate-pdf-pages", "insert-blank-pdf-pages"]) {
      await page.goto(`/en/tools/${slug}/`);
      await page.getByTestId("file-input").setInputFiles("tests/fixtures/b-3-pages.pdf");
      await page.getByTestId("insert-some-pages").check();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the text transform tools", async ({ page }) => {
    for (const slug of ["sort-lines-alphabetically", "shuffle-lines", "normalize-whitespace", "find-and-replace-text", "unicode-normalizer", "text-line-numbering", "url-encoder", "url-decoder"]) {
      await page.goto(`/en/tools/${slug}/`);
      await page.getByTestId("text-input").fill("b\na\n\n c ");
      await expect(page.getByTestId("text-output")).not.toHaveValue("");
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the UUID and timestamp tools", async ({ page }) => {
    await page.goto("/en/tools/uuid-generator/");
    await expect(page.getByTestId("uuid-output")).not.toHaveValue("");
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/unix-timestamp-converter/");
    await page.getByTestId("time-input").fill("1700000000");
    await expect(page.getByTestId("time-iso")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the batch image converter", async ({ page }) => {
    await page.goto("/en/tools/batch-image-converter/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/photo-landscape.avif");
    await expect(page.getByTestId("image-item")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the text and watermark tools", async ({ page }) => {
    for (const slug of ["add-text-to-image", "add-image-watermark"]) {
      await page.goto(`/en/tools/${slug}/`);
      await page.getByTestId("file-input").setInputFiles("tests/fixtures/photo-landscape.jpg");
      await expect(page.getByTestId("overlay-preview")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the collage maker", async ({ page }) => {
    await page.goto("/en/tools/image-collage-maker/");
    await page.getByTestId("file-input").setInputFiles(["tests/fixtures/photo-landscape.jpg", "tests/fixtures/photo-portrait.jpg"]);
    await expect(page.getByTestId("collage-preview")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in Compress PNG", async ({ page }) => {
    await page.goto("/en/tools/compress-png/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/graphic-alpha.png");
    await page.getByRole("button", { name: "Compress PNG" }).click();
    await expect(page.getByTestId("png-summary")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in Animated GIF to WebP", async ({ page }) => {
    await page.goto("/en/tools/animated-gif-to-webp/");
    await page.getByTestId("file-input").setInputFiles({ name: "a.gif", mimeType: "image/gif", buffer: Buffer.from("R0lGODlhAQABAIAAAP8AAAAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==", "base64") });
    await expect(page.getByTestId("gif-item")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the ICO tools", async ({ page }) => {
    await page.goto("/en/tools/png-to-ico/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/photo-landscape.jpg");
    await expect(page.getByTestId("ico-source")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the SVG converters", async ({ page }) => {
    await page.goto("/en/tools/svg-to-jpg/");
    await page.getByTestId("file-input").setInputFiles({ name: "a.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>') });
    await expect(page.getByTestId("svg-item")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the EXIF tools", async ({ page }) => {
    await page.goto("/en/tools/view-exif-metadata/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/photo-exif-rotated.jpg");
    await expect(page.getByTestId("meta-summary")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/tr/tools/remove-exif-metadata/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/photo-exif-rotated.jpg");
    await expect(page.getByTestId("meta-item")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the Base64 image tools and the color picker", async ({ page }) => {
    await page.goto("/en/tools/image-to-base64/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/graphic.png");
    await expect(page.getByTestId("b64-output")).not.toHaveValue("");
    await expectNoSeriousA11yViolations(page);
    await page.goto("/tr/tools/base64-to-image/");
    await page.getByTestId("text-input").fill((await import("node:fs")).readFileSync("tests/fixtures/graphic.png").toString("base64"));
    await expect(page.getByTestId("b64-preview")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/ru/tools/image-color-picker/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/graphic.png");
    await expect(page.getByTestId("picker-current")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the corner, border and WebP compression tools", async ({ page }) => {
    for (const path of ["/en/tools/image-border-maker/", "/tr/tools/round-image-corners/", "/ru/tools/image-to-grayscale-png/"]) {
      await page.goto(path);
      await page.getByTestId("file-input").setInputFiles("tests/fixtures/photo-landscape.jpg");
      await expect(page.getByTestId("image-item")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the image adjustment tools", async ({ page }) => {
    for (const path of ["/en/tools/blur-image/", "/tr/tools/adjust-brightness/", "/ru/tools/pixelate-image/"]) {
      await page.goto(path);
      await page.getByTestId("file-input").setInputFiles("tests/fixtures/photo-landscape.jpg");
      await expect(page.getByRole("slider").first()).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the image edit tools", async ({ page }) => {
    for (const path of ["/en/tools/rotate-image/", "/tr/tools/flip-image/", "/ru/tools/invert-image-colors/"]) {
      await page.goto(path);
      await expect(page.getByTestId("file-input")).toBeAttached();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the image format converters", async ({ page }) => {
    for (const path of ["/en/tools/jpg-to-webp/", "/tr/tools/webp-to-png/", "/ru/tools/gif-to-png/"]) {
      await page.goto(path);
      await expect(page.getByTestId("file-input")).toBeAttached();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the split, join and rename tools", async ({ page }) => {
    for (const path of ["/en/tools/split-binary-file/", "/tr/tools/join-binary-file-chunks/", "/ru/tools/bulk-rename-files/"]) {
      await page.goto(path);
      await expect(page.getByTestId("file-input")).toBeAttached();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the archive converters and file type detector", async ({ page }) => {
    for (const path of ["/en/tools/zip-to-tar/", "/tr/tools/tar-to-zip/", "/ru/tools/detect-file-type/"]) {
      await page.goto(path);
      await expect(page.getByTestId("file-input")).toBeAttached();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the TAR and GZIP tools", async ({ page }) => {
    for (const path of ["/en/tools/create-tar/", "/tr/tools/extract-tar-gz/", "/ru/tools/create-gzip/", "/en/tools/extract-gzip/"]) {
      await page.goto(path);
      await expect(page.getByTestId("file-input")).toBeAttached();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the MIME reference, binary compare and archive inspector", async ({ page }) => {
    await page.goto("/en/tools/mime-type-reference/");
    await expect(page.getByTestId("mt-list")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    for (const path of ["/tr/tools/compare-binary-files/", "/en/tools/inspect-archive-contents/"]) {
      await page.goto(path);
      await expect(page.getByTestId("file-input").first()).toBeAttached();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the HTTP status code reference", async ({ page }) => {
    for (const path of ["/en/tools/http-status-code-reference/", "/tr/tools/http-status-code-reference/"]) {
      await page.goto(path);
      await expect(page.getByTestId("hs-list")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the CSS formatter and minifier", async ({ page }) => {
    for (const path of ["/en/tools/css-formatter/", "/ru/tools/css-minifier/"]) {
      await page.goto(path);
      await expect(page.getByTestId("css-output")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the file checksum, duplicate and size tools", async ({ page }) => {
    for (const path of ["/en/tools/file-sha-256-checksum/", "/tr/tools/verify-file-checksum/", "/en/tools/find-duplicate-files/", "/ru/tools/file-size-analyzer/"]) {
      await page.goto(path);
      await expect(page.getByTestId("file-input")).toBeAttached();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the cron builder and lorem ipsum generator", async ({ page }) => {
    for (const [path, id] of [
      ["/en/tools/cron-expression-builder/", "cron-runs"],
      ["/tr/tools/lorem-ipsum-generator/", "lorem-output"],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId(id)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in CSV merge, split and header editor", async ({ page }) => {
    for (const [path, id] of [
      ["/en/tools/csv-merge/", "merge-summary"],
      ["/tr/tools/csv-split/", "split-summary"],
      ["/ru/tools/csv-header-editor/", "hdr-output"],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId(id)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the XML tools", async ({ page }) => {
    for (const [path, id] of [
      ["/en/tools/xml-formatter/", "xml-output"],
      ["/tr/tools/xml-validator/", "xml-valid"],
      ["/ru/tools/json-to-xml/", "xml-output"],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId(id)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the text counters and extractors", async ({ page }) => {
    for (const [path, id] of [
      ["/en/tools/character-counter/", "cc-sms"],
      ["/tr/tools/sentence-counter/", "sc-limit"],
      ["/ru/tools/reading-time-estimator/", "rt-result"],
      ["/en/tools/extract-email-addresses/", "ex-output"],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId(id)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the SEO builders", async ({ page }) => {
    for (const [path, id] of [
      ["/en/tools/sitemap-xml-generator/", "sm-output"],
      ["/tr/tools/html-meta-tag-generator/", "meta-output"],
      ["/ru/tools/canonical-url-builder/", "cn-output"],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId(id)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the Pomodoro and SEO tools", async ({ page }) => {
    for (const [path, id] of [
      ["/en/tools/pomodoro-timer/", "pomo-display"],
      ["/tr/tools/robots-txt-generator/", "robots-output"],
      ["/ru/tools/hreflang-tag-generator/", "hl-output"],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId(id)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the web developer tools", async ({ page }) => {
    for (const [path, id] of [
      ["/en/tools/mac-address-validator/", "mac-output"],
      ["/tr/tools/url-slug-generator/", "slug-output"],
      ["/ru/tools/http-header-formatter/", "hdr-security"],
      ["/en/tools/cookie-attribute-inspector/", "ck-card"],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId(id).first()).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the CSV table tools", async ({ page }) => {
    for (const path of ["/en/tools/csv-column-selector/", "/tr/tools/csv-row-filter/", "/ru/tools/csv-deduplicator/", "/en/tools/csv-sorter/"]) {
      await page.goto(path);
      await expect(page.getByTestId("csv-preview")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the CSV tools", async ({ page }) => {
    for (const path of ["/en/tools/csv-to-json/", "/tr/tools/json-to-csv/", "/ru/tools/csv-delimiter-converter/"]) {
      await page.goto(path);
      await expect(page.getByTestId("csv-preview")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the time tools", async ({ page }) => {
    for (const [path, id] of [
      // The results list depends on the machine's zone; the add-zone field is always there.
      ["/en/tools/time-zone-converter/", "tz-add"],
      ["/tr/tools/countdown-timer/", "cd-display"],
      ["/ru/tools/stopwatch/", "sw-display"],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId(id)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the masking and tracking tools", async ({ page }) => {
    for (const path of ["/en/tools/mask-email-addresses/", "/tr/tools/mask-phone-numbers/"]) {
      await page.goto(path);
      await page.getByTestId("mask-input").fill("a.b@example.com +90 532 123 45 67");
      await expect(page.getByTestId("mask-output")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
    await page.goto("/ru/tools/inspect-url-tracking-parameters/");
    await expect(page.getByTestId("trk-table")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the HMAC and JWT tools", async ({ page }) => {
    for (const [path, id] of [
      ["/en/tools/jwt-inspector/", "jwt-claims"],
      ["/tr/tools/jwt-signature-verifier/", "jwt-verify-result"],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId(id)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
    for (const path of ["/en/tools/hmac-generator/", "/ru/tools/hmac-verifier/"]) {
      await page.goto(path);
      await page.getByTestId("hmac-key").fill("key");
      await expect(page.getByTestId("hmac-hex")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the IP tools", async ({ page }) => {
    for (const [path, id] of [
      ["/en/tools/ipv4-subnet-calculator/", "ip-network"],
      ["/ru/tools/ipv6-subnet-calculator/", "ip-network"],
      ["/tr/tools/cidr-range-calculator/", "cidr-blocks"],
      ["/en/tools/ip-address-validator/", "ipv-table"],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId(id)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the URL tools", async ({ page }) => {
    for (const [path, id] of [
      ["/en/tools/url-parser/", "url-params"],
      ["/tr/tools/url-query-builder/", "qb-result"],
      ["/ru/tools/utm-link-builder/", "utm-result"],
      ["/en/tools/remove-utm-parameters/", "rm-result"],
    ]) {
      await page.goto(path);
      await expect(page.getByTestId(id)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the fraction, ratio and quadratic tools", async ({ page }) => {
    for (const path of ["/en/tools/fraction-calculator/", "/tr/tools/ratio-calculator/", "/ru/tools/quadratic-equation-solver/"]) {
      await page.goto(path);
      await expect(page.locator("output").first()).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in the statistics tools", async ({ page }) => {
    await page.goto("/en/tools/standard-deviation-calculator/");
    await expect(page.getByTestId("stats-steps")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/ru/tools/probability-combination-calculator/");
    await expect(page.getByTestId("comb-nCr")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the everyday calculators", async ({ page }) => {
    await page.goto("/en/tools/fuel-cost-calculator/");
    await page.getByTestId("calc-people").fill("x");
    await expect(page.getByText("Enter a number")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/ru/tools/download-time-calculator/");
    await expect(page.getByTestId("calc-out-time")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the colour tools", async ({ page }) => {
    await page.goto("/en/tools/hex-to-rgb/");
    await expect(page.getByTestId("color-out-rgb")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/ru/tools/color-contrast-checker/");
    await expect(page.getByTestId("contrast-ratio")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the dice roller and coin flip", async ({ page }) => {
    await page.goto("/en/tools/dice-roller/");
    await page.getByTestId("dice-roll").click();
    await page.getByTestId("dice-roll").click();
    await expect(page.getByTestId("dice-history")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/ru/tools/coin-flip-simulator/");
    await page.getByTestId("coin-count").fill("50");
    await page.getByTestId("coin-flip").click();
    await expect(page.getByTestId("coin-stats")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the regex tester and diff tools", async ({ page }) => {
    await page.goto("/en/tools/regex-tester/");
    await page.getByTestId("regex-use-replace").check();
    await expect(page.getByTestId("regex-replaced")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/tr/tools/code-diff/");
    await page.getByTestId("diff-a").fill("a\nb\nc");
    await page.getByTestId("diff-b").fill("a\nB\nc\nd");
    await expect(page.getByTestId("diff-table")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("button", { name: "Satır içi" }).click();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the date calculators", async ({ page }) => {
    await page.goto("/en/tools/age-calculator/");
    await page.getByTestId("date-a").fill("1990-06-15");
    await expect(page.getByTestId("date-main")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/tr/tools/business-days-calculator/");
    await page.getByTestId("date-holidays").fill("bad");
    await expect(page.getByTestId("date-main")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the finance calculators", async ({ page }) => {
    await page.goto("/en/tools/loan-payment-calculator/");
    await expect(page.getByTestId("calc-table")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/tr/tools/bill-splitter/");
    await expect(page.getByTestId("calc-shares")).toBeVisible();
    await page.getByTestId("calc-people").fill("x");
    await expect(page.getByText("Bir sayı girin.")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the math calculators", async ({ page }) => {
    await page.goto("/en/tools/percentage-calculator/");
    await expect(page.getByTestId("pct-of")).toHaveText("30");
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/percentage-change-calculator/");
    await expect(page.getByTestId("change-result")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/gcd-calculator/");
    await page.getByTestId("int-list").fill("48 18");
    await expect(page.getByTestId("int-steps")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/prime-number-checker/");
    await page.getByTestId("prime-input").fill("91");
    await expect(page.getByTestId("prime-factors")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the unit converters", async ({ page }) => {
    for (const path of ["/en/tools/volume-converter/", "/ru/tools/temperature-converter/"]) {
      await page.goto(path);
      await expect(page.getByTestId("unit-table")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
    await page.getByTestId("unit-value").fill("x");
    await expect(page.getByTestId("unit-error")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the random generators", async ({ page }) => {
    await page.goto("/en/tools/password-generator/");
    await expect(page.getByTestId("password-strength")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/random-number-generator/");
    await expect(page.getByTestId("number-big")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/random-team-generator/");
    await page.getByTestId("names-input").fill("a\nb\nc\nd");
    await page.getByRole("button", { name: "Make teams" }).click();
    await expect(page.getByTestId("teams-result")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the hash tools", async ({ page }) => {
    for (const slug of ["sha-256-text-hash", "md5-legacy-checksum"]) {
      await page.goto(`/en/tools/${slug}/`);
      await page.getByTestId("hash-text").fill("abc");
      await page.getByTestId("hash-compare").fill("x");
      await expect(page.getByTestId("hash-match")).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    }
  });

  test("no serious accessibility violations in Create ZIP and Extract ZIP", async ({ page }) => {
    await page.goto("/en/tools/create-zip/");
    await page.getByTestId("folder-input").setInputFiles(fixture("folder"));
    await expect(page.getByTestId("zip-item")).toHaveCount(2);
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/extract-zip/");
    await page.getByTestId("file-input").setInputFiles(fixture("archive.zip"));
    await expect(page.getByTestId("entry-list")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("no serious accessibility violations in the image tools (resize options, crop editor, results)", async ({ page }) => {
    await page.goto("/en/tools/resize-image/");
    await page.getByTestId("file-input").setInputFiles([fixture("photo-landscape.jpg"), fixture("pdf-named-as.jpg")]);
    await expect(page.getByTestId("image-item").nth(1)).toContainText("isn't a");
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/crop-image/");
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("crop-frame")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.goto("/en/tools/png-to-jpg/");
    await page.getByTestId("file-input").setInputFiles(fixture("graphic.png"));
    await page.getByRole("button", { name: "Convert to JPG" }).click();
    await expect(page.getByTestId("result-list")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });
});
