"use client";

/** YAML formatter, YAML validator, JSON to YAML and YAML to JSON: own YAML 1.2 parser, live results. */
import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import { useDeferredValue, useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { TextInputSpec } from "@/lib/registry/types";
import { TextBox, useTextBox } from "@/tools/text/TextBox";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { formatJson, JsonSyntaxError, parseJson, type Indent, type JsonErrorInfo } from "./json-format";
import { formatYaml, jsonToYaml, validateYaml, YamlError, yamlToJson, type YamlStats, type YamlWarning, type YamlWriteOptions } from "./yaml";

type Ui = Record<string, string>;

const YAML_EXAMPLE = `# Service settings
service:
    name: tulyra-demo
    port: 8080
    debug: false
    country: NO          # Norway: YAML 1.1 readers see false
    tags: [web,  api]
defaults: &defaults
    retries: 3
    timeout: 30s
production:
    <<: *defaults
    timeout: 60s
motd: |
    Welcome!
    Have a nice day.
`;

const JSON_EXAMPLE = `{
  "name": "tulyra-demo",
  "version": "1.0",
  "private": true,
  "country": "NO",
  "ports": [80, 443],
  "env": { "DEBUG": "false", "TIMEOUT": 30 },
  "description": "Line one\\nLine two\\n"
}`;

type Mode = "format" | "validate" | "toYaml" | "toJson";

export const YamlFormatterTool = make("format");
export const YamlValidatorTool = make("validate");
export const JsonToYamlTool = make("toYaml");
export const YamlToJsonTool = make("toJson");

function make(mode: Mode) {
  return function YamlTool(props: ToolUiProps<TextInputSpec>) {
    return <YamlScreen mode={mode} {...props} />;
  };
}

type Result =
  | { ok: true; out: string; warnings: YamlWarning[]; stats?: YamlStats; documents?: number }
  | { ok: false; yaml?: YamlError; json?: JsonErrorInfo }
  | null;

function YamlScreen({ mode, slug, input, messages }: ToolUiProps<TextInputSpec> & { mode: Mode }) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const box = useTextBox(slug, input.maxChars, mode === "toYaml" ? JSON_EXAMPLE : YAML_EXAMPLE);
  const text = useDeferredValue(box.text);
  const [write, setWrite] = useState<YamlWriteOptions>({ indent: 2, indentSequences: true });
  const [jsonIndent, setJsonIndent] = useState<Indent>(2);
  const [sortKeys, setSortKeys] = useState(false);
  const indentId = useId();
  const nf = new Intl.NumberFormat(locale);

  const result = useMemo<Result>(() => {
    if (!text.trim()) return null;
    try {
      if (mode === "toYaml") {
        const { root } = parseJson(text);
        const r = jsonToYaml(root, write);
        return { ok: true, out: r.text, warnings: r.warnings };
      }
      if (mode === "toJson") {
        const r = yamlToJson(text);
        return { ok: true, out: `${formatJson(r.root, { indent: jsonIndent, sortKeys })}\n`, warnings: r.warnings, documents: r.documents.length };
      }
      if (mode === "validate") {
        const v = validateYaml(text);
        return { ok: true, out: "", warnings: v.warnings, stats: v.stats };
      }
      const v = validateYaml(text);
      return { ok: true, out: formatYaml(text, write), warnings: v.warnings, stats: v.stats };
    } catch (e) {
      if (e instanceof YamlError) return { ok: false, yaml: e };
      if (e instanceof JsonSyntaxError) return { ok: false, json: e.info };
      throw e;
    }
  }, [text, mode, write, jsonIndent, sortKeys]);

  const errorLine = result && !result.ok ? (result.yaml?.line ?? result.json?.line ?? 1) : 0;
  const errorCol = result && !result.ok ? (result.yaml?.column ?? result.json?.column ?? 1) : 0;
  const sourceLine = errorLine ? (text.split(/\r?\n/)[errorLine - 1] ?? "") : "";

  return (
    <div className="space-y-4">
      <TextBox box={box} label={ui.inputLabel!} placeholder={ui.placeholder!} rows="min-h-64" mono />
      {mode !== "validate" && (
        <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4">
          {mode === "toJson" ? (
            <>
              <div>
                <label htmlFor={indentId} className="block text-sm font-semibold">
                  {ui.indent}
                </label>
                <select id={indentId} className="input mt-1" value={String(jsonIndent)} onChange={(e) => setJsonIndent(e.target.value === "tab" ? "tab" : (Number(e.target.value) as 2 | 4))} data-testid="yaml-indent">
                  <option value="2">{ui.indent2}</option>
                  <option value="4">{ui.indent4}</option>
                  <option value="tab">{ui.tab}</option>
                </select>
              </div>
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={sortKeys} onChange={(e) => setSortKeys(e.target.checked)} data-testid="yaml-sort" />
                {ui.sortKeys}
              </label>
            </>
          ) : (
            <>
              <div>
                <label htmlFor={indentId} className="block text-sm font-semibold">
                  {ui.indent}
                </label>
                <select id={indentId} className="input mt-1" value={String(write.indent)} onChange={(e) => setWrite({ ...write, indent: Number(e.target.value) as 2 | 4 })} data-testid="yaml-indent">
                  <option value="2">{ui.indent2}</option>
                  <option value="4">{ui.indent4}</option>
                </select>
              </div>
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={write.indentSequences} onChange={(e) => setWrite({ ...write, indentSequences: e.target.checked })} data-testid="yaml-indent-seq" />
                {ui.indentSequences}
              </label>
            </>
          )}
        </div>
      )}
      {result && (
        <div className="card space-y-3 p-4" aria-live="polite">
          {!result.ok ? (
            <div role="alert" className="space-y-2" data-testid="yaml-error">
              <p className="text-danger flex items-start gap-2 font-semibold">
                <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span data-testid="yaml-error-text">
                  {format(ui.errorAt!, { line: nf.format(errorLine), column: nf.format(errorCol) })}{" "}
                  {result.yaml
                    ? format(ui[`error_${result.yaml.reason}`]!, { detail: result.yaml.detail })
                    : format(ui[`json_${result.json!.reason}`]!, { found: result.json!.found ?? "" })}
                </span>
              </p>
              {sourceLine.trim() && (
                <pre className="bg-surface-2 overflow-x-auto rounded-md p-2 font-mono text-xs" aria-hidden="true">
                  {sourceLine}
                  {"\n"}
                  {" ".repeat(Math.max(0, errorCol - 1))}^
                </pre>
              )}
            </div>
          ) : (
            <>
              {mode === "validate" && result.stats && (
                <>
                  <p className="text-success flex items-center gap-2 font-semibold" data-testid="yaml-valid">
                    <CircleCheck size={18} aria-hidden="true" />
                    {ui.valid}
                  </p>
                  <p className="text-sm" data-testid="yaml-stats">
                    {format(ui.stats!, {
                      documents: nf.format(result.stats.documents),
                      mappings: nf.format(result.stats.mappings),
                      sequences: nf.format(result.stats.sequences),
                      scalars: nf.format(result.stats.scalars),
                      depth: nf.format(result.stats.depth),
                    })}
                    {(result.stats.anchors > 0 || result.stats.aliases > 0) && ` · ${format(ui.anchors!, { anchors: nf.format(result.stats.anchors), aliases: nf.format(result.stats.aliases) })}`}
                    {result.stats.comments > 0 && ` · ${format(ui.comments!, { count: nf.format(result.stats.comments) })}`}
                  </p>
                </>
              )}
              {mode === "toJson" && (result.documents ?? 0) > 1 && (
                <p className="text-sm" data-testid="yaml-docs">
                  {format(ui.multiDocs!, { count: nf.format(result.documents!) })}
                </p>
              )}
              {result.warnings.length > 0 && (
                <ul className="space-y-1 text-sm" data-testid="yaml-warnings">
                  {result.warnings.slice(0, 50).map((w, i) => (
                    <li key={i} className="text-warning flex items-start gap-1.5">
                      <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                      {format(ui[`warn_${w.kind}`]!, { line: nf.format(w.line), text: w.text })}
                    </li>
                  ))}
                </ul>
              )}
              {mode !== "validate" && (
                <Output
                  label={ui.output!}
                  text={result.out}
                  testId="yaml-output"
                  download={{
                    name: mode === "toJson" ? "data.json" : mode === "toYaml" ? "data.yaml" : "formatted.yaml",
                    label: common.actions.download,
                    type: mode === "toJson" ? "application/json;charset=utf-8" : "application/yaml;charset=utf-8",
                  }}
                />
              )}
              <p className="text-muted text-xs">{ui.note}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
