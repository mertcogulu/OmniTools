"use client";

/** HMAC generator and verifier, JWT inspector and JWT signature verifier. */
import { CircleAlert, CircleCheck, CircleX, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useDeferredValue, useEffect, useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import { routes } from "@/lib/i18n/paths";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { relative } from "@/tools/dev/timestamp";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { checkMac, decodeBytes, hmac, HMAC_ALGORITHMS, macEncodings, type ByteFormat, type HmacAlgorithm, type MacCheck } from "./hmac";
import { algInfo, decodeJwt, timeClaims, validity, verifyJwt, warnings, type DecodedJwt, type SecretFormat, type VerifyResult } from "./jwt";

type Tools = Messages["tools"];

/** An example HS256 token, signed with the secret "tulyra-example-secret". */
export const EXAMPLE_JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFkYSBMb3ZlbGFjZSIsImlhdCI6MTc2NzIyNTYwMCwiZXhwIjoxODkzNDU2MDAwfQ.PBzY7HfQrtj851Ree1lvBljXcbDxTVz3ZODN06KzgNU";
export const EXAMPLE_SECRET = "tulyra-example-secret";

function useRecent(slug: string, changed: boolean) {
  useEffect(() => {
    if (changed) recordRecent(slug);
  }, [changed, slug]);
}

/** Re-renders now and then so "expires in 5 minutes" stays true. */
function useNow(intervalMs = 15_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

function Rows({ rows }: { rows: [string, string, string][] }) {
  return (
    <dl className="divide-border divide-y text-sm">
      {rows.map(([label, value, id]) => (
        <div key={id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
          <dt className="text-muted">{label}</dt>
          <dd className="flex min-w-0 items-center gap-1 font-mono font-semibold [overflow-wrap:anywhere]" data-testid={id}>
            {value}
            <CopyButton text={value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Status({ tone, children, testId }: { tone: "success" | "danger" | "warning"; children: React.ReactNode; testId: string }) {
  const Icon = tone === "success" ? CircleCheck : tone === "danger" ? CircleX : CircleAlert;
  const color = tone === "success" ? "text-success" : tone === "danger" ? "text-danger" : "text-warning";
  return (
    <p className={`flex items-start gap-2 font-semibold ${color}`} data-testid={testId} role="status">
      <Icon size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

// ---------------------------------------------------------------------- HMAC

function HmacTool({ slug, verify, ui }: { slug: string; verify: boolean; ui: { intro: string } }) {
  const { common, locale } = useI18n();
  const c = common.hmac;
  const [message, setMessage] = useState("");
  const [key, setKey] = useState("");
  const [keyFormat, setKeyFormat] = useState<ByteFormat>("text");
  const [algorithm, setAlgorithm] = useState<HmacAlgorithm>("SHA-256");
  const [expected, setExpected] = useState("");
  const [mac, setMac] = useState<Uint8Array | null>(null);
  const dMessage = useDeferredValue(message);
  const ids = { msg: useId(), key: useId(), fmt: useId(), alg: useId(), exp: useId() };
  useRecent(slug, Boolean(message || key || expected));

  const keyBytes = decodeBytes(key, keyFormat);
  useEffect(() => {
    let current = true;
    if (!keyBytes) return;
    void hmac(algorithm, keyBytes, new TextEncoder().encode(dMessage)).then((m) => current && setMac(m));
    return () => {
      current = false;
    };
    // keyBytes is derived from key + keyFormat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [algorithm, dMessage, key, keyFormat]);

  // An invalid key hides the last result instead of showing a stale one.
  const e = mac && keyBytes ? macEncodings(mac) : null;
  const check: MacCheck | null = verify && e && mac ? checkMac(expected, mac) : null;

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <p className="text-muted text-sm">{ui.intro}</p>
        <div>
          <label htmlFor={ids.msg} className="block text-sm font-semibold">
            {c.message}
          </label>
          <textarea id={ids.msg} className="input mt-1 min-h-28 w-full font-mono" value={message} onChange={(ev) => setMessage(ev.target.value.slice(0, 2_000_000))} spellCheck={false} placeholder={c.messagePlaceholder} data-testid="hmac-message" />
          <p className="text-muted mt-1 text-xs">{c.utf8Note}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <label htmlFor={ids.key} className="block text-sm font-semibold">
              {c.key}
            </label>
            <input id={ids.key} type="text" autoComplete="off" spellCheck={false} className="input mt-1 w-full font-mono" value={key} onChange={(ev) => setKey(ev.target.value.slice(0, 100_000))} aria-invalid={!keyBytes} aria-describedby={`${ids.key}-n`} data-testid="hmac-key" />
          </div>
          <div>
            <label htmlFor={ids.fmt} className="block text-sm font-semibold">
              {c.keyFormat}
            </label>
            <select id={ids.fmt} className="input mt-1" value={keyFormat} onChange={(ev) => setKeyFormat(ev.target.value as ByteFormat)} data-testid="hmac-key-format">
              <option value="text">{c.formats.text}</option>
              <option value="hex">{c.formats.hex}</option>
              <option value="base64">{c.formats.base64}</option>
            </select>
          </div>
          <div>
            <label htmlFor={ids.alg} className="block text-sm font-semibold">
              {c.algorithm}
            </label>
            <select id={ids.alg} className="input mt-1" value={algorithm} onChange={(ev) => setAlgorithm(ev.target.value as HmacAlgorithm)} data-testid="hmac-alg">
              {HMAC_ALGORITHMS.map((a) => (
                <option key={a} value={a}>
                  HMAC-{a}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p id={`${ids.key}-n`} className={`text-xs ${keyBytes ? "text-muted" : "text-danger"}`} data-testid="hmac-key-note">
          {!keyBytes ? c.keyInvalid[keyFormat as "hex" | "base64"] : keyBytes.length === 0 ? c.keyEmpty : format(c.keyLength, { size: formatBytes(keyBytes.length, locale) })}
        </p>
        {algorithm === "SHA-1" && <p className="text-warning text-xs">{c.sha1Note}</p>}
        {verify && (
          <div>
            <label htmlFor={ids.exp} className="block text-sm font-semibold">
              {c.expected}
            </label>
            <input id={ids.exp} type="text" autoComplete="off" spellCheck={false} className="input mt-1 w-full font-mono" value={expected} onChange={(ev) => setExpected(ev.target.value.slice(0, 10_000))} placeholder={c.expectedPlaceholder} data-testid="hmac-expected" />
          </div>
        )}
      </div>
      {e && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          {check && check.status !== "empty" && (
            <Status tone={check.status === "match" ? "success" : check.status === "mismatch" ? "danger" : "warning"} testId="hmac-result">
              {check.status === "match"
                ? format(c.match, { format: c.formats[check.format] })
                : check.status === "mismatch"
                  ? c.mismatch
                  : check.status === "length"
                    ? format(c.wrongLength, { got: check.got, want: check.want })
                    : c.unreadable}
            </Status>
          )}
          <h2 className="font-semibold">{format(c.resultTitle, { algorithm: `HMAC-${algorithm}` })}</h2>
          <Rows
            rows={[
              [c.formats.hex, e.hex, "hmac-hex"],
              [c.formats.base64, e.base64, "hmac-base64"],
              [c.base64url, e.base64url, "hmac-base64url"],
            ]}
          />
        </div>
      )}
    </div>
  );
}

export function HmacGeneratorTool({ slug, messages }: ToolUiProps<TextInputSpec>) {
  return <HmacTool slug={slug} verify={false} ui={(messages as Tools["hmac-generator"]).ui} />;
}

export function HmacVerifierTool({ slug, messages }: ToolUiProps<TextInputSpec>) {
  return <HmacTool slug={slug} verify ui={(messages as Tools["hmac-verifier"]).ui} />;
}

// ----------------------------------------------------------------------- JWT

function TokenField({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  const { common } = useI18n();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {common.jwt.token}
      </label>
      <textarea
        id={id}
        className="input mt-1 min-h-32 w-full font-mono text-xs [overflow-wrap:anywhere]"
        value={value}
        onChange={(e) => onChange(e.target.value.slice(0, 200_000))}
        spellCheck={false}
        autoComplete="off"
        placeholder="eyJhbGciOi…"
        data-testid="jwt-input"
      />
      <p className="text-muted mt-1 text-xs">{common.jwt.tokenHint}</p>
    </div>
  );
}

function useDecoded(text: string) {
  const deferred = useDeferredValue(text);
  return decodeJwt(deferred);
}

function ValidityStatus({ jwt, now }: { jwt: DecodedJwt; now: number }) {
  const { common, locale } = useI18n();
  const c = common.jwt;
  if (jwt.kind !== "jws" || !jwt.payload) return null;
  const v = validity(jwt.payload, now);
  const times = timeClaims(jwt.payload);
  const at = (claim: "exp" | "nbf") => {
    const t = times.find((x) => x.claim === claim);
    return t && "ms" in t ? relative(t.ms, now, locale) : "";
  };
  const text = v === "valid" ? format(c.validity.valid, { when: at("exp") }) : v === "expired" ? format(c.validity.expired, { when: at("exp") }) : v === "not_yet" ? format(c.validity.not_yet, { when: at("nbf") }) : c.validity.no_exp;
  return (
    <Status tone={v === "valid" ? "success" : v === "no_exp" ? "warning" : "danger"} testId="jwt-status">
      {text}
    </Status>
  );
}

function DecodeError({ error }: { error: string }) {
  const { common } = useI18n();
  return (
    <p className="text-danger text-sm" data-testid="jwt-error" role="alert">
      {common.jwt.errors[error as keyof typeof common.jwt.errors]}
    </p>
  );
}

function JsonBlock({ title, value, testId }: { title: string; value: string; testId: string }) {
  return (
    <section className="card min-w-0 space-y-2 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        <CopyButton text={value} />
      </div>
      <pre className="bg-surface-2 max-h-96 overflow-auto rounded-lg p-3 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap" data-testid={testId} tabIndex={0}>
        {value}
      </pre>
    </section>
  );
}

const REGISTERED = ["iss", "sub", "aud", "exp", "nbf", "iat", "jti"] as const;

export function JwtInspectorTool({ slug, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["jwt-inspector"]).ui;
  const { common, locale } = useI18n();
  const c = common.jwt;
  const [text, setText] = useState(EXAMPLE_JWT);
  const id = useId();
  const now = useNow();
  useRecent(slug, text !== EXAMPLE_JWT);
  const r = useDecoded(text);
  const jwt = r.ok ? r.jwt : null;
  const dateFmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" });
  const times = jwt ? timeClaims(jwt.payload) : [];
  const warns = jwt ? warnings(jwt) : [];
  const alg = jwt?.header.alg;

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <TokenField id={id} value={text} onChange={setText} />
        {text === EXAMPLE_JWT && <p className="text-muted text-xs">{c.exampleNote}</p>}
        {!r.ok && r.error !== "empty" && <DecodeError error={r.error} />}
      </div>
      {jwt && (
        <>
          <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
            <ValidityStatus jwt={jwt} now={now} />
            <p className="text-sm" data-testid="jwt-summary">
              {jwt.kind === "jwe"
                ? c.jweSummary
                : format(c.summary, { alg: typeof alg === "string" ? alg : "?", size: formatBytes(jwt.signature.length, locale) })}
            </p>
            {warns.length > 0 && (
              <ul className="space-y-1 text-sm" data-testid="jwt-warnings">
                {warns.map((w) => (
                  <li key={w} className="text-warning flex items-start gap-2">
                    <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
                    <span>{c.warnings[w]}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-muted text-xs">
              {ui.notVerified}{" "}
              <Link href={routes.tool(locale, "jwt-signature-verifier")} className="text-accent underline">
                {ui.verifyLink}
              </Link>
            </p>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <JsonBlock title={c.header} value={JSON.stringify(jwt.header, null, 2)} testId="jwt-header" />
            {jwt.kind === "jws" && <JsonBlock title={c.payload} value={jwt.payload ? JSON.stringify(jwt.payload, null, 2) : jwt.payloadText} testId="jwt-payload" />}
          </div>
          {jwt.payload && (
            <section className="card space-y-2 p-4 sm:p-5" aria-labelledby={`${id}-claims`}>
              <h2 id={`${id}-claims`} className="font-semibold">
                {c.claims}
              </h2>
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-labelledby={`${id}-claims`}>
                <table className="w-full text-sm" data-testid="jwt-claims">
                  <thead className="bg-surface-2">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left font-semibold">
                        {c.claim}
                      </th>
                      <th scope="col" className="px-3 py-2 text-left font-semibold">
                        {c.value}
                      </th>
                      <th scope="col" className="px-3 py-2 text-left font-semibold">
                        {c.meaning}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {REGISTERED.filter((k) => k in jwt.payload!).map((k) => {
                      const t = times.find((x) => x.claim === k);
                      const raw = jwt.payload![k];
                      const shown =
                        t && "ms" in t ? `${dateFmt.format(t.ms)} · ${relative(t.ms, now, locale)}` : typeof raw === "string" ? raw : JSON.stringify(raw);
                      return (
                        <tr key={k} className="border-border border-t align-top" data-testid={`jwt-claim-${k}`}>
                          <td className="px-3 py-1.5 font-mono font-semibold">{k}</td>
                          <td className="px-3 py-1.5 [overflow-wrap:anywhere]">
                            {shown}
                            {t && "ms" in t && <span className="text-muted block font-mono text-xs">{`${String(raw)} · ${new Date(t.ms).toISOString()}`}</span>}
                            {t && "invalid" in t && <span className="text-danger block text-xs">{c.warnings.bad_time}</span>}
                          </td>
                          <td className="text-muted px-3 py-1.5">{c.registered[k]}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {!REGISTERED.some((k) => k in jwt.payload!) && <p className="text-muted text-sm">{c.noRegistered}</p>}
            </section>
          )}
        </>
      )}
    </div>
  );
}

export function JwtVerifierTool({ slug, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["jwt-signature-verifier"]).ui;
  const { common } = useI18n();
  const c = common.jwt;
  const [text, setText] = useState(EXAMPLE_JWT);
  const [key, setKey] = useState(EXAMPLE_SECRET);
  const [secretFormat, setSecretFormat] = useState<SecretFormat>("text");
  const [result, setResult] = useState<VerifyResult | null>(null);
  const ids = { token: useId(), key: useId(), fmt: useId() };
  const now = useNow();
  useRecent(slug, text !== EXAMPLE_JWT || key !== EXAMPLE_SECRET);
  const r = useDecoded(text);
  const jwt = r.ok ? r.jwt : null;
  const dKey = useDeferredValue(key);
  const info = jwt ? algInfo(jwt.header.alg) : null;
  const isSecret = info?.family === "HS";

  useEffect(() => {
    let current = true;
    if (!jwt) return;
    void verifyJwt(jwt, dKey, secretFormat).then((v) => current && setResult(v));
    return () => {
      current = false;
    };
    // jwt is derived from the deferred token text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jwt?.signingInput, jwt?.segments[2], jwt?.kind, dKey, secretFormat]);

  const alg = jwt && typeof jwt.header.alg === "string" ? jwt.header.alg : "";

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <TokenField id={ids.token} value={text} onChange={setText} />
        {!r.ok && r.error !== "empty" && <DecodeError error={r.error} />}
        {jwt && (
          <p className="text-sm" data-testid="jwt-alg">
            {format(ui.algorithm, { alg: alg || "?" })} {info ? ui.families[info.family] : ""}
          </p>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-72">
            <label htmlFor={ids.key} className="block text-sm font-semibold">
              {isSecret ? ui.secret : ui.publicKey}
            </label>
            <textarea
              id={ids.key}
              className={`input mt-1 w-full font-mono text-xs ${isSecret ? "min-h-12" : "min-h-36"}`}
              value={key}
              onChange={(e) => setKey(e.target.value.slice(0, 200_000))}
              spellCheck={false}
              autoComplete="off"
              placeholder={isSecret ? "" : "-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----"}
              data-testid="jwt-key"
            />
          </div>
          {isSecret && (
            <div>
              <label htmlFor={ids.fmt} className="block text-sm font-semibold">
                {common.hmac.keyFormat}
              </label>
              <select id={ids.fmt} className="input mt-1" value={secretFormat} onChange={(e) => setSecretFormat(e.target.value as SecretFormat)} data-testid="jwt-secret-format">
                <option value="text">{common.hmac.formats.text}</option>
                <option value="base64">{common.hmac.formats.base64}</option>
                <option value="hex">{common.hmac.formats.hex}</option>
              </select>
            </div>
          )}
        </div>
        <p className="text-muted text-xs">{isSecret ? ui.secretHint : ui.keyHint}</p>
        {text === EXAMPLE_JWT && key === EXAMPLE_SECRET && <p className="text-muted text-xs">{c.exampleNote}</p>}
      </div>
      {jwt && result && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          {result.status === "error" ? (
            <Status tone={result.error === "alg_none" ? "danger" : "warning"} testId="jwt-verify-result">
              {ui.errors[result.error]}
            </Status>
          ) : (
            <Status tone={result.status === "valid" ? "success" : "danger"} testId="jwt-verify-result">
              {result.status === "valid" ? format(ui.valid, { alg }) : ui.invalid}
              {result.kid ? ` (kid: ${result.kid})` : ""}
            </Status>
          )}
          {result.status === "valid" && <ValidityStatus jwt={jwt} now={now} />}
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}
