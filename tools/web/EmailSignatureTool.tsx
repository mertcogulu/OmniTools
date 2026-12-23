"use client";

/** Email signature generator: a form, a live preview, and the signature to paste into an email program. */
import { Check, ClipboardCopy } from "lucide-react";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { Messages } from "@/lib/i18n/messages";
import type { NoInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "./SeoTools";
import { buildSignature, DEFAULT_SIGNATURE_STYLE, emailHref, isHexColor, MAX_FIELD, phoneHref, SIGNATURE_FIELDS, SIGNATURE_FONTS, websiteHref, type SignatureFields, type SignatureFont, type SignatureLayout, type SignatureStyle } from "./signature";

const INPUT_TYPE: Partial<Record<keyof SignatureFields, string>> = { email: "email", website: "url", phone: "tel", mobile: "tel" };
const AUTOCOMPLETE: Partial<Record<keyof SignatureFields, string>> = { name: "name", title: "organization-title", company: "organization", phone: "tel", mobile: "tel", email: "email", website: "url", address: "street-address" };

export function EmailSignatureTool({ slug, messages }: ToolUiProps<NoInputSpec>) {
  const ui = (messages as Messages["tools"]["email-signature-generator"]).ui;
  const [fields, setFields] = useState<Partial<SignatureFields>>({});
  const [style, setStyle] = useState<SignatureStyle>(DEFAULT_SIGNATURE_STYLE);
  const [copied, setCopied] = useState<string | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const ids = { layout: useId(), font: useId(), size: useId(), accent: useId() };

  const labels = { phone: ui.labels.phone, mobile: ui.labels.mobile, email: ui.labels.email, website: ui.labels.website };
  const { html, text } = useMemo(() => buildSignature(fields, style, labels), [fields, style, labels.phone, labels.mobile, labels.email, labels.website]); // eslint-disable-line react-hooks/exhaustive-deps
  const page = html ? `<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"><title>${ui.fileTitle}</title></head>\n<body>\n${html}\n</body>\n</html>\n` : "";

  const warnings = [
    fields.email?.trim() && !emailHref(fields.email) ? ui.warnEmail : null,
    fields.website?.trim() && !websiteHref(fields.website) ? ui.warnWebsite : null,
    (fields.phone?.trim() && !phoneHref(fields.phone)) || (fields.mobile?.trim() && !phoneHref(fields.mobile)) ? ui.warnPhone : null,
  ].filter((w): w is string => !!w);

  function set(k: keyof SignatureFields, v: string) {
    setFields((f) => ({ ...f, [k]: v.slice(0, MAX_FIELD) }));
    recordRecent(slug);
  }

  /** Copies the formatted signature, so it pastes into an email program's signature box as it looks here. */
  async function copyRich() {
    try {
      if (typeof ClipboardItem === "undefined") throw new Error("no ClipboardItem");
      await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
    } catch {
      // Older browsers: select the preview and copy the selection.
      const el = previewRef.current;
      const sel = window.getSelection();
      if (!el || !sel) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand("copy");
      sel.removeAllRanges();
    }
    setCopied(html);
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          {SIGNATURE_FIELDS.map((k) => (
            <Field key={k} wide={k === "address"} label={ui.fields[k]}>
              {(id) => <input id={id} className="input" type={INPUT_TYPE[k] ?? "text"} autoComplete={AUTOCOMPLETE[k]} maxLength={MAX_FIELD} value={fields[k] ?? ""} onChange={(e) => set(k, e.target.value)} data-testid={`sig-${k}`} />}
            </Field>
          ))}
        </div>
        <div className="border-border grid gap-3 border-t pt-4 sm:grid-cols-2">
          <div>
            <label htmlFor={ids.layout} className="text-sm font-medium">
              {ui.layout}
            </label>
            <select id={ids.layout} className="input mt-1" value={style.layout} onChange={(e) => setStyle({ ...style, layout: e.target.value as SignatureLayout })} data-testid="sig-layout">
              {(["bar", "classic", "compact"] as const).map((l) => (
                <option key={l} value={l}>
                  {ui.layouts[l]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.font} className="text-sm font-medium">
              {ui.font}
            </label>
            <select id={ids.font} className="input mt-1" value={style.font} onChange={(e) => setStyle({ ...style, font: e.target.value as SignatureFont })} data-testid="sig-font">
              {(Object.keys(SIGNATURE_FONTS) as SignatureFont[]).map((f) => (
                <option key={f} value={f}>
                  {SIGNATURE_FONTS[f].split(",")[0]!.replace(/'/g, "")}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.size} className="text-sm font-medium">
              {ui.size}
            </label>
            <select id={ids.size} className="input mt-1" value={style.size} onChange={(e) => setStyle({ ...style, size: Number(e.target.value) as SignatureStyle["size"] })}>
              {[13, 14, 15].map((s) => (
                <option key={s} value={s}>
                  {s} px
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.accent} className="text-sm font-medium">
              {ui.accent}
            </label>
            <input id={ids.accent} type="color" className="border-border mt-1 block h-11 w-full cursor-pointer rounded-xl border bg-transparent p-1" value={isHexColor(style.accent) ? style.accent : DEFAULT_SIGNATURE_STYLE.accent} onChange={(e) => setStyle({ ...style, accent: e.target.value })} data-testid="sig-accent" />
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <div className="card p-4 sm:p-5">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">{ui.preview}</h2>
            <button type="button" className="btn btn-primary ml-auto min-h-9 px-3 text-sm" onClick={() => void copyRich()} disabled={!html} data-testid="sig-copy">
              {copied === html && html ? <Check size={16} aria-hidden="true" /> : <ClipboardCopy size={16} aria-hidden="true" />}
              {copied === html && html ? ui.copied : ui.copy}
            </button>
          </div>
          {/* Always on white, as in most email programs. The markup is built and escaped by buildSignature. */}
          <div className="min-h-28 overflow-x-auto rounded-xl border border-slate-200 bg-white p-4 text-slate-900" data-testid="sig-preview">
            {html ? <div ref={previewRef} dangerouslySetInnerHTML={{ __html: html }} /> : <p className="text-sm text-slate-600">{ui.empty}</p>}
          </div>
          {warnings.length > 0 && (
            <ul className="text-warning mt-2 space-y-1 text-sm" data-testid="sig-warnings">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <p className="text-muted mt-2 text-xs">{ui.pasteNote}</p>
        </div>
        <div className="card p-4 sm:p-5">
          <Output label={ui.htmlLabel} text={page} testId="sig-html" download={{ name: "email-signature.html", label: ui.download, type: "text/html;charset=utf-8" }} />
        </div>
      </div>
    </div>
  );
}

function Field({ label, wide, children }: { label: string; wide?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={wide ? "min-w-0 sm:col-span-2" : "min-w-0"}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="mt-1">{children(id)}</div>
    </div>
  );
}
