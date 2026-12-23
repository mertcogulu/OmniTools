import { describe, expect, it } from "vitest";
import { base64Length, bytesToBase64, detectImageType, parseBase64Image, snippet } from "@/tools/image/base64";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
const enc = (s: string) => new TextEncoder().encode(s);

describe("image type detection", () => {
  it("recognises raster formats, ICO, AVIF and SVG by content", () => {
    expect(detectImageType(PNG)).toBe("png");
    expect(detectImageType(Uint8Array.from([0, 0, 1, 0, 1, 0, 16, 16]))).toBe("ico");
    expect(detectImageType(Uint8Array.from([0, 0, 0, 28, ...enc("ftypavif")]))).toBe("avif");
    expect(detectImageType(enc('<?xml version="1.0"?>\n<!-- logo --><svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe("svg");
    expect(detectImageType(enc("<html><svg></svg></html>"))).toBeNull();
    expect(detectImageType(enc("hello"))).toBeNull();
  });
});

describe("encoding", () => {
  it("matches btoa, including files larger than one chunk", () => {
    const big = new Uint8Array(250_000).map((_, i) => (i * 7) % 256);
    let bin = "";
    for (const b of big) bin += String.fromCharCode(b);
    expect(bytesToBase64(big)).toBe(btoa(bin));
    expect(bytesToBase64(big).length).toBe(base64Length(big.length));
    expect(bytesToBase64(new Uint8Array())).toBe("");
  });

  it("builds snippets with escaped alt text", () => {
    const b64 = bytesToBase64(PNG);
    expect(snippet("data-uri", b64, "image/png", null, "")).toBe(`data:image/png;base64,${b64}`);
    expect(snippet("html", b64, "image/png", { width: 2, height: 1 }, 'A "logo" & <b>')).toBe(
      `<img src="data:image/png;base64,${b64}" alt="A &quot;logo&quot; &amp; &lt;b>" width="2" height="1">`,
    );
    expect(snippet("css", b64, "image/png", null, "")).toBe(`background-image: url("data:image/png;base64,${b64}");`);
    expect(snippet("markdown", b64, "image/png", null, "a [b]")).toBe(`![a \\[b\\]](data:image/png;base64,${b64})`);
  });
});

describe("decoding", () => {
  const b64 = bytesToBase64(PNG);

  it("accepts raw, URL-safe, wrapped and embedded Base64", () => {
    for (const text of [b64, `  ${b64.slice(0, 8)}\n${b64.slice(8)}  `, `data:image/png;base64,${b64}`, `<img src="data:image/png;base64,${b64}">`, `url('data:image/png;base64,${b64}')`]) {
      const r = parseBase64Image(text);
      expect(r.ok && r.type).toBe("png");
      expect(r.ok && [...r.bytes]).toEqual([...PNG]);
    }
    const r = parseBase64Image(`data:image/jpeg;base64,${b64}`);
    expect(r.ok && r.declared).toBe("image/jpeg");
    expect(r.ok && r.type).toBe("png");
  });

  it("decodes URL-encoded SVG data URIs", () => {
    const r = parseBase64Image(`data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E`);
    expect(r.ok && r.type).toBe("svg");
  });

  it("reports empty, invalid and non-image input", () => {
    expect(parseBase64Image("  ")).toEqual({ ok: false, error: "empty" });
    expect(parseBase64Image("not base64!")).toEqual({ ok: false, error: "invalid" });
    expect(parseBase64Image("data:image/png;base64,")).toEqual({ ok: false, error: "invalid" });
    expect(parseBase64Image(btoa("plain text"))).toEqual({ ok: false, error: "not_image" });
  });
});
