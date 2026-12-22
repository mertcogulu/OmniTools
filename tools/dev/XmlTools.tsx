"use client";

/** XML formatter, validator, XML → JSON and JSON → XML: one screen, live results. */
import { CircleAlert, CircleCheck } from "lucide-react";
import { useDeferredValue, useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { TextBox, useTextBox } from "@/tools/text/TextBox";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { JsonSyntaxError } from "./json-format";
import { formatXml, jsonToXml, parseXml, XmlSyntaxError, xmlStats, xmlToJson, type Indent, type XmlErrorInfo } from "./xml";

type Mode = "format" | "validate" | "xml2json" | "json2xml";
type Common = Messages["common"]["xml"];

const XML_EXAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Sample order -->
<order id="1042" date="2026-12-23"><customer><name>Ayşe Yılmaz</name><email>ayse@example.com</email></customer><items><item sku="TEA-01" qty="2"><title>Rize çayı &amp; bardak</title><price currency="TRY">149.90</price></item><item sku="MUG-07" qty="1"><title>Ceramic mug</title><price currency="TRY">220.00</price></item></items><note><![CDATA[Leave at the door <please>]]></note></order>`;

const JSON_EXAMPLE = `{
  "order": {
    "@id": "1042",
    "customer": { "name": "Ayşe Yılmaz", "email": "ayse@example.com" },
    "items": {
      "item": [
        { "@sku": "TEA-01", "@qty": 2, "title": "Rize çayı & bardak", "price": 149.90 },
        { "@sku": "MUG-07", "@qty": 1, "title": "Ceramic mug", "price": 220.00 }
      ]
    },
    "gift": true,
    "coupon": null
  }
}`;

export const XmlFormatterTool = make("format");
export const XmlValidatorTool = make("validate");
export const XmlToJsonTool = make("xml2json");
export const JsonToXmlTool = make("json2xml");

function make(mode: Mode) {
  return function XmlTool(props: ToolUiProps<TextInputSpec>) {
    return <XmlScreen mode={mode} {...props} />;
  };
}

function Select<T extends string | number>({ label, value, onChange, options, testId }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][]; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1" value={String(value)} onChange={(e) => onChange(options.find(([v]) => String(v) === e.target.value)![0])} data-testid={testId}>
        {options.map(([v, l]) => (
          <option key={String(v)} value={String(v)}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );
}

function NameField({ label, value, onChange, testId }: { label: string; value: string; onChange: (v: string) => void; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} className="input mt-1 w-36 font-mono text-sm" value={value} onChange={(e) => onChange(e.target.value.slice(0, 60))} spellCheck={false} data-testid={testId} />
    </div>
  );
}

/** The offending line with a caret under the column. */
function Excerpt({ text, line, column }: { text: string; line: number; column: number }) {
  const src = text.split("\n")[line - 1] ?? "";
  const from = Math.max(0, column - 60);
  const shown = (from > 0 ? "…" : "") + src.slice(from, from + 120);
  const caret = " ".repeat(column - 1 - from + (from > 0 ? 1 : 0)) + "^";
  return (
    <pre className="bg-surface-2 mt-2 overflow-x-auto rounded-lg p-2 font-mono text-xs" data-testid="xml-excerpt">
      {shown.replace(/\t/g, " ")}
      {"\n"}
      <span className="text-danger">{caret}</span>
    </pre>
  );
}

type Result = { kind: "ok"; text: string; summary: string; warnings: string[] } | { kind: "error"; message: string; line: number; column: number } | null;

function XmlScreen({ mode, slug, input, messages }: ToolUiProps<TextInputSpec> & { mode: Mode }) {
  const toolUi = (messages as Messages["tools"]["xml-formatter"]).ui;
  const { common, locale } = useI18n();
  const ui: Common = common.xml;
  const box = useTextBox(slug, input.maxChars, mode === "json2xml" ? JSON_EXAMPLE : XML_EXAMPLE);
  const text = useDeferredValue(box.text);
  const [indent, setIndent] = useState<Indent | "minify">(2);
  const [keepComments, setKeepComments] = useState(true);
  const [prefix, setPrefix] = useState("@");
  const [typed, setTyped] = useState(false);
  const [alwaysArray, setAlwaysArray] = useState(false);
  const [rootName, setRootName] = useState("root");
  const [itemName, setItemName] = useState("item");
  const [declaration, setDeclaration] = useState(true);
  const nf = new Intl.NumberFormat(locale);

  const errorMessage = (e: XmlErrorInfo) => format(ui.errors[e.reason], { name: e.name ?? "", expected: e.expected ?? "" });

  const result: Result = useMemo(() => {
    if (!text.trim()) return null;
    try {
      if (mode === "json2xml") {
        const r = jsonToXml(text, { rootName, itemName, attrPrefix: prefix, textKey: "#text", indent: indent === "minify" ? 2 : indent, declaration });
        return { kind: "ok", text: r.xml, summary: "", warnings: r.renamed.map((x) => format(ui.renamed, { from: x.from, to: x.to })) };
      }
      const doc = parseXml(text);
      const s = xmlStats(doc);
      const summary = format(ui.summary, { root: s.root, elements: nf.format(s.elements), attributes: nf.format(s.attributes), depth: s.depth });
      const warnings = doc.hasDoctype ? [ui.doctype] : [];
      if (mode === "xml2json") {
        const json = JSON.stringify(xmlToJson(doc, { attrPrefix: prefix, textKey: "#text", alwaysArray, typed }), null, indent === "minify" ? undefined : indent === "tab" ? "\t" : indent);
        return { kind: "ok", text: json + "\n", summary, warnings };
      }
      if (mode === "validate") return { kind: "ok", text: "", summary, warnings: s.namespaces.length ? [...warnings, format(ui.namespaces, { list: s.namespaces.join(", ") })] : warnings };
      return { kind: "ok", text: formatXml(doc, { indent: indent === "minify" ? 2 : indent, minify: indent === "minify", keepComments }), summary, warnings };
    } catch (e) {
      if (e instanceof XmlSyntaxError) return { kind: "error", message: errorMessage(e.info), line: e.info.line, column: e.info.column };
      if (e instanceof JsonSyntaxError) return { kind: "error", message: format(ui.jsonError, { reason: ui.jsonReasons[e.info.reason] }), line: e.info.line, column: e.info.column };
      throw e;
    }
    // errorMessage and nf only depend on ui and locale, which are covered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, mode, indent, keepComments, prefix, typed, alwaysArray, rootName, itemName, declaration, ui, locale]);

  const indentOptions: [Indent | "minify", string][] = [
    [2, ui.indent2],
    [4, ui.indent4],
    ["tab", ui.tab],
    ...(mode === "json2xml" ? [] : ([["minify", ui.minify]] as [Indent | "minify", string][])),
  ];
  const file = mode === "xml2json" ? { name: "data.json", type: "application/json;charset=utf-8" } : { name: mode === "json2xml" ? "data.xml" : "formatted.xml", type: "application/xml;charset=utf-8" };

  return (
    <div className="space-y-4">
      <TextBox box={box} label={toolUi.inputLabel} placeholder={toolUi.placeholder} rows="min-h-64" mono />
      {mode !== "validate" && (
        <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4">
          <Select label={mode === "xml2json" ? ui.jsonIndent : ui.indent} value={indent} onChange={setIndent} options={indentOptions} testId="xml-indent" />
          {mode === "format" && <Check label={ui.keepComments} checked={keepComments} onChange={setKeepComments} testId="xml-comments" />}
          {(mode === "xml2json" || mode === "json2xml") && (
            <Select
              label={ui.prefix}
              value={prefix}
              onChange={setPrefix}
              options={[
                ["@", "@"],
                ["_", "_"],
                ["-", "-"],
                ["$", "$"],
              ]}
              testId="xml-prefix"
            />
          )}
          {mode === "xml2json" && (
            <>
              <Check label={ui.typed} checked={typed} onChange={setTyped} testId="xml-typed" />
              <Check label={ui.alwaysArray} checked={alwaysArray} onChange={setAlwaysArray} testId="xml-arrays" />
            </>
          )}
          {mode === "json2xml" && (
            <>
              <NameField label={ui.rootName} value={rootName} onChange={setRootName} testId="xml-root" />
              <NameField label={ui.itemName} value={itemName} onChange={setItemName} testId="xml-item" />
              <Check label={ui.declaration} checked={declaration} onChange={setDeclaration} testId="xml-decl" />
            </>
          )}
        </div>
      )}
      {result && (
        <div className="card space-y-3 p-4" aria-live="polite">
          {result.kind === "error" ? (
            <div role="alert" data-testid="xml-error">
              <p className="text-danger flex items-start gap-2 font-semibold">
                <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span>
                  {format(ui.errorAt, { line: nf.format(result.line), column: nf.format(result.column) })} {result.message}
                </span>
              </p>
              <Excerpt text={text} line={result.line} column={result.column} />
            </div>
          ) : (
            <>
              {result.summary && (
                <p className="text-success flex items-start gap-2 font-semibold" data-testid="xml-valid">
                  <CircleCheck size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{mode === "validate" ? `${ui.valid} ${result.summary}` : result.summary}</span>
                </p>
              )}
              {result.warnings.length > 0 && (
                <ul className="text-warning list-disc space-y-1 pl-5 text-sm" data-testid="xml-warnings">
                  {result.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
              {mode !== "validate" && <Output label={ui.output[mode as Exclude<Mode, "validate">]} text={result.text} testId="xml-output" download={{ name: file.name, label: format(ui.download, { file: file.name }), type: file.type }} />}
            </>
          )}
          <p className="text-muted text-xs">{ui.notes[mode]}</p>
        </div>
      )}
    </div>
  );
}
