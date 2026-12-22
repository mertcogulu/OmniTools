import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import ru from "@/messages/ru.json";
import tr from "@/messages/tr.json";
import { classOf, filterStatuses, HTTP_STATUSES } from "@/tools/web/http-status";

const describeEn = (code: number) => (en.tools["http-status-code-reference"].ui.codes as Record<string, string>)[code] ?? "";
const codes = (list: { code: number }[]) => list.map((s) => s.code);

describe("HTTP status reference", () => {
  it("lists every registered code once, in order, with a description in each language", () => {
    const all = codes(HTTP_STATUSES);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort((a, b) => a - b)).toEqual(all);
    expect(all).toHaveLength(62);
    expect(all).not.toContain(306);
    for (const m of [en, tr, ru]) expect(Object.keys(m.tools["http-status-code-reference"].ui.codes).map(Number)).toEqual(all);
  });

  it("filters by number prefix, class, words and accents", () => {
    expect(codes(filterStatuses(HTTP_STATUSES, "40", null, describeEn))).toEqual([400, 401, 402, 403, 404, 405, 406, 407, 408, 409]);
    expect(codes(filterStatuses(HTTP_STATUSES, "", 1, describeEn))).toEqual([100, 101, 102, 103]);
    expect(filterStatuses(HTTP_STATUSES, "5xx", null, describeEn)).toHaveLength(11);
    expect(codes(filterStatuses(HTTP_STATUSES, "too many", null, describeEn))).toEqual([429]);
    expect(codes(filterStatuses(HTTP_STATUSES, "redirect", 3, describeEn))).toContain(308);
    expect(codes(filterStatuses(HTTP_STATUSES, "teapot", null, describeEn))).toEqual([418]);
    const describeTr = (code: number) => (tr.tools["http-status-code-reference"].ui.codes as Record<string, string>)[code] ?? "";
    expect(codes(filterStatuses(HTTP_STATUSES, "BULUNAMADI", null, describeTr))).toContain(404);
    expect(classOf(511)).toBe(5);
  });
});
