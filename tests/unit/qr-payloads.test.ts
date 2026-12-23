import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import { eventPayload, foldLines, makeQr, smsPayload, vcardPayload, type QrMatrix } from "@/tools/qr/qr";

function decode(m: QrMatrix): string | null {
  const scale = 4;
  const margin = 4;
  const w = (m.size + margin * 2) * scale;
  const rgba = new Uint8ClampedArray(w * w * 4).fill(255);
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++) {
      const r = Math.floor(y / scale) - margin;
      const c = Math.floor(x / scale) - margin;
      if (r >= 0 && c >= 0 && r < m.size && c < m.size && m.dark[r]![c]) rgba.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
    }
  return jsQR(rgba, w, w)?.data ?? null;
}

const EVENT = { title: "Team dinner", start: "2026-12-24T19:30", end: "2026-12-24T22:00", allDay: false, location: "Kadıköy, İstanbul", description: "Bring; snacks\nand fun" };

describe("QR content", () => {
  it("builds SMS content with a cleaned number", () => {
    expect(smsPayload("+90 (532) 123-45-67", "On my way: 5 min")).toBe("SMSTO:+905321234567:On my way: 5 min");
    expect(smsPayload("112", "")).toBe("SMSTO:112:");
  });

  it("builds a vCard 3.0 with escaping and only the fields given", () => {
    const v = vcardPayload({ firstName: "Ayşe", lastName: "Yılmaz", organization: "Acme, Inc.", mobile: "+90 532 000 00 00", email: "ayse@example.com", city: "İzmir", country: "Türkiye", note: "Line 1\nLine; 2" });
    expect(v.split("\r\n")).toEqual([
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:Yılmaz;Ayşe;;;",
      "FN:Ayşe Yılmaz",
      "ORG:Acme\\, Inc.",
      "TEL;TYPE=CELL:+90 532 000 00 00",
      "EMAIL;TYPE=INTERNET:ayse@example.com",
      "ADR;TYPE=WORK:;;;İzmir;;;Türkiye",
      "NOTE:Line 1\\nLine\\; 2",
      "END:VCARD",
    ]);
    expect(vcardPayload({ organization: "Shop" })).toContain("FN:Shop");
  });

  it("adds a valid birthday and folds long lines for .vcf files without splitting characters", () => {
    expect(vcardPayload({ firstName: "A", birthday: "1990-05-17" })).toContain("\r\nBDAY:1990-05-17\r\n");
    expect(vcardPayload({ firstName: "A", birthday: "17.05.1990" })).not.toContain("BDAY");
    const note = `NOTE:${"ş".repeat(60)}`;
    const folded = foldLines(`BEGIN:VCARD\r\n${note}\r\nEND:VCARD`);
    const lines = folded.split("\r\n");
    expect(lines[0]).toBe("BEGIN:VCARD");
    expect(lines.at(-1)).toBe("END:VCARD");
    for (const l of lines) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(lines.slice(2, -1).every((l) => l.startsWith(" "))).toBe(true);
    // Unfolding (removing CRLF + space) restores the line exactly.
    expect(folded.replace(/\r\n /g, "")).toBe(`BEGIN:VCARD\r\n${note}\r\nEND:VCARD`);
    expect(foldLines("short")).toBe("short");
  });

  it("builds timed and all-day events, and refuses an end before the start", () => {
    expect(eventPayload(EVENT)!.split("\r\n")).toEqual([
      "BEGIN:VEVENT",
      "SUMMARY:Team dinner",
      "DTSTART:20261224T193000",
      "DTEND:20261224T220000",
      "LOCATION:Kadıköy\\, İstanbul",
      "DESCRIPTION:Bring\\; snacks\\nand fun",
      "END:VEVENT",
    ]);
    const allDay = eventPayload({ ...EVENT, allDay: true, start: "2026-12-31", end: "2027-01-01", location: "", description: "" })!;
    expect(allDay).toContain("DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270102");
    expect(eventPayload({ ...EVENT, end: "2026-12-24T18:00" })).toBeNull();
    expect(eventPayload({ ...EVENT, start: "" })).toBeNull();
    expect(eventPayload({ ...EVENT, end: "" })).toContain("DTEND:20261224T193000");
  });

  it("round-trips through an independent decoder", () => {
    for (const text of [smsPayload("+15551234567", "Hello 👋"), vcardPayload({ firstName: "Ada", lastName: "Lovelace", email: "ada@example.com" }), eventPayload(EVENT)!]) {
      expect(decode(makeQr(text, "M"))).toBe(text);
    }
  });
});
