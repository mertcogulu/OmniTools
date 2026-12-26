import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

const PROTECT = "/en/tools/password-protect-pdf/";
const UNLOCK = "/en/tools/unlock-pdf-with-known-password/";

test.describe("Password-protect PDF and Unlock PDF", () => {
  test("protects a PDF with AES-256 and unlocks it again, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(PROTECT);
    await page.getByTestId("file-input").setInputFiles(fixture("a-2-pages.pdf"));
    await expect(page.getByTestId("crypt-file")).toContainText("a-2-pages.pdf");
    const run = page.getByTestId("crypt-run");
    await expect(run).toBeDisabled();
    await page.getByTestId("crypt-password").fill("Tulyra-2026");
    await page.getByTestId("crypt-confirm").fill("Tulyra-202");
    await expect(page.getByTestId("crypt-mismatch")).toBeVisible();
    await expect(run).toBeDisabled();
    await page.getByTestId("crypt-confirm").fill("Tulyra-2026");
    await run.click();
    await expect(page.getByRole("heading", { name: "Your PDF is password-protected" })).toBeFocused();
    await expect(page.getByTestId("crypt-summary")).toContainText("AES-256");
    const { path, name } = await downloadResult(page, "locked.pdf");
    expect(name).toBe("a-2-pages-protected.pdf");
    const locked = readFileSync(path);
    expect(locked.toString("latin1")).toMatch(/\/Filter \/Standard[\s\S]*\/V 5/);

    await page.goto(UNLOCK);
    await page.getByTestId("file-input").setInputFiles({ name: "locked.pdf", mimeType: "application/pdf", buffer: locked });
    await page.getByTestId("crypt-password").fill("wrong");
    await page.getByTestId("crypt-run").click();
    await expect(page.getByTestId("crypt-wrong-password")).toBeVisible();
    await page.getByTestId("crypt-password").fill("Tulyra-2026");
    await expect(page.getByTestId("crypt-wrong-password")).toHaveCount(0);
    await page.getByTestId("crypt-run").click();
    await expect(page.getByRole("heading", { name: "Password removed" })).toBeFocused();
    await expect(page.getByTestId("crypt-summary")).toContainText("AES-256 · 2 pages");
    const out = await downloadResult(page, "open.pdf");
    expect(out.name).toBe("locked-unlocked.pdf");
    expect((await readPdf(out.path)).pageTexts).toEqual(["A-1", "A-2"]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("asks for the permissions password of a restricted file and explains other cases", async ({ page }) => {
    await page.goto(UNLOCK);
    // Encrypted by macOS: AES-128, copying and editing restricted.
    await page.getByTestId("file-input").setInputFiles(fixture("apple-aes128-restricted.pdf"));
    await page.getByTestId("crypt-password").fill("open123");
    await page.getByTestId("crypt-run").click();
    await expect(page.getByTestId("crypt-needs-owner")).toBeVisible();
    await expect(page.getByText("Permissions password", { exact: true })).toBeVisible();
    await page.getByTestId("crypt-password").fill("owner456");
    await page.getByTestId("crypt-run").click();
    await expect(page.getByRole("heading", { name: "Password removed" })).toBeVisible();
    await expect(page.getByTestId("crypt-summary")).toContainText("AES-128");
    await page.getByRole("button", { name: "Start over" }).click();
    await page.getByTestId("file-input").setInputFiles(fixture("c-1-page.pdf"));
    await page.getByTestId("crypt-run").click();
    await expect(page.getByTestId("crypt-not-encrypted")).toBeVisible();

    await page.goto(PROTECT);
    await page.getByTestId("file-input").setInputFiles(fixture("encrypted.pdf"));
    await expect(page.getByTestId("crypt-error")).toHaveCount(0);
    await page.getByTestId("crypt-password").fill("ş-password");
    await expect(page.getByTestId("crypt-nonascii")).toBeVisible();
    await page.getByTestId("crypt-confirm").fill("ş-password");
    await page.getByTestId("crypt-run").click();
    await expect(page.getByTestId("crypt-error")).toContainText("already has a password");
  });
});
