import { describe, expect, it } from "vitest";
import { DEFAULT_SVGO, fmtNum, minifyPath, optimizeSvg, parseXml, shortenColor, SvgError } from "@/tools/image/svg-optimize";
import { containRect, coverRect, faviconHtml, fitFontSize, ogTags, webManifest, wrapText } from "@/tools/image/social";

const INKSCAPE = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Created with Inkscape (http://www.inkscape.org/) -->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" width="100.000" height="50" viewBox="0, 0, 100.000, 50.0000" inkscape:version="1.3">
  <title>Logo</title>
  <metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><dc:title>Logo</dc:title></rdf:RDF></metadata>
  <sodipodi:namedview id="namedview1" pagecolor="#ffffff"/>
  <defs></defs>
  <g inkscape:label="Layer 1" inkscape:groupmode="layer">
    <g>
      <path d="M 10.123456 20.000000 L 30.5 -40.25 C 1,2 3,4 5,6 Z" fill="#FFFFFF" stroke="rgb(255, 0, 0)" stroke-width="2.00000"/>
    </g>
    <g id="keep" transform="translate(0.5000 1)"><circle cx="5" cy="5" r="0.5000"/></g>
    <text x="1" y="2">  Hello   <tspan>world</tspan> </text>
    <style>.a { fill: #FF0000; }</style>
  </g>
  <!--! Legal notice kept -->
</svg>
`;

describe("SVG optimizer", () => {
  it("parses XML and rejects broken input", () => {
    expect(parseXml("<a b='1'><c/></a>")).toHaveLength(1);
    expect(() => parseXml("<a><b></a>")).toThrow(SvgError);
    expect(() => parseXml("<a")).toThrow(SvgError);
    expect(() => optimizeSvg("<html></html>", DEFAULT_SVGO)).toThrow(/not_svg/);
  });

  it("formats numbers, paths and colours compactly", () => {
    expect(fmtNum(0.5, 3)).toBe(".5");
    expect(fmtNum(-0.25, 3)).toBe("-.25");
    expect(fmtNum(10.123456, 3)).toBe("10.123");
    expect(fmtNum(-0.0001, 3)).toBe("0");
    expect(fmtNum(1e-7, null)).toBe("1e-7");
    expect(fmtNum(0.000012, null)).toBe(".000012");
    expect(minifyPath("M 10.5 20 L 30 -40 l .5 .5 z", 3)).toBe("M10.5 20L30-40l.5.5z");
    expect(minifyPath("M0 0 A 10 10 0 1 0 20 20", 2)).toBe("M0 0A10 10 0 1 0 20 20");
    expect(minifyPath("M 0 0 L 1", 3)).toBe("M 0 0 L 1"); // incomplete: unchanged
    expect(minifyPath("M 0 0 foo", 3)).toBe("M 0 0 foo");
    expect(shortenColor("#FFFFFF")).toBe("#fff");
    expect(shortenColor("#12345A")).toBe("#12345a");
    expect(shortenColor("rgb(255, 0, 0)")).toBe("#f00");
    expect(shortenColor("red")).toBe("red");
  });

  it("removes editor data, metadata and comments but keeps drawing, text and styles", () => {
    const r = optimizeSvg(INKSCAPE, DEFAULT_SVGO);
    const out = r.output;
    expect(out.startsWith("<svg ")).toBe(true);
    expect(out).not.toMatch(/inkscape|sodipodi|metadata|<\?xml|DOCTYPE|Created with|xmlns:dc|xmlns:xlink|<defs/);
    expect(out).toContain('width="100" height="50" viewBox="0 0 100 50"');
    expect(out).toContain('<path d="M10.123 20L30.5-40.25C1 2 3 4 5 6Z" fill="#fff" stroke="#f00" stroke-width="2"/>');
    expect(out).toContain('<g id="keep" transform="translate(.5 1)"><circle cx="5" cy="5" r=".5"/></g>');
    expect(out).toContain("<title>Logo</title>");
    expect(out).toContain('<text x="1" y="2">  Hello   <tspan>world</tspan> </text>');
    expect(out).toContain("<style>.a { fill: #FF0000; }</style>");
    expect(out).toContain("<!--! Legal notice kept -->");
    expect(out).not.toMatch(/<g>/);
    expect(r.removed.comments).toBe(1);
    expect(r.removed.metadata).toBe(1);
    expect(r.removed.groups).toBeGreaterThanOrEqual(3);
    expect(r.after).toBeLessThan(r.before / 2);
    expect(r.hasScript).toBe(false);
    // The output parses again and is stable.
    expect(optimizeSvg(out, DEFAULT_SVGO).output).toBe(out);
  });

  it("respects options and keeps DOCTYPEs with entities", () => {
    const keep = optimizeSvg(INKSCAPE, { ...DEFAULT_SVGO, removeComments: false, precision: null, keepTitleDesc: false, pretty: true });
    expect(keep.output).toContain("Created with Inkscape");
    expect(keep.output).toContain("10.123456");
    expect(keep.output).not.toContain("<title>");
    expect(keep.output).toContain('\n  <g id="keep"');
    const ent = optimizeSvg('<!DOCTYPE svg [<!ENTITY a "#f00">]><svg xmlns="http://www.w3.org/2000/svg"><rect fill="&a;" width="1" height="1"/><script>alert(1)</script></svg>', DEFAULT_SVGO);
    expect(ent.output).toContain("<!ENTITY a");
    expect(ent.hasScript).toBe(true);
  });
});

describe("social layout helpers", () => {
  it("covers and contains", () => {
    expect(coverRect(2000, 1000, 1000, 1000)).toEqual({ x: 500, y: 0, w: 1000, h: 1000 });
    expect(coverRect(2000, 1000, 1000, 1000, 0, 0.5)).toEqual({ x: 0, y: 0, w: 1000, h: 1000 });
    expect(coverRect(2000, 1000, 1000, 1000, 0.5, 0.5, 2)).toEqual({ x: 750, y: 250, w: 500, h: 500 });
    expect(containRect(2000, 1000, 1000, 1000)).toEqual({ x: 0, y: 250, w: 1000, h: 500 });
    expect(containRect(100, 100, 200, 100, 0.1)).toEqual({ x: 60, y: 10, w: 80, h: 80 });
  });

  it("wraps and fits text", () => {
    const m = (s: string) => s.length * 10;
    expect(wrapText("the quick brown fox", 100, m).lines).toEqual(["the quick", "brown fox"]);
    expect(wrapText("abcdefghijklmnop", 50, m).lines).toEqual(["abcde", "fghij", "klmno", "p"]);
    const cut = wrapText("one two three four five six", 90, m, 2);
    expect(cut.cut).toBe(true);
    expect(cut.lines).toEqual(["one two", "three…"]);
    expect(wrapText("a\n\nb", 100, m).lines).toEqual(["a", "", "b"]);
    const fit = fitFontSize("hello world again", 300, 2, (s, size) => s.length * size * 0.6, 60, 20);
    expect(fit.size).toBe(44);
    expect(fit.lines).toEqual(["hello world", "again"]);
  });

  it("builds favicon and Open Graph snippets", () => {
    const man = JSON.parse(webManifest("My App", "", "#123456", "#ffffff"));
    expect(man.short_name).toBe("My App");
    expect(man.icons).toHaveLength(2);
    expect(faviconHtml("#123456")).toContain('<meta name="theme-color" content="#123456">');
    const tags = ogTags('https://x.test/a.png?a=1&b="2"', 1200, 630, "A <b> card");
    expect(tags).toContain('content="https://x.test/a.png?a=1&amp;b=&quot;2&quot;"');
    expect(tags).toContain('og:image:alt" content="A &lt;b> card"');
    expect(ogTags("", 1200, 630, "")).not.toContain("og:image:alt");
  });
});

describe("withPixelSize", () => {
  it("sizes SVGs from viewBox or pixel dimensions", async () => {
    const { withPixelSize } = await import("@/tools/image/svg-optimize");
    const a = withPixelSize('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10" width="2cm"><rect width="20" height="10"/></svg>', 512)!;
    expect([a.width, a.height]).toEqual([512, 256]);
    expect(a.svg).toContain('width="512" height="256"');
    expect(a.svg).not.toContain("2cm");
    const b = withPixelSize('<svg xmlns="http://www.w3.org/2000/svg" width="30px" height="60"/>', 120)!;
    expect([b.width, b.height]).toEqual([60, 120]);
    expect(b.svg).toContain('viewBox="0 0 30 60"');
    expect(withPixelSize('<svg xmlns="http://www.w3.org/2000/svg" width="50%"/>', 100)).toBeNull();
  });
});
