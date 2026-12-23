import { describe, expect, it } from "vitest";
import { buildSignature, DEFAULT_SIGNATURE_STYLE, emailHref, escapeHtml, phoneHref, websiteHref } from "@/tools/web/signature";

const L = { phone: "Phone", mobile: "Mobile", email: "Email", website: "Web" };

describe("Email signature generator", () => {
  it("makes links only from safe values", () => {
    expect(emailHref(" ada@example.com ")).toBe("mailto:ada@example.com");
    expect(emailHref("ada@example")).toBeNull();
    expect(emailHref("a@b.com?bcc=x@y.com")).toBeNull();
    expect(emailHref('a"@b.com')).toBeNull();
    expect(phoneHref("+90 (212) 555-12-34")).toBe("tel:+902125551234");
    expect(phoneHref("12")).toBeNull();
    expect(phoneHref("call 555 1234")).toBeNull();
    expect(websiteHref("example.com")).toBe("https://example.com/");
    expect(websiteHref("http://example.com/a?b=1")).toBe("http://example.com/a?b=1");
    expect(websiteHref("javascript:alert(1)")).toBeNull();
    expect(websiteHref("data:text/html,x")).toBeNull();
    expect(websiteHref("localhost")).toBeNull();
    expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
  });

  it("escapes every value and never emits scripts, events or bad links", () => {
    const evil = `<img src=x onerror=alert(1)>`;
    const { html, text } = buildSignature({ name: evil, title: `"><script>x</script>`, email: "x@y.com", website: "javascript:alert(1)" }, DEFAULT_SIGNATURE_STYLE, L);
    // Tags and attributes only as written by the generator; the rest is escaped text.
    expect([...html.matchAll(/<([a-z]+)/g)].map((m) => m[1])).toEqual(["table", "tr", "td", "div", "div", "div", "span", "a", "div", "span"]);
    expect(html).not.toMatch(/href="(?!mailto:|tel:|https?:)|<script|<img/i);
    expect([...html.matchAll(/<[a-z]+([^>]*)>/g)].flatMap((t) => [...t[1]!.matchAll(/\s([a-z-]+)="/g)].map((m) => m[1])).filter((a) => !["cellpadding", "cellspacing", "border", "role", "style", "href"].includes(a))).toEqual([]);
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain('href="mailto:x@y.com"');
    expect(text.split("\n")[0]).toBe(evil);
    expect(html.match(/<a /g)).toHaveLength(1);
  });

  it("builds each layout with inline styles only, and plain text", () => {
    const fields = { name: "Ada Yılmaz", title: "Engineer", company: "Örnek A.Ş.", phone: "+90 212 555 1234", email: "ada@example.com", website: "https://example.com/", address: "İstanbul" };
    for (const layout of ["classic", "bar", "compact"] as const) {
      const { html, text } = buildSignature(fields, { ...DEFAULT_SIGNATURE_STYLE, layout, accent: "#AA0000", font: "georgia", size: 13 }, L);
      expect(html.startsWith("<table")).toBe(true);
      expect(html).not.toMatch(/\s(class|id)=/);
      expect(html.match(/<a /g)).toHaveLength(3);
      expect(html).toContain("font-family:Georgia");
      expect(html).toContain("#aa0000");
      expect(text).toContain("Engineer · Örnek A.Ş.");
      expect(text).toContain(layout === "compact" ? "+90 212 555 1234 | ada@example.com | example.com" : "Web: example.com");
      expect(html).toContain(">Ada Yılmaz<");
    }
    expect(buildSignature({ name: "  " }, DEFAULT_SIGNATURE_STYLE, L)).toEqual({ html: "", text: "" });
    expect(buildSignature({ name: "A" }, { ...DEFAULT_SIGNATURE_STYLE, accent: "red; x:y" }, L).html).toContain("#2563eb");
  });
});
