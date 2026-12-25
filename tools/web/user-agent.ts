/**
 * User agent parser (own rules, unit-tested): browser, rendering engine, operating system, device
 * type and model, and known bots, from a User-Agent string. Notes where browsers freeze or reduce
 * what they report (Chrome's reduced UA, macOS 10.15.7, Windows 10 for Windows 11, iPadOS as Mac).
 */

export type DeviceType = "desktop" | "mobile" | "tablet" | "tv" | "console" | "wearable" | "bot" | "unknown";

export interface NameVersion {
  name: string;
  version: string;
}

export type UaNote = "reduced" | "mac_frozen" | "windows_11_hidden" | "ipad_as_mac" | "ios_webkit" | "android_model_hidden";

export interface UaResult {
  browser: NameVersion | null;
  engine: NameVersion | null;
  os: NameVersion | null;
  device: { type: DeviceType; vendor: string; model: string };
  bot: string | null;
  notes: UaNote[];
}

const BOTS: [RegExp, string][] = [
  [/Googlebot(?:-[A-Za-z]+)?/, "Googlebot"],
  [/AdsBot-Google|Mediapartners-Google|APIs-Google|Google-InspectionTool|GoogleOther/, "Google crawler"],
  [/bingbot|BingPreview|msnbot/i, "Bingbot"],
  [/DuckDuckBot|DuckAssistBot/, "DuckDuckBot"],
  [/YandexBot|YandexImages|YandexMobileBot/, "YandexBot"],
  [/Baiduspider/, "Baiduspider"],
  [/Applebot/, "Applebot"],
  [/facebookexternalhit|Facebot|meta-externalagent/, "Facebook crawler"],
  [/Twitterbot/, "Twitterbot"],
  [/LinkedInBot/, "LinkedInBot"],
  [/Slackbot|Slack-ImgProxy/, "Slackbot"],
  [/Discordbot/, "Discordbot"],
  [/TelegramBot/, "TelegramBot"],
  [/WhatsApp\//, "WhatsApp link preview"],
  [/GPTBot|ChatGPT-User|OAI-SearchBot/, "OpenAI crawler"],
  [/ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai/, "Anthropic crawler"],
  [/PerplexityBot|Perplexity-User/, "PerplexityBot"],
  [/CCBot/, "Common Crawl"],
  [/AhrefsBot/, "AhrefsBot"],
  [/SemrushBot/, "SemrushBot"],
  [/MJ12bot/, "MJ12bot"],
  [/PetalBot/, "PetalBot"],
  [/Bytespider/, "Bytespider"],
  [/HeadlessChrome/, "Headless Chrome"],
  [/Chrome-Lighthouse|Lighthouse/, "Lighthouse"],
  [/^curl\//, "curl"],
  [/^Wget\//, "Wget"],
  [/python-requests|aiohttp|Python-urllib|httpx/, "Python HTTP client"],
  [/^Go-http-client/, "Go HTTP client"],
  [/okhttp/, "OkHttp"],
  [/^Java\//, "Java HTTP client"],
  [/node-fetch|undici|axios/, "Node.js HTTP client"],
  [/PostmanRuntime/, "Postman"],
  [/\b(?:bot|crawler|spider|crawling|scraper)\b/i, "Bot"],
];

const v = (s: string | undefined) => (s ?? "").replace(/_/g, ".");
const first = (ua: string, re: RegExp) => re.exec(ua)?.[1];

function browserOf(ua: string): NameVersion | null {
  const rules: [RegExp, string][] = [
    [/EdgiOS\/([\d.]+)/, "Microsoft Edge"],
    [/EdgA\/([\d.]+)/, "Microsoft Edge"],
    [/Edg\/([\d.]+)/, "Microsoft Edge"],
    [/Edge\/([\d.]+)/, "Microsoft Edge (Legacy)"],
    [/OPiOS\/([\d.]+)/, "Opera"],
    [/OPR\/([\d.]+)/, "Opera"],
    [/Opera Mini\/([\d.]+)/, "Opera Mini"],
    [/Opera\/.*Version\/([\d.]+)/, "Opera"],
    [/Vivaldi\/([\d.]+)/, "Vivaldi"],
    [/YaBrowser\/([\d.]+)/, "Yandex Browser"],
    [/SamsungBrowser\/([\d.]+)/, "Samsung Internet"],
    [/UCBrowser\/([\d.]+)/, "UC Browser"],
    [/DuckDuckGo\/([\d.]+)/, "DuckDuckGo"],
    [/Whale\/([\d.]+)/, "Naver Whale"],
    [/MiuiBrowser\/([\d.]+)/, "Mi Browser"],
    [/HuaweiBrowser\/([\d.]+)/, "Huawei Browser"],
    [/FBAV\/([\d.]+)/, "Facebook in-app browser"],
    [/Instagram ([\d.]+)/, "Instagram in-app browser"],
    [/FxiOS\/([\d.]+)/, "Firefox"],
    [/Firefox\/([\d.]+)/, "Firefox"],
    [/CriOS\/([\d.]+)/, "Chrome"],
    [/Chromium\/([\d.]+)/, "Chromium"],
  ];
  for (const [re, name] of rules) {
    const m = re.exec(ua);
    if (m) return { name, version: m[1]! };
  }
  const chrome = first(ua, /Chrome\/([\d.]+)/);
  if (chrome) return { name: /; wv\)/.test(ua) ? "Android WebView" : "Chrome", version: chrome };
  const ie = first(ua, /MSIE ([\d.]+)/) ?? first(ua, /Trident\/.*rv:([\d.]+)/);
  if (ie) return { name: "Internet Explorer", version: ie };
  if (/Safari\//.test(ua) && /Version\/([\d.]+)/.test(ua)) return { name: "Safari", version: first(ua, /Version\/([\d.]+)/)! };
  if (/(iPhone|iPad|iPod).*AppleWebKit/.test(ua)) return { name: "iOS WebView", version: "" };
  if (/Android/.test(ua) && /Version\/([\d.]+)/.test(ua)) return { name: "Android Browser", version: first(ua, /Version\/([\d.]+)/)! };
  return null;
}

function osOf(ua: string): NameVersion | null {
  const win = first(ua, /Windows NT ([\d.]+)/);
  if (win) {
    const names: Record<string, string> = { "10.0": "10 or 11", "6.3": "8.1", "6.2": "8", "6.1": "7", "6.0": "Vista", "5.2": "XP x64", "5.1": "XP" };
    return { name: "Windows", version: names[win] ?? win };
  }
  if (/Windows Phone/.test(ua)) return { name: "Windows Phone", version: first(ua, /Windows Phone(?: OS)? ([\d.]+)/) ?? "" };
  const ios = /\((iPhone|iPad|iPod)[^)]*?OS (\d+[_\d]*)/.exec(ua);
  if (ios) return { name: ios[1] === "iPad" && Number(ios[2]!.split("_")[0]) >= 13 ? "iPadOS" : "iOS", version: v(ios[2]) };
  if (/HarmonyOS/.test(ua)) return { name: "HarmonyOS", version: first(ua, /HarmonyOS[ /]?([\d.]+)/) ?? "" };
  const android = first(ua, /Android[ /]?([\d.]+)/);
  if (android !== undefined || /Android/.test(ua)) return { name: "Android", version: android ?? "" };
  if (/CrOS/.test(ua)) return { name: "ChromeOS", version: first(ua, /CrOS \S+ ([\d.]+)/) ?? "" };
  const mac = first(ua, /Mac OS X (\d+[_.\d]*)/);
  if (mac !== undefined || /Macintosh/.test(ua)) return { name: "macOS", version: v(mac) };
  if (/KAIOS/i.test(ua)) return { name: "KaiOS", version: first(ua, /KAIOS\/([\d.]+)/i) ?? "" };
  if (/Tizen/.test(ua)) return { name: "Tizen", version: first(ua, /Tizen ([\d.]+)/) ?? "" };
  if (/Web0S|webOS/.test(ua)) return { name: "webOS", version: "" };
  if (/PlayStation/.test(ua)) return { name: "PlayStation", version: first(ua, /PlayStation (?:\d|Vita|Portable)\w*[ /]([\d.]+)/) ?? "" };
  if (/Xbox/.test(ua)) return { name: "Xbox", version: "" };
  if (/Nintendo/.test(ua)) return { name: "Nintendo", version: "" };
  if (/Ubuntu/.test(ua)) return { name: "Ubuntu", version: first(ua, /Ubuntu\/([\d.]+)/) ?? "" };
  if (/Fedora/.test(ua)) return { name: "Fedora", version: "" };
  if (/FreeBSD/.test(ua)) return { name: "FreeBSD", version: "" };
  if (/Linux|X11/.test(ua)) return { name: "Linux", version: "" };
  return null;
}

function engineOf(ua: string, browser: NameVersion | null, os: NameVersion | null): NameVersion | null {
  if (os && (os.name === "iOS" || os.name === "iPadOS")) return { name: "WebKit", version: first(ua, /AppleWebKit\/([\d.]+)/) ?? "" };
  if (browser?.name === "Microsoft Edge (Legacy)") return { name: "EdgeHTML", version: browser.version };
  const trident = first(ua, /Trident\/([\d.]+)/);
  if (trident || browser?.name === "Internet Explorer") return { name: "Trident", version: trident ?? "" };
  if (/Presto\/([\d.]+)/.test(ua)) return { name: "Presto", version: first(ua, /Presto\/([\d.]+)/)! };
  if (/Gecko\/\d/.test(ua) && /rv:([\d.]+)/.test(ua)) return { name: "Gecko", version: first(ua, /rv:([\d.]+)/)! };
  const chrome = first(ua, /Chrome\/([\d.]+)/);
  if (chrome && Number(chrome.split(".")[0]) >= 28) return { name: "Blink", version: chrome };
  const webkit = first(ua, /AppleWebKit\/([\d.]+)/);
  if (webkit) return { name: "WebKit", version: webkit };
  return null;
}

function deviceOf(ua: string, os: NameVersion | null, bot: string | null): UaResult["device"] {
  if (bot) return { type: "bot", vendor: "", model: "" };
  const apple = /\((iPhone|iPad|iPod)/.exec(ua)?.[1];
  if (apple) return { type: apple === "iPad" ? "tablet" : "mobile", vendor: "Apple", model: apple };
  if (/Apple ?TV|AppleTV/.test(ua)) return { type: "tv", vendor: "Apple", model: "Apple TV" };
  if (/SmartTV|SMART-TV|HbbTV|BRAVIA|CrKey|AFT[A-Z]|Roku|Web0S|webOS|Tizen.*TV|\bTV\b/.test(ua)) return { type: "tv", vendor: /SAMSUNG|Tizen/i.test(ua) ? "Samsung" : /LG|Web0S|webOS/.test(ua) ? "LG" : /CrKey/.test(ua) ? "Google" : /AFT[A-Z]/.test(ua) ? "Amazon" : "", model: "" };
  if (/PlayStation|Xbox|Nintendo/.test(ua)) return { type: "console", vendor: /PlayStation/.test(ua) ? "Sony" : /Xbox/.test(ua) ? "Microsoft" : "Nintendo", model: first(ua, /(PlayStation \w+|Xbox(?: One| Series [XS])?|Nintendo \w+)/) ?? "" };
  if (/Watch|wearable/i.test(ua) && os?.name !== "Windows") return { type: "wearable", vendor: "", model: "" };
  if (os?.name === "Android" || os?.name === "HarmonyOS") {
    // "Android 14; Pixel 8 Build/…" or "Android 14; SM-S911B)".
    const model = (/Android[^;)]*;\s*(?:[a-z]{2}[-_][a-zA-Z]{2};\s*)?([^;)]+?)(?:\s+Build\/[^;)]*)?(?:;\s*wv)?\)/.exec(ua)?.[1] ?? "").trim();
    const clean = model === "K" || /^(Linux|U|wv|Mobile)$/i.test(model) ? "" : model;
    const vendor = /^SM-|^GT-|SAMSUNG|Galaxy/i.test(clean) ? "Samsung" : /^Pixel/.test(clean) ? "Google" : /^(Redmi|Mi |M\d{4}|2\d{3}[A-Z0-9]{4,})/.test(clean) ? "Xiaomi" : /^(CPH|OPPO)/.test(clean) ? "OPPO" : /^(RMX|realme)/i.test(clean) ? "realme" : /ONEPLUS/i.test(clean) ? "OnePlus" : /HUAWEI|^[A-Z]{3}-[A-Z]{1,2}\d{2}/.test(clean) ? "Huawei" : /^moto|Motorola/i.test(clean) ? "Motorola" : /^(V\d{4}|vivo)/i.test(clean) ? "vivo" : /Nokia/i.test(clean) ? "Nokia" : "";
    return { type: /Mobile/.test(ua) ? "mobile" : "tablet", vendor, model: clean };
  }
  if (/Windows Phone|Mobile|Opera Mini|KAIOS/i.test(ua)) return { type: "mobile", vendor: "", model: "" };
  if (/Tablet/.test(ua)) return { type: "tablet", vendor: "", model: "" };
  if (os && ["Windows", "macOS", "Linux", "ChromeOS", "Ubuntu", "Fedora", "FreeBSD"].includes(os.name)) return { type: "desktop", vendor: os.name === "macOS" ? "Apple" : "", model: "" };
  return { type: "unknown", vendor: "", model: "" };
}

export function parseUserAgent(input: string): UaResult {
  const ua = input.trim().slice(0, 2000);
  const bot = BOTS.find(([re]) => re.test(ua))?.[1] ?? null;
  const browser = browserOf(ua);
  const os = osOf(ua);
  const engine = engineOf(ua, browser, os);
  const device = deviceOf(ua, os, bot);
  const notes: UaNote[] = [];
  // Chrome 101+ reduced UA: minor versions zeroed, fixed platform strings.
  if (/Chrome\/\d+\.0\.0\.0/.test(ua)) notes.push("reduced");
  if (os?.name === "macOS" && os.version === "10.15.7") notes.push("mac_frozen");
  if (os?.name === "Windows" && os.version === "10 or 11") notes.push("windows_11_hidden");
  if (os?.name === "macOS" && /Version\/1[3-9]|Version\/[2-9]\d/.test(ua) && /Safari\//.test(ua) && !/Chrome|Firefox/.test(ua)) notes.push("ipad_as_mac");
  if ((os?.name === "iOS" || os?.name === "iPadOS") && browser && !["Safari", "iOS WebView"].includes(browser.name)) notes.push("ios_webkit");
  if (os?.name === "Android" && /Android 10; K\)/.test(ua)) notes.push("android_model_hidden");
  return { browser, engine, os, device, bot, notes };
}
