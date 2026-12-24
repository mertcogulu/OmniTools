import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const SOURCE = "tests/fixtures/graphic.png";

test.describe("Security tools", () => {
  test("encrypts a file and decrypts it back, without uploading", async ({ page, baseURL }) => {
    test.setTimeout(60_000);
    const requests = recordRequests(page);
    await page.goto("/en/tools/aes-gcm-file-encryptor/");
    await page.getByTestId("file-input").setInputFiles(SOURCE);
    await page.getByTestId("aes-password").fill("tulip-river-42-lantern");
    await expect(page.getByTestId("aes-run")).toBeDisabled();
    await page.getByTestId("aes-confirm").fill("tulip-river-42-lanterm");
    await expect(page.getByText("The passwords don't match.")).toBeVisible();
    await page.getByTestId("aes-confirm").fill("tulip-river-42-lantern");
    await page.getByTestId("aes-run").click();
    await expect(page.getByTestId("aes-done")).toContainText("graphic.png.tlya");
    const enc = await downloadResult(page, "graphic.png.tlya");
    expect(enc.name).toBe("graphic.png.tlya");
    const encBytes = readFileSync(enc.path);
    expect(encBytes.subarray(0, 4).toString("latin1")).toBe("TLYA");

    await page.goto("/en/tools/aes-gcm-file-decryptor/");
    await page.getByTestId("file-input").setInputFiles(enc.path);
    await page.getByTestId("aes-password").fill("wrong password");
    await page.getByTestId("aes-run").click();
    await expect(page.getByTestId("aes-error")).toHaveText("Wrong password, or the file was changed or damaged.");
    await page.getByTestId("aes-password").fill("tulip-river-42-lantern");
    await page.getByTestId("aes-run").click();
    await expect(page.getByTestId("aes-done")).toContainText("graphic.png");
    const dec = await downloadResult(page, "graphic.png");
    expect(dec.name).toBe("graphic.png");
    expect(readFileSync(dec.path).equals(readFileSync(SOURCE))).toBe(true);

    await page.getByRole("button", { name: "Start over" }).click();
    await page.getByTestId("file-input").setInputFiles(SOURCE);
    await page.getByTestId("aes-password").fill("x");
    await page.getByTestId("aes-run").click();
    await expect(page.getByTestId("aes-error")).toHaveText("This isn't a file made with the AES-GCM file encryptor.");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("password strength and entropy", async ({ page }) => {
    await page.goto("/en/tools/password-strength-estimator/");
    await page.getByTestId("ps-input").fill("P@ssw0rd1987");
    await expect(page.getByTestId("ps-score")).toHaveText("Very weak");
    await expect(page.getByTestId("ps-findings")).toContainText("very common password");
    await expect(page.getByTestId("ps-findings")).toContainText("a year");
    await expect(page.getByTestId("crack-offlineFast")).toHaveText("instantly");
    await page.getByRole("button", { name: "Show password" }).click();
    await expect(page.getByTestId("ps-segments")).toContainText("1987");
    await page.getByTestId("ps-input").fill("t7#Kq9!vZp2@wL");
    await expect(page.getByTestId("ps-score")).toHaveText("Very strong");
    await expect(page.getByTestId("ps-findings")).toHaveCount(0);

    await page.goto("/en/tools/password-entropy-estimator/");
    await expect(page.getByTestId("en-bits")).toHaveText("105.12 bits");
    await expect(page.getByTestId("en-formula")).toHaveText("16 × log₂(95)");
    await page.getByTestId("en-class-symbols").uncheck();
    await expect(page.getByTestId("en-formula")).toHaveText("16 × log₂(62)");
    await page.getByTestId("en-mode").selectOption("words");
    await expect(page.getByTestId("en-bits")).toHaveText("77.55 bits");
  });

  test("CSP and Permissions-Policy builders, in Turkish too", async ({ page }) => {
    await page.goto("/en/tools/csp-header-builder/");
    await expect(page.getByTestId("csp-header")).toHaveText("Content-Security-Policy: default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests");
    await expect(page.getByTestId("csp-meta")).not.toContainText("frame-ancestors");
    await page.getByTestId("csp-on-script-src").check();
    await page.getByRole("group", { name: "Quick sources for script-src" }).getByRole("button", { name: "'unsafe-inline'" }).click();
    await expect(page.getByTestId("csp-warnings")).toContainText("inline scripts are not protected");
    await page.getByTestId("csp-src-script-src").fill("'self' https://cdn.example.com ht!tp");
    await expect(page.getByTestId("csp-invalid")).toContainText("ht!tp");
    await expect(page.getByTestId("csp-header")).toContainText("script-src 'self' https://cdn.example.com;");
    await page.locator("summary", { hasText: "Import an existing policy" }).click();
    await page.getByTestId("csp-import").fill("Content-Security-Policy: default-src 'none'; img-src https:");
    await page.getByTestId("csp-import-run").click();
    await expect(page.getByTestId("csp-header")).toHaveText("Content-Security-Policy: default-src 'none'; img-src https:");

    await page.goto("/en/tools/permissions-policy-builder/");
    await expect(page.getByTestId("pp-header")).toHaveText("Permissions-Policy: bluetooth=(), browsing-topics=(), camera=(), display-capture=(), geolocation=(), hid=(), microphone=(), midi=(), payment=(), serial=(), usb=()");
    await page.getByTestId("pp-geolocation").selectOption("origins");
    await page.getByTestId("pp-origins-geolocation").fill("https://maps.example.com");
    await expect(page.getByTestId("pp-header")).toContainText('geolocation=(self "https://maps.example.com")');
    await expect(page.getByTestId("pp-iframe")).toContainText("geolocation 'self' https://maps.example.com");
    await page.getByTestId("pp-clear").click();
    await expect(page.getByText("Choose a setting for at least one feature.")).toBeVisible();

    await page.goto("/tr/tools/password-strength-estimator/");
    await page.getByTestId("ps-input").fill("qwerty");
    await expect(page.getByTestId("ps-score")).toHaveText("Çok zayıf");
  });
});
