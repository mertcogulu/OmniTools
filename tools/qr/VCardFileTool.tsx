"use client";

/** vCard (.vcf) contact file generator. The file is written on the device. */
import { useId, useMemo, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import type { Messages } from "@/lib/i18n/messages";
import type { NoInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { foldLines, VCARD_FIELD_ORDER, vcardPayload, type VCardFields } from "./qr";

const INPUT_TYPE: Partial<Record<keyof VCardFields, string>> = { email: "email", website: "url", mobile: "tel", workPhone: "tel", birthday: "date" };

export function VCardFileTool({ slug, messages }: ToolUiProps<NoInputSpec>) {
  const ui = (messages as Messages["tools"]["vcard-file-generator"]).ui;
  const { common } = useI18n();
  const [card, setCard] = useState<Partial<VCardFields>>({});
  const filled = VCARD_FIELD_ORDER.some((k) => card[k]?.trim());
  const text = useMemo(() => (filled ? `${foldLines(vcardPayload(card))}\r\n` : ""), [card, filled]);
  const name =
    [card.firstName, card.lastName]
      .map((s) => (s ?? "").trim())
      .filter(Boolean)
      .join(" ") ||
    (card.organization ?? "").trim() ||
    ui.fileName;
  const fileName = `${name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, "-").slice(0, 60)}.vcf`;

  function set(k: keyof VCardFields, v: string) {
    setCard((c) => ({ ...c, [k]: v }));
    recordRecent(slug);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="card grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
        {VCARD_FIELD_ORDER.map((k) => (
          <Field key={k} wide={k === "note" || k === "street"} label={common.qr.vcard[k]}>
            {(id) =>
              k === "note" ? (
                <textarea id={id} className="input min-h-16 w-full py-2" value={card[k] ?? ""} onChange={(e) => set(k, e.target.value)} />
              ) : (
                <input id={id} className="input" type={INPUT_TYPE[k] ?? "text"} value={card[k] ?? ""} onChange={(e) => set(k, e.target.value)} data-testid={`vcard-${k}`} />
              )
            }
          </Field>
        ))}
        <p className="text-muted text-xs sm:col-span-2">{ui.note}</p>
      </div>
      <div className="card p-4 sm:p-5">
        <Output label={ui.output} text={text} testId="vcard-output" download={{ name: fileName, label: ui.download, type: "text/vcard;charset=utf-8" }} />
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
