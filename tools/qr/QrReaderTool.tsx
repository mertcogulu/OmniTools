"use client";

/**
 * QR code reader (own decoder): an image is dropped, chosen or pasted, the code in it is found and
 * read on this device, and what it holds is shown: a link, Wi-Fi network, contact, event and so on.
 */
import { CircleAlert, Download, ExternalLink, Info } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { MAX_INPUT_PIXELS } from "@/tools/image/shared/geometry";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { classify, type QrContent } from "./qr-content";
import { decodeQr, toLuma, type QrFound } from "./qr-decode";

type Ui = Record<string, string>;

interface Scan {
  name: string;
  url: string;
  width: number;
  height: number;
  found: QrFound | null;
}

function save(text: string, name: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Field({ label, value, copy, testId }: { label: string; value: string; copy?: boolean; testId?: string }) {
  if (!value) return null;
  return (
    <div className="flex items-start gap-2">
      <dt className="text-muted w-32 shrink-0 text-sm">{label}</dt>
      <dd className="min-w-0 flex-1 text-sm break-words whitespace-pre-wrap" data-testid={testId}>
        {value}
      </dd>
      {copy && <CopyButton text={value} />}
    </div>
  );
}

function Details({ c, ui, text, stem }: { c: QrContent; ui: Ui; text: string; stem: string }) {
  const linkClass = "btn btn-secondary min-h-10 px-3 text-sm";
  switch (c.kind) {
    case "url":
      return (
        <div className="space-y-2">
          <a className={linkClass} href={c.url} target="_blank" rel="noopener noreferrer nofollow" data-testid="qr-open-link">
            <ExternalLink size={16} aria-hidden="true" /> {ui.openLink}
          </a>
          <p className="text-muted text-xs">{ui.linkNote}</p>
        </div>
      );
    case "wifi":
      return (
        <dl className="space-y-1.5">
          <Field label={ui.wifiName!} value={c.ssid} copy testId="qr-wifi-ssid" />
          <Field label={ui.wifiPassword!} value={c.password} copy testId="qr-wifi-password" />
          <Field label={ui.wifiSecurity!} value={c.security === "nopass" ? ui.wifiOpen! : c.security} />
          {c.hidden && <Field label={ui.wifiHidden!} value={ui.yes!} />}
        </dl>
      );
    case "email":
      return (
        <dl className="space-y-1.5">
          <Field label={ui.emailTo!} value={c.to} copy testId="qr-email-to" />
          <Field label={ui.emailSubject!} value={c.subject} />
          <Field label={ui.emailBody!} value={c.body} />
        </dl>
      );
    case "phone":
      return (
        <dl className="space-y-1.5">
          <Field label={ui.phone!} value={c.number} copy testId="qr-phone" />
        </dl>
      );
    case "sms":
      return (
        <dl className="space-y-1.5">
          <Field label={ui.phone!} value={c.number} copy testId="qr-sms-number" />
          <Field label={ui.smsMessage!} value={c.message} copy />
        </dl>
      );
    case "geo":
      return (
        <dl className="space-y-1.5">
          <Field label={ui.geoPlace!} value={`${c.lat}, ${c.lon}`} copy testId="qr-geo" />
        </dl>
      );
    case "vcard":
      return (
        <div className="space-y-2">
          <dl className="space-y-1.5">
            <Field label={ui.contactName!} value={c.name} testId="qr-contact-name" />
            <Field label={ui.contactOrg!} value={c.org} />
            {c.phones.map((p, i) => (
              <Field key={`p${i}`} label={ui.phone!} value={p} copy />
            ))}
            {c.emails.map((e, i) => (
              <Field key={`e${i}`} label={ui.contactEmail!} value={e} copy />
            ))}
          </dl>
          {/^BEGIN:VCARD/i.test(text.trim()) && (
            <button type="button" className={linkClass} onClick={() => save(text.trim() + "\r\n", sanitizeFileName(`${c.name || stem}.vcf`, ".vcf", "contact"), "text/vcard")} data-testid="qr-save-vcf">
              <Download size={16} aria-hidden="true" /> {ui.saveContact}
            </button>
          )}
        </div>
      );
    case "event": {
      const ics = /^BEGIN:VCALENDAR/i.test(text.trim()) ? text.trim() : `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Tulyra//QR code reader//EN\r\n${text.trim()}\r\nEND:VCALENDAR`;
      return (
        <div className="space-y-2">
          <dl className="space-y-1.5">
            <Field label={ui.eventTitle!} value={c.summary} testId="qr-event-title" />
            <Field label={ui.eventStart!} value={c.start} />
            <Field label={ui.eventEnd!} value={c.end} />
            <Field label={ui.eventPlace!} value={c.location} />
          </dl>
          <button type="button" className={linkClass} onClick={() => save(ics.replace(/\r?\n/g, "\r\n") + "\r\n", sanitizeFileName(`${c.summary || stem}.ics`, ".ics", "event"), "text/calendar")} data-testid="qr-save-ics">
            <Download size={16} aria-hidden="true" /> {ui.saveEvent}
          </button>
        </div>
      );
    }
    default:
      return null;
  }
}

export function QrReaderTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [scan, setScan] = useState<Scan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => void (scan && URL.revokeObjectURL(scan.url)), [scan]);

  const load = useCallback(
    async (f: File) => {
      setError(null);
      setScan(null);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      setBusy(true);
      try {
        let bitmap: ImageBitmap;
        try {
          bitmap = await createImageBitmap(f, { imageOrientation: "from-image" });
        } catch {
          return setError(format(ui.notImage!, { name: f.name || ui.pasted! }));
        }
        const { width, height } = bitmap;
        if (width * height > MAX_INPUT_PIXELS) {
          bitmap.close();
          return setError(common.errors.image_too_large);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        // Let the "reading" note paint before the work starts.
        await new Promise((r) => setTimeout(r, 0));
        const found = decodeQr(toLuma(ctx.getImageData(0, 0, width, height).data, width, height));
        setScan({ name: f.name || ui.pasted!, url: URL.createObjectURL(f), width, height, found });
        recordRecent(slug);
      } finally {
        setBusy(false);
      }
    },
    [common.errors.file_too_large, common.errors.image_too_large, input.maxFileBytes, locale, slug, ui],
  );

  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  // An image pasted anywhere on the page (a screenshot, a copied picture) is read too.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable=true]")) return;
      const file = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith("image/"));
      if (!file) return;
      e.preventDefault();
      void load(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [load]);

  const found = scan?.found ?? null;
  const content = useMemo(() => (found ? classify(found.text) : null), [found]);
  const stem = (scan?.name ?? "qr").replace(/\.[^.]+$/, "") || "qr";
  const nf = new Intl.NumberFormat(locale);

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={[...input.extensions, ...input.mimeTypes].join(",")} hint={ui.hint!} compact={!!scan} onFiles={(f) => f[0] && void load(f[0])} />
      {busy && (
        <p className="text-muted text-sm" role="status">
          {ui.reading}
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger flex items-start gap-2 text-sm" data-testid="qr-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{error}</span>
        </p>
      )}
      {scan && (
        <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <figure className="card self-start overflow-hidden p-2">
            <div className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
              <img src={scan.url} alt={format(ui.imageAlt!, { name: scan.name })} className="block h-auto w-full" />
              {found && (
                <svg viewBox={`0 0 ${scan.width} ${scan.height}`} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" data-testid="qr-outline">
                  <polygon points={found.corners.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="var(--color-accent, #2563eb)" strokeWidth={Math.max(2, Math.min(scan.width, scan.height) / 120)} strokeLinejoin="round" />
                </svg>
              )}
            </div>
            <figcaption className="text-muted mt-2 truncate text-xs">{scan.name}</figcaption>
          </figure>
          {found && content ? (
            <div className="card space-y-3 p-3 sm:p-4" data-testid="qr-result">
              <p className="text-sm font-semibold" data-testid="qr-kind">
                {ui[`kind_${content.kind}`]}
              </p>
              <div className="flex items-start gap-2">
                <pre className="bg-surface-2 max-h-64 min-w-0 flex-1 overflow-auto rounded-md p-2 font-mono text-sm break-words whitespace-pre-wrap" data-testid="qr-text">
                  {found.text}
                </pre>
                <CopyButton text={found.text} label={ui.copyText} />
              </div>
              <Details c={content} ui={ui} text={found.text} stem={stem} />
              <p className="text-muted text-xs" data-testid="qr-info">
                {format(ui.info!, { version: found.version, size: 17 + 4 * found.version, level: found.ecLevel, chars: nf.format([...found.text].length) })}
                {found.corrected > 0 && ` · ${format(ui.corrected!, { count: nf.format(found.corrected) })}`}
                {found.sequence && ` · ${format(ui.sequence!, { part: found.sequence[0], total: found.sequence[1] })}`}
              </p>
              <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => save(found.text, sanitizeFileName(`${stem}-qr.txt`, ".txt", "qr"), "text/plain;charset=utf-8")} data-testid="qr-save-text">
                <Download size={16} aria-hidden="true" /> {ui.saveText}
              </button>
            </div>
          ) : (
            <div className="card space-y-2 p-3 sm:p-4" data-testid="qr-none">
              <p className="flex items-start gap-2 font-semibold">
                <Info size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> {ui.noneTitle}
              </p>
              <ul className="text-muted list-disc space-y-1 ps-5 text-sm">
                <li>{ui.noneTip1}</li>
                <li>{ui.noneTip2}</li>
                <li>{ui.noneTip3}</li>
              </ul>
            </div>
          )}
        </div>
      )}
      <p className="text-muted text-xs">{ui.pasteNote}</p>
    </div>
  );
}
