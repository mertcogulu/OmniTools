import { describe, expect, it } from "vitest";
import { inUnit, isoUtc, parseTimeInput, relative, toMs, guessUnit } from "@/tools/dev/timestamp";
import { generateUuids, uuidV7Time } from "@/tools/dev/uuid";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-([47])[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("UUIDs", () => {
  it("makes valid, unique version 4 UUIDs", () => {
    const ids = generateUuids(1000, { version: 4, uppercase: false, hyphens: true });
    expect(new Set(ids).size).toBe(1000);
    for (const id of ids) expect(UUID.exec(id)?.[1]).toBe("4");
  });

  it("makes version 7 UUIDs that carry the time and sort in creation order", () => {
    const now = Date.UTC(2026, 11, 22, 12, 0, 0);
    const ids = generateUuids(5000, { version: 7, uppercase: false, hyphens: true }, now);
    for (const id of ids.slice(0, 50)) expect(UUID.exec(id)?.[1]).toBe("7");
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(5000);
    expect(uuidV7Time(ids[0])).toBe(now);
    // 5000 IDs overflow the 12-bit counter, which moves on to the next millisecond.
    expect(uuidV7Time(ids[4999])).toBeGreaterThan(now);
    expect(uuidV7Time(ids[4999])! - now).toBeLessThan(5);
  });

  it("formats in upper case and without hyphens", () => {
    const [id] = generateUuids(1, { version: 4, uppercase: true, hyphens: false });
    expect(id).toMatch(/^[0-9A-F]{12}4[0-9A-F]{3}[89AB][0-9A-F]{15}$/);
  });
});

describe("timestamps", () => {
  it("guesses the unit from the number of digits", () => {
    expect([10, 13, 16, 19].map(guessUnit)).toEqual(["s", "ms", "us", "ns"]);
    const p = parseTimeInput("1700000000123456789", "auto");
    expect(p).toEqual({ ok: true, ns: BigInt("1700000000123456789"), unit: "ns" });
  });

  it("converts exactly, including fractions and negative times", () => {
    const p = parseTimeInput("1700000000.5", "auto");
    expect(p.ok && inUnit(p.ns, "ms")).toBe("1700000000500");
    expect(p.ok && isoUtc(p.ns)).toBe("2023-11-14T22:13:20.5Z");
    const us = parseTimeInput("1700000000000001", "auto");
    expect(us.ok && isoUtc(us.ns)).toBe("2023-11-14T22:13:20.000001Z");
    expect(us.ok && inUnit(us.ns, "s")).toBe("1700000000.000001");
    const neg = parseTimeInput("-1", "s");
    expect(neg.ok && isoUtc(neg.ns)).toBe("1969-12-31T23:59:59Z");
    expect(parseTimeInput("1_700_000_000", "auto")).toMatchObject({ ok: true, unit: "s" });
    expect(parseTimeInput("1700000000", "ms")).toMatchObject({ ok: true, ns: BigInt("1700000000000000") });
  });

  it("reads ISO 8601 dates, with UTC when no zone is given", () => {
    const a = parseTimeInput("2024-02-29T10:30:00+03:00", "auto");
    expect(a.ok && inUnit(a.ns, "s")).toBe("1709191800");
    const b = parseTimeInput("2024-02-29 07:30", "auto");
    expect(b.ok && inUnit(b.ns, "s")).toBe("1709191800");
    expect(parseTimeInput("2024-02-29", "auto")).toMatchObject({ ok: true, unit: "date" });
    expect(parseTimeInput("2023-02-29", "auto")).toEqual({ ok: false, error: "invalid" });
    expect(parseTimeInput("2024-01-01T24:00", "auto")).toEqual({ ok: false, error: "invalid" });
    expect(parseTimeInput("next tuesday", "auto")).toEqual({ ok: false, error: "invalid" });
  });

  it("refuses times JavaScript dates cannot show", () => {
    expect(parseTimeInput("99999999999999999999", "s")).toEqual({ ok: false, error: "out_of_range" });
  });

  it("describes relative time", () => {
    const now = toMs(BigInt("1700000000000000000"));
    expect(relative(now - 3 * 86_400_000, now, "en")).toBe("3 days ago");
    expect(relative(now + 2 * 3_600_000, now, "en")).toBe("in 2 hours");
    expect(relative(now, now, "en")).toBe("now");
  });
});
