"use client";

/**
 * QR code generator: text or link, Wi-Fi, e-mail, phone, SMS, contact card
 * or calendar event; live preview; PNG and SVG downloads. The dedicated
 * generators (Wi-Fi QR, vCard QR…) use the same form with one content type.
 * Everything is generated on the device.
 */
import { CircleAlert, Download } from "lucide-react";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import type { ToolUiProps } from "@/tools/types";
import {
  colourProblem,
  drawToCanvas,
  emailPayload,
  eventPayload,
  makeQr,
  moduleScale,
  phonePayload,
  smsPayload,
  toSvg,
  vcardPayload,
  wifiPayload,
  type ErrorCorrection,
  type QrMatrix,
  type VCardFields,
  type WifiSecurity,
} from "./qr";

export type Content = "text" | "wifi" | "email" | "phone" | "sms" | "vcard" | "event";
const CONTENTS: Content[] = ["text", "wifi", "email", "phone", "sms", "vcard", "event"];
const VCARD_FIELDS: (keyof VCardFields)[] = ["firstName", "lastName", "organization", "title", "mobile", "workPhone", "email", "website", "street", "city", "region", "postcode", "country", "note"];
const SIZES = [256, 512, 1024, 2048] as const;
const MARGIN = 4;

export function QrTool({ slug, input, messages: toolMessages, fixed }: ToolUiProps<TextInputSpec> & { fixed?: Content }) {
  const { common } = useI18n();
  const ui = common.qr;
  const fileBase = (toolMessages as Messages["tools"]["qr-code-generator"]).ui.fileName;
  const [content, setContent] = useState<Content>(fixed ?? "text");
  const [text, setText] = useState("");
  const [ssid, setSsid] = useState("");
  const [password, setPassword] = useState("");
  const [security, setSecurity] = useState<WifiSecurity>("WPA");
  const [hidden, setHidden] = useState(false);
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [phone, setPhone] = useState("");
  const [smsText, setSmsText] = useState("");
  const [card, setCard] = useState<Partial<VCardFields>>({});
  const [event, setEvent] = useState({ title: "", start: "", end: "", allDay: false, location: "", description: "" });
  const [ecc, setEcc] = useState<ErrorCorrection>("M");
  const [size, setSize] = useState<(typeof SIZES)[number]>(1024);
  const [fg, setFg] = useState("#000000");
  const [bg, setBg] = useState("#ffffff");
  const [pngUrl, setPngUrl] = useState<string | null>(null);

  const payload = useMemo(() => {
    if (content === "text") return text;
    if (content === "wifi") return ssid ? wifiPayload(ssid, password, security, hidden) : "";
    if (content === "email") return to.trim() ? emailPayload(to, subject, body) : "";
    if (content === "sms") return phone.replace(/[^\d+*#]/g, "") ? smsPayload(phone, smsText) : "";
    if (content === "vcard") return VCARD_FIELDS.some((k) => card[k]?.trim()) ? vcardPayload(card) : "";
    if (content === "event") return event.title.trim() && event.start ? (eventPayload(event) ?? "") : "";
    return phone.replace(/[^\d+*#]/g, "") ? phonePayload(phone) : "";
  }, [content, text, ssid, password, security, hidden, to, subject, body, phone, smsText, card, event]);
  const badEvent = content === "event" && !!event.title.trim() && !!event.start && !payload;

  const qr = useMemo((): { matrix: QrMatrix } | { error: string } | null => {
    if (!payload) return null;
    if (payload.length > input.maxChars) return { error: "qr_too_long" };
    try {
      return { matrix: makeQr(payload, ecc) };
    } catch (err) {
      return { error: ToolError.from(err).code };
    }
  }, [payload, ecc, input.maxChars]);
  const matrix = qr && "matrix" in qr ? qr.matrix : null;
  const svg = useMemo(() => (matrix ? toSvg(matrix, { margin: MARGIN, foreground: fg, background: bg }) : null), [matrix, fg, bg]);
  const svgUrl = useMemo(() => (svg ? URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })) : null), [svg]);
  useEffect(() => {
    if (!svgUrl) return;
    return () => URL.revokeObjectURL(svgUrl);
  }, [svgUrl]);

  // The PNG is drawn module by module at whole-pixel size, so edges stay sharp.
  useEffect(() => {
    if (!matrix) return;
    let url: string | null = null;
    let cancelled = false;
    const scale = moduleScale(matrix, MARGIN, size);
    const px = (matrix.size + MARGIN * 2) * scale;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawToCanvas(ctx, matrix, scale, { margin: MARGIN, foreground: fg, background: bg });
    canvas.toBlob((blob) => {
      if (cancelled || !blob) return;
      url = URL.createObjectURL(blob);
      setPngUrl(url);
    }, "image/png");
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
      setPngUrl(null);
    };
  }, [matrix, size, fg, bg]);

  useEffect(() => {
    if (matrix) recordRecent(slug);
  }, [matrix, slug]);

  const problem = colourProblem(fg, bg);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
      <div className="card space-y-4 p-4 sm:p-5">
        {!fixed && (
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{ui.contentType}</legend>
          <div className="flex flex-wrap gap-2">
            {CONTENTS.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={content === c}
                onClick={() => setContent(c)}
                className={`btn min-h-9 px-3 text-sm transition-none ${content === c ? "btn-primary" : "btn-secondary"}`}
              >
                {ui.contentTypes[c]}
              </button>
            ))}
          </div>
        </fieldset>
        )}

        {content === "text" && (
          <Field label={ui.textLabel}>
            {(id) => (
              <textarea id={id} className="input min-h-28 w-full py-2" value={text} maxLength={input.maxChars} onChange={(e) => setText(e.target.value)} placeholder="https://" data-testid="qr-text" />
            )}
          </Field>
        )}
        {content === "wifi" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={ui.ssid}>{(id) => <input id={id} className="input" value={ssid} onChange={(e) => setSsid(e.target.value)} autoComplete="off" />}</Field>
            {security !== "nopass" && (
              <Field label={ui.password}>
                {(id) => <input id={id} className="input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" spellCheck={false} />}
              </Field>
            )}
            <Field label={ui.security}>
              {(id) => (
                <select id={id} className="input" value={security} onChange={(e) => setSecurity(e.target.value as WifiSecurity)}>
                  <option value="WPA">WPA/WPA2/WPA3</option>
                  <option value="WEP">WEP</option>
                  <option value="nopass">{ui.noPassword}</option>
                </select>
              )}
            </Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} className="accent-[var(--color-accent)] size-4" />
              {ui.hidden}
            </label>
            <p className="text-muted text-xs sm:col-span-2">{ui.wifiNote}</p>
          </div>
        )}
        {content === "email" && (
          <div className="grid gap-3">
            <Field label={ui.emailTo}>{(id) => <input id={id} type="email" className="input" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
            <Field label={ui.emailSubject}>{(id) => <input id={id} className="input" value={subject} onChange={(e) => setSubject(e.target.value)} />}</Field>
            <Field label={ui.emailBody}>{(id) => <textarea id={id} className="input min-h-20 w-full py-2" value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
          </div>
        )}
        {(content === "phone" || content === "sms") && (
          <Field label={ui.phone}>{(id) => <input id={id} type="tel" className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+90 532 123 45 67" />}</Field>
        )}
        {content === "sms" && (
          <Field label={ui.smsMessage}>{(id) => <textarea id={id} className="input min-h-20 w-full py-2" value={smsText} onChange={(e) => setSmsText(e.target.value)} />}</Field>
        )}
        {content === "vcard" && (
          <div className="grid gap-3 sm:grid-cols-2">
            {VCARD_FIELDS.map((k) => (
              <div key={k} className={k === "note" || k === "street" ? "sm:col-span-2" : undefined}>
                <Field label={ui.vcard[k]}>
                  {(id) =>
                    k === "note" ? (
                      <textarea id={id} className="input min-h-16 w-full py-2" value={card[k] ?? ""} onChange={(e) => setCard((c) => ({ ...c, [k]: e.target.value }))} />
                    ) : (
                      <input
                        id={id}
                        className="input"
                        type={k === "email" ? "email" : k === "website" ? "url" : k === "mobile" || k === "workPhone" ? "tel" : "text"}
                        value={card[k] ?? ""}
                        onChange={(e) => setCard((c) => ({ ...c, [k]: e.target.value }))}
                      />
                    )
                  }
                </Field>
              </div>
            ))}
            <p className="text-muted text-xs sm:col-span-2">{ui.vcardNote}</p>
          </div>
        )}
        {content === "event" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label={ui.eventTitle}>{(id) => <input id={id} className="input" value={event.title} onChange={(e) => setEvent((v) => ({ ...v, title: e.target.value }))} />}</Field>
            </div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input
                type="checkbox"
                checked={event.allDay}
                onChange={(e) => setEvent((v) => ({ ...v, allDay: e.target.checked, start: v.start.slice(0, 10), end: v.end.slice(0, 10) }))}
                className="accent-[var(--color-accent)] size-4"
              />
              {ui.allDay}
            </label>
            <Field label={ui.eventStart}>
              {(id) => <input id={id} className="input" type={event.allDay ? "date" : "datetime-local"} value={event.start} onChange={(e) => setEvent((v) => ({ ...v, start: e.target.value }))} />}
            </Field>
            <Field label={ui.eventEnd}>
              {(id) => <input id={id} className="input" type={event.allDay ? "date" : "datetime-local"} value={event.end} onChange={(e) => setEvent((v) => ({ ...v, end: e.target.value }))} />}
            </Field>
            <div className="sm:col-span-2">
              <Field label={ui.eventLocation}>{(id) => <input id={id} className="input" value={event.location} onChange={(e) => setEvent((v) => ({ ...v, location: e.target.value }))} />}</Field>
            </div>
            <div className="sm:col-span-2">
              <Field label={ui.eventDescription}>
                {(id) => <textarea id={id} className="input min-h-16 w-full py-2" value={event.description} onChange={(e) => setEvent((v) => ({ ...v, description: e.target.value }))} />}
              </Field>
            </div>
            {badEvent ? (
              <p role="status" className="text-danger flex items-center gap-2 text-sm sm:col-span-2" data-testid="qr-event-error">
                <CircleAlert size={16} aria-hidden="true" /> {ui.eventInvalid}
              </p>
            ) : (
              <p className="text-muted text-xs sm:col-span-2">{ui.eventNote}</p>
            )}
          </div>
        )}

        <div className="border-border grid gap-4 border-t pt-4 sm:grid-cols-2">
          <fieldset>
            <legend className="mb-1.5 text-sm font-semibold">{ui.errorCorrection}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {(["L", "M", "Q", "H"] as const).map((l) => (
                <label key={l} className="flex items-center gap-2 text-sm">
                  <input type="radio" name="qr-ecc" checked={ecc === l} onChange={() => setEcc(l)} className="accent-[var(--color-accent)] size-4" />
                  {ui.ecc[l]}
                </label>
              ))}
            </div>
            <p className="text-muted mt-1.5 text-xs">{ui.eccHint}</p>
          </fieldset>
          <Field label={ui.pngSize}>
            {(id) => (
              <select id={id} className="input" value={size} onChange={(e) => setSize(Number(e.target.value) as (typeof SIZES)[number])}>
                {SIZES.map((s) => (
                  <option key={s} value={s}>
                    {s} × {s} px
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="flex flex-wrap gap-4 sm:col-span-2">
            <ColourField label={ui.foreground} value={fg} onChange={setFg} />
            <ColourField label={ui.background} value={bg} onChange={setBg} />
          </div>
          {problem && (
            <p role="status" className="text-danger flex items-center gap-2 text-sm sm:col-span-2" data-testid="qr-colour-warning">
              <CircleAlert size={16} aria-hidden="true" /> {ui.colourWarnings[problem]}
            </p>
          )}
        </div>
      </div>

      <div className="card flex flex-col items-center gap-4 p-4 sm:p-5 lg:sticky lg:top-20 lg:self-start">
        <h2 className="self-start text-sm font-semibold">{ui.preview}</h2>
        {svg && matrix ? (
          // eslint-disable-next-line @next/next/no-img-element -- local blob: preview of our own SVG
          <img src={svgUrl ?? undefined} alt={ui.previewAlt} className="aspect-square w-full max-w-72 rounded-lg" style={{ imageRendering: "pixelated" }} data-testid="qr-preview" />
        ) : (
          <div className="bg-surface-2 text-muted flex aspect-square w-full max-w-72 items-center justify-center rounded-lg p-6 text-center text-sm">
            {qr && "error" in qr ? <span className="text-danger">{format(common.errors[qr.error as "qr_too_long"], {})}</span> : ui.empty}
          </div>
        )}
        {matrix && (
          <p className="text-muted text-xs" data-testid="qr-info">
            {format(ui.info, { modules: matrix.size, chars: payload.length })}
          </p>
        )}
        <div className="flex w-full flex-wrap justify-center gap-2">
          {pngUrl && matrix ? (
            <a href={pngUrl} download={`${fileBase}.png`} className="btn btn-primary" data-testid="download-png">
              <Download size={18} aria-hidden="true" /> PNG
            </a>
          ) : (
            <button type="button" className="btn btn-primary" disabled>
              <Download size={18} aria-hidden="true" /> PNG
            </button>
          )}
          {svgUrl && matrix ? (
            <a href={svgUrl} download={`${fileBase}.svg`} className="btn btn-secondary" data-testid="download-svg">
              <Download size={18} aria-hidden="true" /> SVG
            </a>
          ) : (
            <button type="button" className="btn btn-secondary" disabled>
              <Download size={18} aria-hidden="true" /> SVG
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="mt-1">{children(id)}</div>
    </div>
  );
}

function ColourField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <input id={id} type="color" value={value} onChange={(e) => onChange(e.target.value)} className="border-border h-10 w-14 cursor-pointer rounded-lg border bg-transparent" />
      <label htmlFor={id} className="text-sm">
        {label} <span className="text-muted font-mono text-xs">{value}</span>
      </label>
    </div>
  );
}

export const WifiQrTool = (p: ToolUiProps<TextInputSpec>) => <QrTool {...p} fixed="wifi" />;
export const VCardQrTool = (p: ToolUiProps<TextInputSpec>) => <QrTool {...p} fixed="vcard" />;
export const EmailQrTool = (p: ToolUiProps<TextInputSpec>) => <QrTool {...p} fixed="email" />;
export const SmsQrTool = (p: ToolUiProps<TextInputSpec>) => <QrTool {...p} fixed="sms" />;
export const PhoneQrTool = (p: ToolUiProps<TextInputSpec>) => <QrTool {...p} fixed="phone" />;
export const CalendarQrTool = (p: ToolUiProps<TextInputSpec>) => <QrTool {...p} fixed="event" />;
