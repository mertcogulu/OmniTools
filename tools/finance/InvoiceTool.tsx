"use client";

/** Invoice template builder: line items, discount and tax per rate, printed or saved as PDF. Nothing leaves the tab. */
import { ArrowDown, ArrowUp, Download, FileUp, ImagePlus, Plus, Trash2, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { defaultPaper, PrintBar, PrintSheet, SHEET_INK, SHEET_SHADE, type Paper } from "@/components/tool-ui/PrintSheet";
import { format } from "@/lib/i18n/format";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { computeInvoice, emptyInvoice, formatMoney, formatRate, parseInvoiceJson, type Invoice, type InvoiceItem, type Totals } from "./invoice";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const MAX_ITEMS = 200;
const MAX_LOGO = 2 * 1024 * 1024;
const CURRENCIES = ["EUR", "USD", "GBP", "TRY", "RUB", "CHF", "JPY", "CAD", "AUD", "SEK", "NOK", "DKK", "PLN", "CZK", "AED", "INR", "CNY"];

function Field({ label, value, onChange, testId, rows, type = "text", max = 200, className = "" }: { label: string; value: string; onChange: (v: string) => void; testId?: string; rows?: number; type?: string; max?: number; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      {rows ? (
        <textarea id={id} rows={rows} className="input mt-1 w-full resize-y" value={value} onChange={(e) => onChange(e.target.value.slice(0, max))} data-testid={testId} />
      ) : (
        <input id={id} type={type} className="input mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value.slice(0, max))} data-testid={testId} />
      )}
    </div>
  );
}

function save(content: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const linesOf = (t: string) =>
  t
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

function PrintedInvoice({ inv, totals, ui, locale, logo }: { inv: Invoice; totals: Totals; ui: Ui; locale: string; logo: string | null }) {
  const money = (v: bigint) => formatMoney(v, totals.digits, inv.currency, locale);
  const date = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!))) : "";
  };
  const taxLabel = inv.taxLabel.trim() || ui.defaultTaxLabel!;
  const rows = inv.items.map((it, i) => ({ it, line: totals.lines[i]! })).filter((r) => r.line.net !== null);
  const cell = { padding: "1.8mm 2mm", borderBottom: "0.2mm solid #d0d7de" } as const;
  return (
    <div>
      <header className="flex items-start justify-between gap-[8mm]" style={{ marginBottom: "8mm" }}>
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element -- a local data URL chosen by the user */}
          {logo && <img src={logo} alt="" style={{ maxHeight: "22mm", maxWidth: "60mm", objectFit: "contain", marginBottom: "3mm" }} />}
          <div style={{ whiteSpace: "pre-line" }}>{inv.seller}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: "24pt", fontWeight: 700, letterSpacing: "0.04em" }}>{ui.invoiceWord}</div>
          {inv.number && (
            <div>
              {ui.numberShort} {inv.number}
            </div>
          )}
          {inv.issueDate && (
            <div>
              {ui.issued}: {date(inv.issueDate)}
            </div>
          )}
          {inv.dueDate && (
            <div style={{ fontWeight: 700 }}>
              {ui.due}: {date(inv.dueDate)}
            </div>
          )}
        </div>
      </header>
      {inv.client.trim() && (
        <div style={{ marginBottom: "7mm" }}>
          <div style={{ fontSize: "8.5pt", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "#57606a" }}>{ui.billTo}</div>
          <div style={{ whiteSpace: "pre-line" }}>{inv.client}</div>
        </div>
      )}
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ background: SHEET_SHADE, textAlign: "left" }}>
            <th style={cell}>{ui.colDescription}</th>
            <th style={{ ...cell, textAlign: "right" }}>{ui.colQty}</th>
            <th style={{ ...cell, textAlign: "right" }}>{ui.colPrice}</th>
            <th style={{ ...cell, textAlign: "right" }}>{taxLabel}</th>
            <th style={{ ...cell, textAlign: "right" }}>{ui.colAmount}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ it, line }, i) => (
            <tr key={i} className="keep">
              <td style={{ ...cell, whiteSpace: "pre-line" }}>{it.description}</td>
              <td style={{ ...cell, textAlign: "right" }}>{it.quantity || "1"}</td>
              <td style={{ ...cell, textAlign: "right", whiteSpace: "nowrap" }}>{it.unitPrice}</td>
              <td style={{ ...cell, textAlign: "right" }}>{it.taxRate.trim() ? `${it.taxRate}%` : "—"}</td>
              <td style={{ ...cell, textAlign: "right", whiteSpace: "nowrap" }}>{money(line.net!)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="keep" style={{ marginLeft: "auto", width: "75mm", marginTop: "4mm" }}>
        {totals.discount !== BigInt(0) && (
          <>
            <Row label={ui.subtotal!} value={money(totals.gross)} />
            <Row label={format(ui.discountRow!, { pct: inv.discount })} value={`−${money(totals.discount)}`} />
          </>
        )}
        <Row label={ui.net!} value={money(totals.net)} />
        {totals.taxes.map((t) => (
          <Row key={String(t.rate)} label={`${taxLabel} ${formatRate(t.rate, locale)}%`} value={money(t.tax)} />
        ))}
        <div className="flex justify-between" style={{ borderTop: `0.5mm solid ${SHEET_INK}`, marginTop: "1.5mm", paddingTop: "1.5mm", fontSize: "12pt", fontWeight: 700 }}>
          <span>{ui.total}</span>
          <span data-testid="printed-total">{money(totals.total)}</span>
        </div>
      </div>
      {inv.payment.trim() && (
        <div className="keep" style={{ marginTop: "8mm" }}>
          <div style={{ fontWeight: 700 }}>{ui.paymentTitle}</div>
          <div style={{ whiteSpace: "pre-line" }}>{inv.payment}</div>
        </div>
      )}
      {inv.notes.trim() && (
        <div className="keep" style={{ marginTop: "5mm", whiteSpace: "pre-line", color: "#57606a" }}>
          {inv.notes}
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-[4mm]" style={{ padding: "0.8mm 0" }}>
      <span>{label}</span>
      <span style={{ whiteSpace: "nowrap" }}>{value}</span>
    </div>
  );
}

export function InvoiceBuilderTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [inv, setInv] = useState<Invoice>(() => ({ ...emptyInvoice(), currency: ui.defaultCurrency || "EUR", taxLabel: ui.defaultTaxLabel ?? "", seller: ui.sampleSeller!, client: ui.sampleClient!, number: "2026-001", items: [{ description: ui.sampleItem1!, quantity: "10", unitPrice: "45", taxRate: ui.sampleTax! }, { description: ui.sampleItem2!, quantity: "1", unitPrice: "300", taxRate: ui.sampleTax! }] }));
  const [paper, setPaper] = useState<Paper>(() => defaultPaper(locale));
  const [logo, setLogo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const logoRef = useRef<HTMLInputElement>(null);
  const openRef = useRef<HTMLInputElement>(null);
  const touch = () => recordRecent(slug);
  const set = (patch: Partial<Invoice>) => (touch(), setInv((x) => ({ ...x, ...patch })));
  const setItem = (i: number, patch: Partial<InvoiceItem>) => set({ items: inv.items.map((it, k) => (k === i ? { ...it, ...patch } : it)) });
  const totals = computeInvoice(inv.items, inv.discount, inv.currency, locale);
  const money = (v: bigint) => formatMoney(v, totals.digits, inv.currency, locale);
  const fileBase = sanitizeFileName(`${ui.fileWord}-${inv.number.trim() || "draft"}`, "", "invoice");

  function pickLogo(f: File | undefined) {
    if (!f) return;
    setError(null);
    if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size > MAX_LOGO) return setError(ui.logoError!);
    const reader = new FileReader();
    reader.onload = () => (touch(), setLogo(typeof reader.result === "string" ? reader.result : null));
    reader.readAsDataURL(f);
  }
  async function openDraft(f: File | undefined) {
    if (!f) return;
    setError(null);
    const parsed = f.size < 1_000_000 ? parseInvoiceJson(await f.text()) : null;
    if (!parsed) return setError(ui.openError!);
    touch();
    setInv(parsed);
  }
  const moveItem = (i: number, by: number) => {
    const items = [...inv.items];
    const [x] = items.splice(i, 1);
    items.splice(i + by, 0, x!);
    set({ items });
  };

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap gap-2 p-3 sm:p-4">
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => (touch(), setInv({ ...emptyInvoice(), currency: inv.currency, taxLabel: inv.taxLabel }), setLogo(null))} data-testid="iv-clear">
          <X size={16} aria-hidden="true" /> {ui.clear}
        </button>
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => save(JSON.stringify(inv, null, 2) + "\n", `${fileBase}.json`, "application/json")} data-testid="download-link">
          <Download size={16} aria-hidden="true" /> {ui.saveDraft}
        </button>
        <input ref={openRef} type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void openDraft(e.target.files?.[0])} data-testid="iv-open" />
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => openRef.current?.click()}>
          <FileUp size={16} aria-hidden="true" /> {ui.openDraft}
        </button>
        <input ref={logoRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => pickLogo(e.target.files?.[0])} data-testid="iv-logo" />
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => logoRef.current?.click()}>
          <ImagePlus size={16} aria-hidden="true" /> {logo ? ui.changeLogo : ui.addLogo}
        </button>
        {logo && (
          <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => setLogo(null)}>
            {ui.removeLogo}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-danger text-sm" data-testid="iv-error">
          {error}
        </p>
      )}
      <div className="card grid gap-4 p-3 sm:grid-cols-2 sm:p-4">
        <Field label={ui.number!} value={inv.number} onChange={(v) => set({ number: v })} testId="iv-number" max={60} />
        <div>
          <CurrencySelect label={ui.currency!} value={inv.currency} onChange={(v) => set({ currency: v })} />
        </div>
        <Field label={ui.issueDate!} type="date" value={inv.issueDate} onChange={(v) => set({ issueDate: v })} testId="iv-issue" max={10} />
        <Field label={ui.dueDate!} type="date" value={inv.dueDate} onChange={(v) => set({ dueDate: v })} testId="iv-due" max={10} />
        <Field label={ui.seller!} value={inv.seller} onChange={(v) => set({ seller: v })} testId="iv-seller" rows={4} max={1000} />
        <Field label={ui.client!} value={inv.client} onChange={(v) => set({ client: v })} testId="iv-client" rows={4} max={1000} />
      </div>
      <div className="card space-y-3 p-3 sm:p-4">
        <h2 className="text-sm font-semibold">{ui.items}</h2>
        {inv.items.map((it, i) => {
          const line = totals.lines[i]!;
          return (
            <div key={i} className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--color-border)] p-2 sm:grid-cols-[1fr_5rem_7rem_5rem_7rem_auto] sm:items-end">
              <Field className="col-span-2 sm:col-span-1" label={format(ui.itemDescription!, { n: i + 1 })} value={it.description} onChange={(v) => setItem(i, { description: v })} testId={`iv-desc-${i}`} max={500} />
              <Field label={ui.colQty!} value={it.quantity} onChange={(v) => setItem(i, { quantity: v })} testId={`iv-qty-${i}`} max={20} />
              <Field label={ui.colPrice!} value={it.unitPrice} onChange={(v) => setItem(i, { unitPrice: v })} testId={`iv-price-${i}`} max={20} />
              <Field label={ui.taxPercent!} value={it.taxRate} onChange={(v) => setItem(i, { taxRate: v })} testId={`iv-tax-${i}`} max={10} />
              <div className="text-sm" aria-live="polite">
                <span className="text-muted block text-xs">{ui.colAmount}</span>
                {line.error ? (
                  <span className="text-danger" data-testid={`iv-amount-${i}`}>
                    {ui[`err_${line.error}`]}
                  </span>
                ) : (
                  <span className="font-mono" data-testid={`iv-amount-${i}`}>
                    {line.net !== null ? money(line.net) : "—"}
                  </span>
                )}
              </div>
              <div className="col-span-2 flex gap-1 sm:col-span-1">
                <button type="button" className="btn btn-ghost min-h-10 px-2" disabled={i === 0} onClick={() => moveItem(i, -1)} aria-label={format(ui.moveUp!, { n: i + 1 })}>
                  <ArrowUp size={16} aria-hidden="true" />
                </button>
                <button type="button" className="btn btn-ghost min-h-10 px-2" disabled={i === inv.items.length - 1} onClick={() => moveItem(i, 1)} aria-label={format(ui.moveDown!, { n: i + 1 })}>
                  <ArrowDown size={16} aria-hidden="true" />
                </button>
                <button type="button" className="btn btn-ghost min-h-10 px-2" disabled={inv.items.length <= 1} onClick={() => set({ items: inv.items.filter((_, k) => k !== i) })} aria-label={format(ui.remove!, { n: i + 1 })}>
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={inv.items.length >= MAX_ITEMS} onClick={() => set({ items: [...inv.items, { description: "", quantity: "1", unitPrice: "", taxRate: inv.items.at(-1)?.taxRate ?? "" }] })} data-testid="iv-add">
          <Plus size={16} aria-hidden="true" /> {ui.addItem}
        </button>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={ui.discount!} value={inv.discount} onChange={(v) => set({ discount: v })} testId="iv-discount" max={10} />
          <Field label={ui.taxLabel!} value={inv.taxLabel} onChange={(v) => set({ taxLabel: v })} testId="iv-taxlabel" max={20} />
          <div className="text-sm">
            <span className="text-muted block text-xs">{ui.total}</span>
            <span className="text-lg font-semibold" data-testid="iv-total">
              {money(totals.total)}
            </span>
          </div>
        </div>
        {totals.discountError && <p className="text-danger text-sm">{ui.err_discount}</p>}
      </div>
      <div className="card grid gap-4 p-3 sm:grid-cols-2 sm:p-4">
        <Field label={ui.payment!} value={inv.payment} onChange={(v) => set({ payment: v })} testId="iv-payment" rows={3} max={1000} />
        <Field label={ui.notes!} value={inv.notes} onChange={(v) => set({ notes: v })} testId="iv-notes" rows={3} max={2000} />
        <div>
          <PaperSelect label={ui.paper!} value={paper} onChange={setPaper} />
        </div>
      </div>
      <PrintBar label={ui.print!} hint={ui.printHint!} />
      <p className="text-muted text-xs">{ui.disclaimer}</p>
      <PrintSheet mode="flow" paper={paper} label={ui.preview!}>
        <PrintedInvoice inv={{ ...inv, seller: linesOf(inv.seller).join("\n"), client: linesOf(inv.client).join("\n") }} totals={totals} ui={ui} locale={locale} logo={logo} />
      </PrintSheet>
    </div>
  );
}

function CurrencySelect({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const { locale } = useI18n();
  const names = new Intl.DisplayNames([locale], { type: "currency" });
  const list = CURRENCIES.includes(value) ? CURRENCIES : [value, ...CURRENCIES];
  return (
    <>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value)} data-testid="iv-currency">
        {list.map((c) => (
          <option key={c} value={c}>
            {c} — {names.of(c)}
          </option>
        ))}
      </select>
    </>
  );
}

function PaperSelect({ label, value, onChange }: { label: string; value: Paper; onChange: (p: Paper) => void }) {
  const id = useId();
  return (
    <>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value as Paper)} data-testid="paper">
        <option value="a4">A4</option>
        <option value="letter">Letter</option>
      </select>
    </>
  );
}
