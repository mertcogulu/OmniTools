/**
 * An Impress-style presentation written from the OpenDocument specification for tests, laid out
 * the way LibreOffice saves one: presentation styles on the master ("Default-title",
 * "Default-outline1..2") with the outline's bullets in their graphic properties, master
 * placeholders and a master shape, frames that only name a presentation style, a rotated shape,
 * a group, a connector, a picture, a chart, a hidden page and notes.
 */
import { zipSync } from "fflate";
import { RED_PNG } from "./pptx-builder";

const X = '<?xml version="1.0" encoding="UTF-8"?>\n';
const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:loext="urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0" office:version="1.3"';

export function buildSampleOdp(o: { encrypted?: boolean; mimetype?: string } = {}): Uint8Array {
  const styles = `${X}<office:document-styles ${NS}>
<office:font-face-decls><style:font-face style:name="Liberation Sans" svg:font-family="'Liberation Sans'" style:font-family-generic="roman"/><style:font-face style:name="DejaVu Sans" svg:font-family="'DejaVu Sans'"/></office:font-face-decls>
<office:styles>
<draw:fill-image draw:name="Paper" xlink:href="Pictures/paper.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>
<style:default-style style:family="graphic"><style:graphic-properties svg:stroke-color="#3465a4" draw:fill-color="#729fcf"/><style:paragraph-properties style:text-autospace="ideograph-alpha"/><style:text-properties style:font-name="Liberation Sans" fo:font-size="18pt" fo:language="en" fo:country="US"/></style:default-style>
<style:style style:name="standard" style:family="graphic"><style:graphic-properties draw:stroke="solid" svg:stroke-width="0cm" svg:stroke-color="#3465a4" draw:fill="solid" draw:fill-color="#729fcf"/><style:text-properties style:font-name="Liberation Sans" fo:font-size="18pt" fo:color="#000000"/></style:style>
<style:style style:name="objectwithoutfill" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:fill="none"/></style:style>
<style:style style:name="Default-title" style:family="presentation"><style:graphic-properties draw:stroke="none" draw:fill="none" draw:textarea-vertical-align="middle"/><style:paragraph-properties fo:text-align="center"/><style:text-properties style:font-name="DejaVu Sans" fo:font-size="44pt" fo:color="#073642" fo:font-weight="bold"/></style:style>
<style:style style:name="Default-outline1" style:family="presentation"><style:graphic-properties draw:stroke="none" draw:fill="none"><text:list-style style:name="Default-outline1"><text:list-level-style-bullet text:level="1" text:bullet-char="●"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="listtab" fo:text-indent="-0.9cm" fo:margin-left="0.9cm"/></style:list-level-properties><style:text-properties fo:font-family="OpenSymbol" style:font-pitch="variable" fo:color="#dc322f" fo:font-size="45%"/></text:list-level-style-bullet><text:list-level-style-bullet text:level="2" text:bullet-char="–"><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment fo:text-indent="-0.8cm" fo:margin-left="2.4cm"/></style:list-level-properties><style:text-properties fo:font-family="OpenSymbol" fo:font-size="75%"/></text:list-level-style-bullet></text:list-style></style:graphic-properties><style:paragraph-properties fo:margin-top="0.5cm" fo:margin-bottom="0cm"/><style:text-properties fo:font-size="32pt" fo:color="#586e75"/></style:style>
<style:style style:name="Default-outline2" style:family="presentation" style:parent-style-name="Default-outline1"><style:paragraph-properties fo:margin-top="0.4cm"/><style:text-properties fo:font-size="28pt"/></style:style>
<style:style style:name="Default-notes" style:family="presentation"><style:text-properties fo:font-size="20pt"/></style:style>
</office:styles>
<office:automatic-styles>
<style:page-layout style:name="PM1"><style:page-layout-properties fo:margin-top="0cm" fo:margin-bottom="0cm" fo:margin-left="0cm" fo:margin-right="0cm" fo:page-width="28cm" fo:page-height="15.75cm" style:print-orientation="landscape"/></style:page-layout>
<style:style style:name="Mdp1" style:family="drawing-page"><style:drawing-page-properties draw:background-size="border" draw:fill="solid" draw:fill-color="#fdf6e3"/></style:style>
<style:style style:name="Mgr1" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:stroke="none" draw:fill="solid" draw:fill-color="#268bd2"/></style:style>
</office:automatic-styles>
<office:master-styles>
<style:master-page style:name="Default" style:page-layout-name="PM1" draw:style-name="Mdp1">
<draw:frame presentation:style-name="Default-title" draw:layer="backgroundobjects" svg:width="25.2cm" svg:height="2.629cm" svg:x="1.4cm" svg:y="0.628cm" presentation:class="title" presentation:placeholder="true"><draw:text-box/></draw:frame>
<draw:frame presentation:style-name="Default-outline1" draw:layer="backgroundobjects" svg:width="25.2cm" svg:height="9.134cm" svg:x="1.4cm" svg:y="3.685cm" presentation:class="outline" presentation:placeholder="true"><draw:text-box/></draw:frame>
<draw:rect draw:style-name="Mgr1" draw:layer="backgroundobjects" svg:width="28cm" svg:height="0.5cm" svg:x="0cm" svg:y="15.25cm"/>
</style:master-page>
<style:master-page style:name="Plain" style:page-layout-name="PM1" draw:style-name="Mdp2"/>
</office:master-styles>
</office:document-styles>`;

  const content = `${X}<office:document-content ${NS}>
<office:automatic-styles>
<style:style style:name="dp1" style:family="drawing-page"><style:drawing-page-properties presentation:background-visible="true" presentation:background-objects-visible="true"/></style:style>
<style:style style:name="dp2" style:family="drawing-page"><style:drawing-page-properties presentation:visibility="hidden" draw:fill="bitmap" draw:fill-image-name="Paper"/></style:style>
<style:style style:name="pr1" style:family="presentation" style:parent-style-name="Default-title"><style:graphic-properties fo:min-height="2.629cm"/></style:style>
<style:style style:name="pr2" style:family="presentation" style:parent-style-name="Default-outline1"><style:graphic-properties fo:min-height="9.134cm"/></style:style>
<style:style style:name="gr1" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:fill-color="#2aa198" svg:stroke-color="#002b36" svg:stroke-width="0.1cm" draw:textarea-vertical-align="middle"/></style:style>
<style:style style:name="gr2" style:family="graphic" style:parent-style-name="objectwithoutfill"><style:graphic-properties draw:stroke="dash" draw:stroke-dash="Fine_20_Dashed" svg:stroke-color="#cb4b16" svg:stroke-width="0.05cm" draw:marker-end="Arrow" draw:marker-end-width="0.3cm"/></style:style>
<style:style style:name="gr3" style:family="graphic"><style:graphic-properties draw:stroke="none" draw:fill="none" fo:clip="rect(0cm, 0cm, 0cm, 0cm)" style:mirror="horizontal"/></style:style>
<style:style style:name="gr4" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:fill="none" draw:stroke="none" fo:padding-left="0.2cm"/></style:style>
<style:style style:name="P1" style:family="paragraph"><style:paragraph-properties fo:text-align="end"/></style:style>
<style:style style:name="T1" style:family="text"><style:text-properties fo:font-style="italic" style:text-underline-style="solid" fo:color="#d33682"/></style:style>
<style:style style:name="T2" style:family="text"><style:text-properties style:text-position="super 58%"/></style:style>
<style:style style:name="T3" style:family="text"><style:text-properties fo:font-size="150%"/></style:style>
<text:list-style style:name="L1"><text:list-level-style-number text:level="1" style:num-suffix=")" style:num-format="a" text:start-value="3"><style:list-level-properties text:space-before="0.6cm" text:min-label-width="0.9cm"/></text:list-level-style-number></text:list-style>
</office:automatic-styles>
<office:body><office:presentation>
<draw:page draw:name="Intro" draw:style-name="dp1" draw:master-page-name="Default" presentation:presentation-page-layout-name="AL1T1">
<draw:frame presentation:style-name="pr1" draw:layer="layout" svg:width="25.2cm" svg:height="2.629cm" svg:x="1.4cm" svg:y="0.628cm" presentation:class="title"><draw:text-box><text:p>Harbour plan</text:p></draw:text-box></draw:frame>
<draw:frame presentation:style-name="pr2" draw:layer="layout" svg:width="25.2cm" svg:height="9.134cm" svg:x="1.4cm" svg:y="3.685cm" presentation:class="outline"><draw:text-box>
<text:list><text:list-item><text:p>Dredge the <text:span text:style-name="T1">east</text:span> basin<text:s text:c="2"/>first</text:p></text:list-item>
<text:list-item><text:list><text:list-item><text:p>Budget: 2 M€<text:span text:style-name="T2">1</text:span></text:p></text:list-item></text:list></text:list-item>
<text:list-item><text:p>See <text:a xlink:type="simple" xlink:href="https://example.org/plan">the plan</text:a><text:line-break/>and the map</text:p></text:list-item></text:list>
</draw:text-box></draw:frame>
<draw:frame presentation:style-name="pr2" draw:layer="layout" svg:width="10cm" svg:height="3cm" svg:x="1cm" svg:y="1cm" presentation:class="outline" presentation:placeholder="true"><draw:text-box/></draw:frame>
<presentation:notes><draw:page-thumbnail draw:layer="layout" svg:width="13.9cm" svg:height="7.8cm" svg:x="3.6cm" svg:y="2.2cm" draw:page-number="1" presentation:class="page"/><draw:frame presentation:style-name="Default-notes" draw:layer="layout" svg:width="16.8cm" svg:height="13.3cm" svg:x="2.1cm" svg:y="11.4cm" presentation:class="notes"><draw:text-box><text:p>Ask the port authority first</text:p></draw:text-box></draw:frame></presentation:notes>
</draw:page>
<draw:page draw:name="Shapes" draw:style-name="dp1" draw:master-page-name="Default">
<draw:custom-shape draw:style-name="gr1" draw:layer="layout" svg:width="6cm" svg:height="3cm" draw:transform="rotate (0.523598775598299) translate (5cm 8cm)"><text:p text:style-name="P1"><text:span text:style-name="T3">Berth 4</text:span></text:p><draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:type="hexagon" draw:modifiers="5400" draw:enhanced-path="M 0 0 Z N"/></draw:custom-shape>
<draw:g><draw:ellipse draw:style-name="gr1" draw:layer="layout" svg:width="2cm" svg:height="2cm" svg:x="14cm" svg:y="2cm"/><draw:rect draw:layer="layout" svg:width="3cm" svg:height="1cm" svg:x="17cm" svg:y="2cm"/></draw:g>
<draw:connector draw:style-name="gr2" draw:layer="layout" svg:x1="2cm" svg:y1="12cm" svg:x2="10cm" svg:y2="14cm"><text:p/></draw:connector>
<draw:frame draw:style-name="gr3" draw:layer="layout" svg:width="4cm" svg:height="4cm" svg:x="20cm" svg:y="8cm"><draw:image xlink:href="Pictures/red.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"><text:p/></draw:image><svg:title>Red tile</svg:title></draw:frame>
<draw:frame draw:layer="layout" svg:width="8cm" svg:height="6cm" svg:x="1cm" svg:y="1cm"><draw:object draw:notify-on-update-of-ranges="Table1.A1:Table1.B3" xlink:href="./Object 1" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/><draw:image xlink:href="./ObjectReplacements/Object 1" xlink:type="simple"/></draw:frame>
<draw:frame draw:layer="layout" svg:width="4cm" svg:height="2cm" svg:x="10cm" svg:y="1cm"><draw:object xlink:href="./Object 2" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>
<draw:frame draw:layer="layout" svg:width="3cm" svg:height="3cm" svg:x="24cm" svg:y="1cm"><draw:image xlink:href="Pictures/logo.svg" draw:mime-type="image/svg+xml"><text:p/></draw:image><draw:image xlink:href="Pictures/logo.png" draw:mime-type="image/png"><text:p/></draw:image></draw:frame>
<draw:frame draw:style-name="gr4" draw:layer="layout" svg:width="9cm" svg:height="3cm" svg:x="15cm" svg:y="12cm"><draw:text-box><text:list text:style-name="L1"><text:list-item><text:p>Lettered</text:p></text:list-item><text:list-item><text:p>Second</text:p></text:list-item></text:list></draw:text-box></draw:frame>
<draw:path draw:style-name="gr1" draw:layer="layout" svg:width="4cm" svg:height="2cm" svg:x="2cm" svg:y="15cm" svg:viewBox="0 0 4000 2000" svg:d="M0 2000L2000 0 4000 2000Q2000 1000 0 2000Z"/>
<draw:polygon draw:style-name="gr1" draw:layer="layout" svg:width="2cm" svg:height="2cm" svg:x="7cm" svg:y="15cm" svg:viewBox="0 0 2000 2000" draw:points="1000,0 2000,2000 0,2000"/>
</draw:page>
<draw:page draw:name="Backup" draw:style-name="dp2" draw:master-page-name="Plain">
<draw:frame draw:layer="layout" svg:width="10cm" svg:height="5cm" svg:x="2cm" svg:y="2cm"><table:table><table:table-column/><table:table-column/><table:table-row><table:table-cell table:number-columns-spanned="2"><text:p>Tide table</text:p></table:table-cell><table:covered-table-cell/></table:table-row><table:table-row><table:table-cell><text:p>High</text:p></table:table-cell><table:table-cell><text:p>06:12</text:p></table:table-cell></table:table-row></table:table></draw:frame>
</draw:page>
</office:presentation></office:body></office:document-content>`;

  const meta = `${X}<office:document-meta ${NS}><office:meta><dc:title>Harbour &amp; quay</dc:title></office:meta></office:document-meta>`;
  const manifest = `${X}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.presentation"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml">${o.encrypted ? '<manifest:encryption-data manifest:checksum-type="SHA1/1K" manifest:checksum="x"><manifest:algorithm manifest:algorithm-name="Blowfish CFB" manifest:initialisation-vector="x"/></manifest:encryption-data>' : ""}</manifest:file-entry></manifest:manifest>`;
  const enc = new TextEncoder();
  return zipSync({
    mimetype: [enc.encode(o.mimetype ?? "application/vnd.oasis.opendocument.presentation"), { level: 0 }],
    "META-INF/manifest.xml": enc.encode(manifest),
    "content.xml": enc.encode(content),
    "styles.xml": enc.encode(styles),
    "meta.xml": enc.encode(meta),
    "Pictures/red.png": RED_PNG,
    "Pictures/paper.png": RED_PNG,
    "Object 1/content.xml": enc.encode(`${X}<office:document-content ${NS}><office:body><office:chart><chart:chart xmlns:chart="urn:oasis:names:tc:opendocument:xmlns:chart:1.0"/></office:chart></office:body></office:document-content>`),
    "ObjectReplacements/Object 1": enc.encode("VCLMTF\u0001\u0000"),
    "Object 2/content.xml": enc.encode(`${X}<office:document-content ${NS}><office:body><office:formula/></office:body></office:document-content>`),
    "Pictures/logo.svg": enc.encode('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'),
    "Pictures/logo.png": RED_PNG,
  });
}
