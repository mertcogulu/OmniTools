import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

// Expected values were checked with Python's ipaddress module.
test.describe("IP tools", () => {
  test("IPv4 subnet calculator", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/ipv4-subnet-calculator/");
    await expect(page.getByTestId("ip-network")).toHaveText("192.168.10.64/26");
    await expect(page.getByTestId("ip-broadcast")).toHaveText("192.168.10.127");
    await expect(page.getByTestId("ip-hosts-range")).toHaveText("192.168.10.65 – 192.168.10.126");
    await expect(page.getByTestId("ip-usable")).toHaveText("62");
    await expect(page.getByTestId("ip-wildcard")).toHaveText("0.0.0.63");
    await expect(page.getByTestId("ip-int")).toHaveText("3232238157 · 0xC0A80A4D");
    await expect(page.getByTestId("ip-type")).toHaveText("Private (RFC 1918)");
    await page.getByTestId("ip-prefix").selectOption("24");
    await expect(page.getByTestId("ip-input")).toHaveValue("192.168.10.77/24");
    await expect(page.getByTestId("ip-network")).toHaveText("192.168.10.0/24");
    await page.getByTestId("ip-split").selectOption("26");
    await expect(page.getByTestId("ip-split-table").locator("tbody td:first-child")).toHaveText(["192.168.10.0/26", "192.168.10.64/26", "192.168.10.128/26", "192.168.10.192/26"]);
    await page.getByTestId("ip-input").fill("10.0.0.0 255.255.255.254");
    await expect(page.getByTestId("ip-usable")).toHaveText("2");
    await expect(page.getByText("A /31 is a point-to-point link")).toBeVisible();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("IPv6 subnet calculator", async ({ page }) => {
    await page.goto("/en/tools/ipv6-subnet-calculator/");
    await expect(page.getByTestId("ip-network")).toHaveText("2001:db8:abcd::/48");
    await expect(page.getByTestId("ip-total")).toHaveText("1,208,925,819,614,629,174,706,176 (2^80)");
    await expect(page.getByTestId("ip-64s")).toHaveText("65,536");
    await expect(page.getByTestId("ip-last-expanded")).toHaveText("2001:0db8:abcd:ffff:ffff:ffff:ffff:ffff");
    await expect(page.getByTestId("ip-type")).toHaveText("Documentation (examples only)");
    await page.getByTestId("ip-input").fill("192.168.0.1/24");
    await expect(page.getByText("Enter a valid address and prefix.")).toBeVisible();
  });

  test("CIDR range calculator, both directions", async ({ page }) => {
    await page.goto("/en/tools/cidr-range-calculator/");
    await expect(page.getByTestId("cidr-size")).toHaveText("91 addresses");
    await expect(page.getByTestId("cidr-blocks")).toHaveText(
      ["192.168.0.10/31", "192.168.0.12/30", "192.168.0.16/28", "192.168.0.32/27", "192.168.0.64/27", "192.168.0.96/30", "192.168.0.100/32"].join("\n"),
    );
    await page.getByTestId("cidr-input").fill("10.0.0.0/22");
    await expect(page.getByTestId("cidr-first")).toHaveText("10.0.0.0");
    await expect(page.getByTestId("cidr-last")).toHaveText("10.0.3.255");
    await expect(page.getByTestId("cidr-size")).toHaveText("1,024 addresses");
    await page.getByTestId("cidr-input").fill("2001:db8::ff - 2001:db8::");
    await expect(page.getByTestId("cidr-blocks")).toHaveText("2001:db8::/120");
    await page.getByTestId("cidr-input").fill("10.0.0.1 - 2001:db8::1");
    await expect(page.getByText("Both ends of the range must be the same IP version.")).toBeVisible();
  });

  test("IP address validator", async ({ page }) => {
    await page.goto("/en/tools/ip-address-validator/");
    await expect(page.getByTestId("ipv-summary")).toHaveText("3 of 6 valid");
    const rows = page.getByTestId("ipv-table").locator("tbody tr");
    await expect(rows.nth(1)).toContainText("2001:db8::1");
    await expect(rows.nth(2)).toContainText("A number is above 255");
    await expect(rows.nth(3)).toContainText("Leading zero");
    await expect(rows.nth(4)).toContainText("fe80::1%eth0");
    await expect(rows.nth(4)).toContainText("Link-local");
    await page.goto("/tr/tools/ip-address-validator/");
    await page.getByTestId("ipv-input").fill("8.8.8.8");
    await expect(page.getByTestId("ipv-table")).toContainText("Genel (global unicast)");
  });
});
