import { describe, expect, it } from "vitest";
import { computeInvoice, currencyDigits, emptyInvoice, formatMoney, formatRate, parseInvoiceJson, toScaled, type InvoiceItem } from "@/tools/finance/invoice";

const item = (description: string, quantity: string, unitPrice: string, taxRate = ""): InvoiceItem => ({ description, quantity, unitPrice, taxRate });

describe("invoice arithmetic", () => {
  it("parses locale decimals exactly", () => {
    expect(toScaled("1,005", "tr")).toBe(BigInt(1005000));
    expect(toScaled("1.005", "en")).toBe(BigInt(1005000));
    expect(toScaled("1.234,5", "tr")).toBe(BigInt(1234500000));
    expect(toScaled("0.1", "en")).toBe(BigInt(100000));
    expect(toScaled("abc", "en")).toBeNull();
    expect(toScaled("0.0000001", "en")).toBeNull();
    expect(currencyDigits("EUR")).toBe(2);
    expect(currencyDigits("JPY")).toBe(0);
    expect(currencyDigits("KWD")).toBe(3);
  });

  it("rounds lines and taxes without float errors", () => {
    // 3 × 0.1 = 0.30 exactly; 1.005 rounds half up to 1.01.
    const t = computeInvoice([item("a", "3", "0.1", "20"), item("b", "1", "1.005", "20"), item("c", "2", "10", "10")], "", "EUR", "en");
    expect(t.lines.map((l) => l.net)).toEqual([BigInt(30), BigInt(101), BigInt(2000)]);
    expect(t.net).toBe(BigInt(2131));
    expect(t.taxes).toEqual([
      { rate: BigInt(10000000), base: BigInt(2000), tax: BigInt(200) },
      { rate: BigInt(20000000), base: BigInt(131), tax: BigInt(26) },
    ]);
    expect(t.total).toBe(BigInt(2357));
  });

  it("applies a discount, skips blank lines and flags bad input", () => {
    const t = computeInvoice([item("Design", "1,5", "100", "18"), item("", "", ""), item("x", "-1", "5"), item("y", "1", "z"), item("z", "1", "5", "150")], "10", "TRY", "tr");
    expect(t.lines.map((l) => l.error)).toEqual([null, null, "quantity", "price", "tax"]);
    expect(t.gross).toBe(BigInt(15000));
    expect(t.discount).toBe(BigInt(1500));
    expect(t.net).toBe(BigInt(13500));
    expect(t.taxes).toEqual([{ rate: BigInt(18000000), base: BigInt(13500), tax: BigInt(2430) }]);
    expect(t.total).toBe(BigInt(15930));
    expect(computeInvoice([], "120", "EUR", "en").discountError).toBe(true);
    expect(computeInvoice([item("a", "", "5")], "", "JPY", "en").net).toBe(BigInt(5));
  });

  it("formats money and rates", () => {
    expect(formatMoney(BigInt(2357), 2, "EUR", "en")).toBe("€23.57");
    expect(formatMoney(BigInt(15930), 2, "TRY", "tr")).toBe("₺159,30");
    expect(formatMoney(BigInt(1500), 0, "JPY", "en")).toBe("¥1,500");
    expect(formatRate(BigInt(8500000), "tr")).toBe("8,5");
  });

  it("round-trips JSON and rejects other data", () => {
    const inv = { ...emptyInvoice(), number: "2026-001", currency: "USD", items: [item("a", "1", "2", "5")] };
    expect(parseInvoiceJson(JSON.stringify(inv))).toEqual(inv);
    expect(parseInvoiceJson('{"items":[],"currency":"bad"}')).toMatchObject({ currency: "EUR", items: emptyInvoice().items });
    expect(parseInvoiceJson("[1]")).toBeNull();
    expect(parseInvoiceJson("nope")).toBeNull();
  });
});
