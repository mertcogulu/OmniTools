import { describe, expect, it } from "vitest";
import { parseUserAgent } from "@/tools/web/user-agent";

const brief = (ua: string) => {
  const r = parseUserAgent(ua);
  return [r.browser && `${r.browser.name} ${r.browser.version}`.trim(), r.engine?.name, r.os && `${r.os.name} ${r.os.version}`.trim(), r.device.type, r.device.vendor, r.device.model, r.bot].map((x) => x ?? "").join(" | ");
};

describe("user agent parser", () => {
  it.each([
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", "Chrome 131.0.0.0 | Blink | Windows 10 or 11 | desktop |  |  | "],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86", "Microsoft Edge 131.0.2903.86 | Blink | Windows 10 or 11 | desktop |  |  | "],
    ["Mozilla/5.0 (Windows NT 6.1; Win64; x64; rv:115.0) Gecko/20100101 Firefox/115.0", "Firefox 115.0 | Gecko | Windows 7 | desktop |  |  | "],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15", "Safari 18.1 | WebKit | macOS 10.15.7 | desktop | Apple |  | "],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", "Safari 18.1 | WebKit | iOS 18.1 | mobile | Apple | iPhone | "],
    ["Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1", "Chrome 131.0.6778.73 | WebKit | iPadOS 17.5 | tablet | Apple | iPad | "],
    ["Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36", "Chrome 131.0.0.0 | Blink | Android 10 | mobile |  |  | "],
    ["Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36", "Samsung Internet 26.0 | Blink | Android 14 | mobile | Samsung | SM-S911B | "],
    ["Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A.230901.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118.0.0.0 Mobile Safari/537.36", "Android WebView 118.0.0.0 | Blink | Android 13 | mobile | Google | Pixel 7 | "],
    ["Mozilla/5.0 (Linux; Android 12; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "Chrome 120.0.0.0 | Blink | Android 12 | tablet | Samsung | SM-X200 | "],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0", "Opera 115.0.0.0 | Blink | Linux | desktop |  |  | "],
    ["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", "Chrome 131.0.0.0 | Blink | ChromeOS 14541.0.0 | desktop |  |  | "],
    ["Mozilla/5.0 (Windows NT 6.1; WOW64; Trident/7.0; rv:11.0) like Gecko", "Internet Explorer 11.0 | Trident | Windows 7 | desktop |  |  | "],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.102 Safari/537.36 Edge/18.19041", "Microsoft Edge (Legacy) 18.19041 | EdgeHTML | Windows 10 or 11 | desktop |  |  | "],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/120.0 Mobile/15E148 Safari/605.1.15", "Firefox 120.0 | WebKit | iOS 17.0 | mobile | Apple | iPhone | "],
    ["Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0", "Firefox 132.0 | Gecko | Android 14 | mobile |  |  | "],
    ["Mozilla/5.0 (PlayStation 5 3.11) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.4 Safari/605.1.15", "Safari 15.4 | WebKit | PlayStation 3.11 | console | Sony | PlayStation 5 | "],
    ["Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) 76.0.3809.146/6.0 TV Safari/537.36", " | WebKit | Tizen 6.0 | tv | Samsung |  | "],
    ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", " |  |  | bot |  |  | Googlebot"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)", " | WebKit |  | bot |  |  | OpenAI crawler"],
    ["curl/8.7.1", " |  |  | bot |  |  | curl"],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36", "Chrome 131.0.0.0 | Blink | Linux | bot |  |  | Headless Chrome"],
  ])("%s", (ua, want) => {
    expect(brief(ua)).toBe(want);
  });

  it("explains what browsers hide", () => {
    expect(parseUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36").notes).toEqual(["reduced", "windows_11_hidden"]);
    expect(parseUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15").notes).toEqual(["mac_frozen", "ipad_as_mac"]);
    expect(parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/120.0 Mobile/15E148 Safari/605.1.15").notes).toEqual(["ios_webkit"]);
    expect(parseUserAgent("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36").notes).toEqual(["reduced", "android_model_hidden"]);
    expect(parseUserAgent("").browser).toBeNull();
  });
});
