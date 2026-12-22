import { describe, expect, it } from "vitest";
import { callingCodeLength, DEFAULT_EMAIL_OPTIONS as E, DEFAULT_PHONE_OPTIONS as P, findEmails, findPhones, isLikelyPhone, maskEmail, maskEmails, maskPhone, maskPhones } from "@/tools/privacy/mask";
import { inspectUrls, MAX_URLS, trackerInfo } from "@/tools/url/tracking";

describe("email masking", () => {
  const text = "Mail john.smith@example.com, ayşe@örnek.com.tr or x@y.io. Not: a@b, @handle, foo@bar.c";

  it("finds addresses, including Unicode ones, and skips non-addresses", () => {
    expect(findEmails(text).map((e) => e.value)).toEqual(["john.smith@example.com", "ayşe@örnek.com.tr", "x@y.io"]);
    expect(findEmails("see <bob+news@mail.example.org>.")[0].value).toBe("bob+news@mail.example.org");
  });

  it("keeps the first characters and the domain by default", () => {
    expect(maskEmails(text, E)).toEqual({ text: "Mail j*********@example.com, a***@örnek.com.tr or *@y.io. Not: a@b, @handle, foo@bar.c", count: 3 });
  });

  it("can keep only the TLD, hide the length, or hide everything", () => {
    expect(maskEmail("john.smith@example.com", { ...E, domain: "tld", fixedLength: true })).toBe("j***@***.com");
    expect(maskEmail("ayşe@örnek.com.tr", { ...E, domain: "tld" })).toBe("a***@*****.***.tr");
    expect(maskEmail("john.smith@example.com", { ...E, domain: "none", keepStart: 0 })).toBe("**********@*******.***");
    expect(maskEmail("ab@example.com", { ...E, keepStart: 3, maskChar: "•" })).toBe("a•@example.com");
  });
});

describe("phone masking", () => {
  const text = `Call +90 532 123 45 67 or (212) 555-0199, +44 20 7946 0958, 0049 30 1234567, +905321234567.
Not phones: 2024-01-15, 15.01.2024, 192.168.1.10, 3.14159265, order 1234567, v1.2.3, 12:30, 1,234,567, ISBN 978-3-16-148410-0`;

  it("finds phone numbers and skips dates, IPs, decimals, short IDs and ISBNs", () => {
    expect(findPhones(text)).toEqual(["+90 532 123 45 67", "(212) 555-0199", "+44 20 7946 0958", "0049 30 1234567", "+905321234567"]);
    expect(isLikelyPhone("5321234567")).toBe(true);
    expect(isLikelyPhone("1234567")).toBe(false);
    expect(isLikelyPhone("+1234567890123456")).toBe(false);
  });

  it("keeps the calling code and the last digits, with the original spacing", () => {
    expect(maskPhones(text, P).text.split("\n")[0]).toBe("Call +90 *** *** ** 67 or (***) ***-**99, +44 ** **** **58, 0049 ** *****67, +90********67.");
    expect(maskPhones(text, P).count).toBe(5);
    expect(maskPhone("+1 415 555 2671", { ...P, keepLast: 4 })).toBe("+1 *** *** 2671");
    expect(maskPhone("+7 495 123-45-67", P)).toBe("+7 *** ***-**-67");
    expect(maskPhone("+380 44 123 4567", { ...P, keepCountryCode: false, keepLast: 0, maskChar: "x" })).toBe("+xxx xx xxx xxxx");
  });

  it("knows the length of E.164 calling codes", () => {
    expect(callingCodeLength("15551234567")).toBe(1);
    expect(callingCodeLength("74951234567")).toBe(1);
    expect(callingCodeLength("905321234567")).toBe(2);
    expect(callingCodeLength("447946095800")).toBe(2);
    expect(callingCodeLength("380441234567")).toBe(3);
    expect(callingCodeLength("971501234567")).toBe(3);
  });
});

describe("URL tracking inspector", () => {
  it("classifies each parameter and gives the cleaned URL", () => {
    const { results, skipped } = inspectUrls(
      "https://shop.example/p?id=7&utm_source=news&fbclid=IwAR0&mc_eid=abc123&color=red#top\nnot a url\nexample.com/a?gclid=x",
    );
    expect(skipped).toBe(1);
    expect(results).toHaveLength(2);
    const [a, b] = results;
    expect(a.params.map((p) => [p.key, p.info?.kind ?? null, p.info?.source ?? null])).toEqual([
      ["id", null, null],
      ["utm_source", "campaign", "UTM"],
      ["fbclid", "click", "Meta (Facebook)"],
      ["mc_eid", "recipient", "Mailchimp"],
      ["color", null, null],
    ]);
    expect(a.tracking).toBe(3);
    expect(a.cleaned).toBe("https://shop.example/p?id=7&color=red#top");
    expect(b.url.addedScheme).toBe(true);
    expect(b.cleaned).toBe("https://example.com/a");
  });

  it("leaves a clean URL unchanged and caps the list", () => {
    expect(inspectUrls("https://example.com/?q=1").results[0]).toMatchObject({ tracking: 0, cleaned: "https://example.com/?q=1" });
    expect(inspectUrls(Array(MAX_URLS + 3).fill("https://a.example/").join("\n")).truncated).toBe(true);
    expect(trackerInfo("UTM_Campaign")).toEqual({ kind: "campaign", source: "UTM" });
    expect(trackerInfo("page")).toBeNull();
  });
});
