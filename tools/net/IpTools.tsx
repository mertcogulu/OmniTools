"use client";

/** IPv4 and IPv6 subnet calculators, CIDR range calculator and IP address validator. */
import { useEffect, useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import { formatInteger } from "@/tools/math/integers";
import type { ToolUiProps } from "@/tools/types";
import {
  BITS, classify, expandIPv6, formatAddress, formatIPv4, ipv4Class, ipv4Hex, parseAddress, parseCidr, prefixMask, rangeToCidrs, subnet, toBinary, validate, type Family,
} from "./ip";

type Tools = Messages["tools"];
const MAX_SPLIT = 256;
const TWO = BigInt(2);

function useRecent(slug: string, changed: boolean) {
  useEffect(() => {
    if (changed) recordRecent(slug);
  }, [changed, slug]);
}

function Rows({ rows }: { rows: [string, string, string?][] }) {
  return (
    <dl className="divide-border divide-y text-sm">
      {rows.map(([label, value, id]) => (
        <div key={label} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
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

/** Address field with a prefix picker that rewrites the "/nn" part of the text. */
function useCidrField(family: Family, initial: string) {
  const [text, setText] = useState(initial);
  const parsed = parseCidr(text);
  const ok = parsed && parsed.address.family === family ? parsed : null;
  const setPrefix = (p: number) => setText((t) => `${t.trim().split(/[\s/]/)[0]}/${p}`);
  return { text, setText, ok, setPrefix };
}

function SubnetTool({ family, slug, ui }: { family: Family; slug: string; ui: Tools["ipv4-subnet-calculator"]["ui"] & Partial<Tools["ipv6-subnet-calculator"]["ui"]> }) {
  const { locale, common } = useI18n();
  const k = common.ip;
  const initial = family === 4 ? "192.168.10.77/26" : "2001:db8:abcd:12::1/48";
  const { text, setText, ok, setPrefix } = useCidrField(family, initial);
  const [splitTo, setSplitTo] = useState<number | null>(null);
  const ids = { addr: useId(), prefix: useId(), split: useId() };
  useRecent(slug, text !== initial);
  const bits = BITS[family];
  const s = ok ? subnet(family, ok.address.value, ok.prefix) : null;
  const fmt = (v: bigint) => formatAddress(family, v);
  const count = (n: bigint) => `${formatInteger(n, locale)}${n > BigInt(1_000_000) ? ` (2^${n.toString(2).length - 1})` : ""}`;

  const rows: [string, string, string?][] = [];
  if (s) {
    rows.push([ui.network, `${fmt(s.network)}/${s.prefix}`, "ip-network"]);
    if (family === 4) {
      rows.push([ui.broadcast!, fmt(s.last), "ip-broadcast"]);
      rows.push([ui.hostRange, s.hosts > BigInt(0) ? `${fmt(s.firstHost)} – ${fmt(s.lastHost)}` : "—", "ip-hosts-range"]);
      rows.push([ui.totalAddresses, count(s.size), "ip-total"]);
      rows.push([ui.usableHosts, count(s.hosts), "ip-usable"]);
      rows.push([ui.mask, fmt(s.mask), "ip-mask"]);
      rows.push([ui.wildcard!, fmt(s.wildcard), "ip-wildcard"]);
      rows.push([ui.binaryMask!, toBinary(4, s.mask), "ip-binary-mask"]);
      rows.push([ui.binaryAddress!, toBinary(4, s.address), "ip-binary"]);
      rows.push([ui.integer!, `${s.address.toString()} · ${ipv4Hex(s.address)}`, "ip-int"]);
      rows.push([ui.ipClass!, ipv4Class(s.address), "ip-class"]);
    } else {
      rows.push([ui.expanded!, expandIPv6(s.network), "ip-expanded"]);
      rows.push([ui.hostRange, `${fmt(s.network)} – ${fmt(s.last)}`, "ip-hosts-range"]);
      rows.push([ui.lastExpanded!, expandIPv6(s.last), "ip-last-expanded"]);
      rows.push([ui.totalAddresses, count(s.size), "ip-total"]);
      if (s.prefix <= 64) rows.push([ui.subnets64!, count(TWO ** BigInt(64 - s.prefix)), "ip-64s"]);
      rows.push([ui.mask, fmt(s.mask), "ip-mask"]);
    }
    rows.push([ui.type, k.kinds[classify(family, s.address)], "ip-type"]);
  }

  const splitPrefix = s && splitTo !== null && splitTo > s.prefix && splitTo <= bits ? splitTo : null;
  const splitCount = s && splitPrefix !== null ? TWO ** BigInt(splitPrefix - s.prefix) : BigInt(0);
  const pieces = s && splitPrefix !== null ? Array.from({ length: Number(splitCount < BigInt(MAX_SPLIT) ? splitCount : BigInt(MAX_SPLIT)) }, (_, i) => subnet(family, s.network + (BigInt(i) << BigInt(bits - splitPrefix)), splitPrefix)) : [];

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <label htmlFor={ids.addr} className="block text-sm font-semibold">
              {ui.address}
            </label>
            <input id={ids.addr} type="text" autoComplete="off" spellCheck={false} className="input mt-1 w-full font-mono" value={text} onChange={(e) => setText(e.target.value.slice(0, 120))} aria-invalid={!ok} data-testid="ip-input" />
          </div>
          <div>
            <label htmlFor={ids.prefix} className="block text-sm font-semibold">
              {ui.prefix}
            </label>
            <select id={ids.prefix} className="input mt-1" value={ok?.prefix ?? ""} onChange={(e) => setPrefix(Number(e.target.value))} disabled={!ok} data-testid="ip-prefix">
              {!ok && <option value="">—</option>}
              {Array.from({ length: bits + 1 }, (_, p) => (
                <option key={p} value={p}>
                  /{p}
                  {family === 4 ? ` — ${formatIPv4(prefixMask(4, p))}` : ""}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-muted text-xs">{ui.hint}</p>
        {!ok && text.trim() && <p className="text-danger text-sm">{ui.invalid}</p>}
      </div>
      {s && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <Rows rows={rows} />
          {family === 4 && s.prefix >= 31 && <p className="text-muted text-xs">{s.prefix === 31 ? ui.note31 : ui.note32}</p>}
        </div>
      )}
      {s && s.prefix < bits && (
        <section className="card space-y-3 p-4 sm:p-5" aria-labelledby={`${ids.split}-h`}>
          <h2 id={`${ids.split}-h`} className="font-semibold">
            {ui.split}
          </h2>
          <div>
            <label htmlFor={ids.split} className="block text-sm">
              {ui.splitInto}
            </label>
            <select id={ids.split} className="input mt-1" value={splitPrefix ?? ""} onChange={(e) => setSplitTo(e.target.value === "" ? null : Number(e.target.value))} data-testid="ip-split">
              <option value="">—</option>
              {Array.from({ length: Math.min(bits - s.prefix, 16) }, (_, i) => s.prefix + i + 1).map((p) => (
                <option key={p} value={p}>
                  /{p} · {formatInteger(TWO ** BigInt(p - s.prefix), locale)}
                </option>
              ))}
            </select>
          </div>
          {pieces.length > 0 && (
            <>
              <div className="max-h-80 overflow-auto" tabIndex={0} role="region" aria-labelledby={`${ids.split}-h`}>
                <table className="w-full text-sm" data-testid="ip-split-table">
                  <thead className="bg-surface-2 sticky top-0">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left font-semibold">
                        {ui.network}
                      </th>
                      <th scope="col" className="px-3 py-2 text-left font-semibold">
                        {ui.hostRange}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {pieces.map((p) => (
                      <tr key={p.network.toString()} className="border-border border-t">
                        <td className="px-3 py-1 whitespace-nowrap">
                          {fmt(p.network)}/{p.prefix}
                        </td>
                        <td className="px-3 py-1 [overflow-wrap:anywhere]">{p.hosts > BigInt(0) ? `${fmt(p.firstHost)} – ${fmt(p.lastHost)}` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {splitCount > BigInt(MAX_SPLIT) && <p className="text-muted text-xs">{format(ui.splitLimit, { n: MAX_SPLIT, total: formatInteger(splitCount, locale) })}</p>}
            </>
          )}
        </section>
      )}
    </div>
  );
}

export function Ipv4SubnetTool({ slug, messages }: ToolUiProps<TextInputSpec>) {
  return <SubnetTool family={4} slug={slug} ui={(messages as Tools["ipv4-subnet-calculator"]).ui} />;
}

export function Ipv6SubnetTool({ slug, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["ipv6-subnet-calculator"]).ui;
  return <SubnetTool family={6} slug={slug} ui={ui as Tools["ipv4-subnet-calculator"]["ui"] & typeof ui} />;
}

export function CidrRangeTool({ slug, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["cidr-range-calculator"]).ui;
  const { locale } = useI18n();
  const initial = "192.168.0.10 - 192.168.0.100";
  const [text, setText] = useState(initial);
  const id = useId();
  useRecent(slug, text !== initial);

  let result: { kind: "range"; family: Family; start: bigint; end: bigint; size: bigint } | { kind: "blocks"; family: Family; blocks: { network: bigint; prefix: number }[]; truncated: boolean; size: bigint } | null = null;
  let error = "";
  const range = /^\s*(\S+)\s*(?:-|–|—|\s)\s*(\S+)\s*$/.exec(text);
  if (range && !text.includes("/")) {
    const a = parseAddress(range[1]);
    const b = parseAddress(range[2]);
    if (!a || !b) error = ui.invalid;
    else if (a.family !== b.family) error = ui.mixed;
    else {
      const [start, end] = a.value <= b.value ? [a.value, b.value] : [b.value, a.value];
      result = { kind: "blocks", family: a.family, ...rangeToCidrs(a.family, start, end), size: end - start + BigInt(1) };
    }
  } else if (text.trim()) {
    const c = parseCidr(text);
    if (!c) error = ui.invalid;
    else {
      const s = subnet(c.address.family, c.address.value, c.prefix);
      result = { kind: "range", family: c.address.family, start: s.network, end: s.last, size: s.size };
    }
  }
  const fmt = (f: Family, v: bigint) => formatAddress(f, v);
  const list = result?.kind === "blocks" ? result.blocks.map((b) => `${fmt(result.family, b.network)}/${b.prefix}`).join("\n") : "";

  return (
    <div className="space-y-4">
      <div className="card space-y-2 p-4 sm:p-5">
        <label htmlFor={id} className="block text-sm font-semibold">
          {ui.input}
        </label>
        <input id={id} type="text" autoComplete="off" spellCheck={false} className="input w-full font-mono" value={text} onChange={(e) => setText(e.target.value.slice(0, 200))} data-testid="cidr-input" />
        <p className="text-muted text-xs">{ui.hint}</p>
        {error && <p className="text-danger text-sm">{error}</p>}
      </div>
      {result && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <p className="text-sm" data-testid="cidr-size">
            {format(ui.addresses, { n: formatInteger(result.size, locale) })}
          </p>
          {result.kind === "range" ? (
            <Rows
              rows={[
                [ui.first, fmt(result.family, result.start), "cidr-first"],
                [ui.last, fmt(result.family, result.end), "cidr-last"],
                [ui.asRange, `${fmt(result.family, result.start)} - ${fmt(result.family, result.end)}`, "cidr-range"],
              ]}
            />
          ) : (
            <>
              <p className="font-semibold">{plural(locale, result.blocks.length, ui.blocks)}</p>
              <div className="flex items-start gap-1">
                <output className="bg-surface-2 block max-h-80 min-w-0 flex-1 overflow-auto rounded-lg p-3 font-mono text-sm whitespace-pre" data-testid="cidr-blocks">
                  {list}
                </output>
                <CopyButton text={list} />
              </div>
              {result.truncated && <p className="text-muted text-xs">{format(ui.truncated, { n: result.blocks.length })}</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function IpValidatorTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["ip-address-validator"]).ui;
  const { locale, common } = useI18n();
  const initial = "192.168.1.1\n2001:DB8:0:0::1\n256.1.1.1\n10.01.0.1\nfe80::1%eth0\nexample.com";
  const [text, setText] = useState(initial);
  const id = useId();
  useRecent(slug, text !== initial);
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 5000);
  const results = lines.map(validate);
  const valid = results.filter((r) => r.ok).length;

  return (
    <div className="space-y-4">
      <div className="card space-y-2 p-4 sm:p-5">
        <label htmlFor={id} className="block text-sm font-semibold">
          {ui.input}
        </label>
        <textarea id={id} className="input min-h-36 w-full resize-y py-2 font-mono text-sm" value={text} onChange={(e) => setText(e.target.value.slice(0, input.maxChars))} spellCheck={false} data-testid="ipv-input" />
        <p className="text-muted text-xs">{ui.hint}</p>
      </div>
      {results.length > 0 && (
        <section className="card overflow-hidden" aria-labelledby={`${id}-h`}>
          <h2 id={`${id}-h`} className="px-4 pt-4 text-sm font-semibold" data-testid="ipv-summary">
            {format(ui.summary, { valid: valid.toLocaleString(locale), total: results.length.toLocaleString(locale) })}
          </h2>
          <div className="mt-2 max-h-[32rem] overflow-auto" tabIndex={0} role="region" aria-labelledby={`${id}-h`}>
            <table className="w-full text-sm" data-testid="ipv-table">
              <thead className="bg-surface-2 sticky top-0">
                <tr>
                  {[ui.columns.input, ui.columns.result, ui.columns.normalized, ui.columns.type].map((h) => (
                    <th key={h} scope="col" className="px-3 py-2 text-left font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {results.map((r, i) => (
                  <tr key={i} className="border-border border-t align-top">
                    <td className="px-3 py-1.5 font-mono [overflow-wrap:anywhere]">{r.input}</td>
                    <td className={`px-3 py-1.5 font-semibold whitespace-nowrap ${r.ok ? "text-success" : "text-danger"}`}>{r.ok ? `✓ IPv${r.family}` : `✗ ${ui.invalidLabel}`}</td>
                    <td className="px-3 py-1.5 font-mono [overflow-wrap:anywhere]">{r.normalized ?? ""}</td>
                    <td className="px-3 py-1.5">{r.ok ? common.ip.kinds[r.kind!] : ui.reasons[r.reason!]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-muted px-4 py-3 text-xs">{ui.note}</p>
        </section>
      )}
    </div>
  );
}
