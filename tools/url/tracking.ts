/**
 * Explains the tracking parameters in a URL: what kind each one is and which
 * service usually sets it. Uses the same conservative list as the UTM remover.
 */
import { isTrackingParam, isUtmParam, parseUrl, stripTracking, type ParsedUrl, type QueryParam } from "./url";

/**
 * campaign: names the campaign or link (not you).
 * click: an ad click ID that links this visit to the ad platform's click record.
 * recipient: identifies the email recipient (you) to the sender.
 * analytics: carries an analytics client ID across sites.
 */
export type TrackerKind = "campaign" | "click" | "recipient" | "analytics";
export interface TrackerInfo {
  kind: TrackerKind;
  /** The service that defines it; brand names are not translated. Null when it varies. */
  source: string | null;
}

const KNOWN: Record<string, TrackerInfo> = {
  gclid: { kind: "click", source: "Google Ads" },
  gclsrc: { kind: "click", source: "Google Ads" },
  gbraid: { kind: "click", source: "Google Ads" },
  wbraid: { kind: "click", source: "Google Ads" },
  dclid: { kind: "click", source: "Google Marketing Platform" },
  fbclid: { kind: "click", source: "Meta (Facebook)" },
  igshid: { kind: "click", source: "Instagram" },
  msclkid: { kind: "click", source: "Microsoft Advertising" },
  yclid: { kind: "click", source: "Yandex" },
  twclid: { kind: "click", source: "X (Twitter)" },
  ttclid: { kind: "click", source: "TikTok" },
  li_fat_id: { kind: "click", source: "LinkedIn" },
  wickedid: { kind: "click", source: "Wicked Reports" },
  rb_clickid: { kind: "click", source: null },
  s_cid: { kind: "campaign", source: "Adobe Analytics" },
  mc_cid: { kind: "campaign", source: "Mailchimp" },
  mc_eid: { kind: "recipient", source: "Mailchimp" },
  _hsenc: { kind: "recipient", source: "HubSpot" },
  _hsmi: { kind: "recipient", source: "HubSpot" },
  mkt_tok: { kind: "recipient", source: "Marketo" },
  vero_id: { kind: "recipient", source: "Vero" },
  oly_anon_id: { kind: "recipient", source: "Omeda" },
  oly_enc_id: { kind: "recipient", source: "Omeda" },
  _ga: { kind: "analytics", source: "Google Analytics" },
  _gl: { kind: "analytics", source: "Google Analytics" },
};

export function trackerInfo(key: string): TrackerInfo | null {
  if (isUtmParam(key)) return { kind: "campaign", source: "UTM" };
  if (!isTrackingParam(key)) return null;
  return KNOWN[key.toLowerCase()] ?? { kind: "click", source: null };
}

export interface InspectedParam extends QueryParam {
  info: TrackerInfo | null;
}

export interface Inspection {
  input: string;
  url: ParsedUrl;
  params: InspectedParam[];
  tracking: number;
  /** The URL with the tracking parameters removed (unchanged when there are none). */
  cleaned: string;
}

export const MAX_URLS = 50;

/** Inspects each non-empty line that is a URL; other lines are counted as skipped. */
export function inspectUrls(text: string): { results: Inspection[]; skipped: number; truncated: boolean } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const results: Inspection[] = [];
  let skipped = 0;
  for (const line of lines) {
    if (results.length >= MAX_URLS) return { results, skipped, truncated: true };
    const url = parseUrl(line);
    if (!url) {
      skipped++;
      continue;
    }
    const params = url.params.map((p) => ({ ...p, info: trackerInfo(p.key) }));
    results.push({ input: line, url, params, tracking: params.filter((p) => p.info).length, cleaned: stripTracking(line, "tracking")!.url });
  }
  return { results, skipped, truncated: false };
}
