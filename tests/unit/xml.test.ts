import { describe, expect, it } from "vitest";
import { formatXml, jsonToXml, parseXml, XmlSyntaxError, xmlStats, xmlToJson, type XmlErrorInfo } from "@/tools/dev/xml";

const err = (s: string): XmlErrorInfo => {
  try {
    parseXml(s);
  } catch (e) {
    if (e instanceof XmlSyntaxError) return e.info;
    throw e;
  }
  throw new Error("expected an error");
};

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<!-- catalog -->
<catalog xmlns="urn:x" xmlns:p="urn:p"><book id="b1" lang='tr'><title>Kürk Mantolu Madonna</title><price cur="TRY">120.50</price></book><book id="b2"><title>A &amp; B</title><note><![CDATA[<raw> & stuff]]></note><p:tag/></book></catalog>`;

describe("XML parser", () => {
  it("parses a document with declaration, comments, CDATA and namespaces", () => {
    const doc = parseXml(SAMPLE);
    expect(doc.declaration).toBe('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xmlStats(doc)).toEqual({ root: "catalog", elements: 8, attributes: 6, depth: 3, namespaces: ["urn:x", "urn:p"], comments: 1 });
  });

  it("reports precise well-formedness errors", () => {
    expect(err("<a><b></a>")).toMatchObject({ reason: "mismatched_tag", line: 1, column: 7, name: "a", expected: "b" });
    expect(err("<a>\n  <b>")).toMatchObject({ reason: "unclosed_tag", line: 2, column: 3, name: "b" });
    expect(err('<a x="1" x="2"/>')).toMatchObject({ reason: "duplicate_attribute", name: "x" });
    expect(err("<a x=1/>")).toMatchObject({ reason: "bad_attribute" });
    expect(err('<a x="<"/>')).toMatchObject({ reason: "bad_attribute" });
    expect(err("<a>&nbsp;</a>")).toMatchObject({ reason: "undefined_entity", name: "nbsp", column: 4 });
    expect(err("<a>AT&T</a>")).toMatchObject({ reason: "bad_entity" });
    expect(err("<a>&#0;</a>")).toMatchObject({ reason: "bad_entity" });
    expect(err("<a/><b/>")).toMatchObject({ reason: "multiple_roots", column: 5 });
    expect(err("  ")).toMatchObject({ reason: "no_root" });
    expect(err("<a/>text")).toMatchObject({ reason: "text_outside_root" });
    expect(err("<1a/>")).toMatchObject({ reason: "bad_name" });
    expect(err(' <?xml version="1.0"?><a/>')).toMatchObject({ reason: "misplaced_declaration" });
    expect(err("<a><!-- a -- b --></a>")).toMatchObject({ reason: "bad_comment" });
    expect(err("<a>]]></a>")).toMatchObject({ reason: "bad_cdata_end" });
    expect(err("</a>")).toMatchObject({ reason: "unexpected_close" });
    expect(err("<a")).toMatchObject({ reason: "unclosed_tag" });
  });

  it("allows named entities when a DOCTYPE may define them", () => {
    expect(() => parseXml('<!DOCTYPE html [<!ENTITY nbsp "&#160;">]><html>&nbsp;</html>')).not.toThrow();
    expect(() => parseXml("﻿<a>&#x1F600;&lt;</a>")).not.toThrow();
  });
});

describe("XML formatter", () => {
  it("pretty-prints without touching text, and minifies", () => {
    const doc = parseXml(SAMPLE);
    expect(formatXml(doc, { indent: 2, minify: false, keepComments: true })).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<!-- catalog -->
<catalog xmlns="urn:x" xmlns:p="urn:p">
  <book id="b1" lang="tr">
    <title>Kürk Mantolu Madonna</title>
    <price cur="TRY">120.50</price>
  </book>
  <book id="b2">
    <title>A &amp; B</title>
    <note><![CDATA[<raw> & stuff]]></note>
    <p:tag/>
  </book>
</catalog>
`);
    const min = formatXml(parseXml("<a>\n  <b> x </b>\n  <!-- c -->\n  <c/>\n</a>"), { indent: 2, minify: true, keepComments: false });
    expect(min).toBe("<a><b> x </b><c/></a>");
  });

  it("keeps mixed content and xml:space=preserve as written", () => {
    const doc = parseXml('<p>Hello <b>big</b> world<pre xml:space="preserve">\n  a\n</pre></p>');
    expect(formatXml(doc, { indent: 4, minify: false, keepComments: true })).toBe('<p>Hello <b>big</b> world<pre xml:space="preserve">\n  a\n</pre></p>\n');
    const nested = parseXml("<r><code xml:space='preserve'>  <x/>  </code></r>");
    expect(formatXml(nested, { indent: "tab", minify: false, keepComments: true })).toBe('<r>\n\t<code xml:space="preserve">  <x/>  </code>\n</r>\n');
  });
});

describe("XML ↔ JSON", () => {
  const O = { attrPrefix: "@", textKey: "#text", alwaysArray: false, typed: false };
  it("converts XML to JSON with attributes, repeated elements and text", () => {
    expect(xmlToJson(parseXml(SAMPLE), O)).toEqual({
      catalog: {
        "@xmlns": "urn:x",
        "@xmlns:p": "urn:p",
        book: [
          { "@id": "b1", "@lang": "tr", title: "Kürk Mantolu Madonna", price: { "@cur": "TRY", "#text": "120.50" } },
          { "@id": "b2", title: "A & B", note: "<raw> & stuff", "p:tag": null },
        ],
      },
    });
    expect(xmlToJson(parseXml("<r><n>12</n><b>true</b><s>007</s></r>"), { ...O, typed: true, alwaysArray: true })).toEqual({ r: { n: [12], b: [true], s: ["007"] } });
  });

  it("converts JSON to XML, keeps numbers exact and renames invalid keys", () => {
    const r = jsonToXml('{"order":{"@id":"7","big":12345678901234567890,"items":[{"name":"Çay & simit"},{"name":"<tea>"}],"first name":"Ada","2nd":null,"note":{"@lang":"en","#text":"hi"}}}', {
      rootName: "root",
      itemName: "item",
      attrPrefix: "@",
      textKey: "#text",
      indent: 2,
      declaration: true,
    });
    expect(r.xml).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<order id="7">
  <big>12345678901234567890</big>
  <items>
    <name>Çay &amp; simit</name>
  </items>
  <items>
    <name>&lt;tea&gt;</name>
  </items>
  <first_name>Ada</first_name>
  <_2nd/>
  <note lang="en">hi</note>
</order>
`);
    expect(r.renamed).toEqual([
      { from: "first name", to: "first_name" },
      { from: "2nd", to: "_2nd" },
    ]);
    expect(() => parseXml(r.xml)).not.toThrow();
  });

  it("wraps arrays and scalars in a root element and round-trips", () => {
    const O2 = { rootName: "list", itemName: "entry", attrPrefix: "@", textKey: "#text", indent: 2 as const, declaration: false };
    expect(jsonToXml("[1, \"two\", true]", O2).xml).toBe("<list>\n  <entry>1</entry>\n  <entry>two</entry>\n  <entry>true</entry>\n</list>\n");
    expect(jsonToXml('"x"', O2).xml).toBe("<list>x</list>\n");
    const back = jsonToXml(JSON.stringify(xmlToJson(parseXml(SAMPLE), O)), O2).xml;
    expect(xmlToJson(parseXml(back), O)).toEqual(xmlToJson(parseXml(SAMPLE), O));
  });
});
