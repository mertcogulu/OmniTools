/**
 * HTTP status codes from the IANA HTTP Status Code Registry, with the reason
 * phrases and defining documents as registered (RFC 9110 for the core set).
 * Descriptions live in the message files so each language has its own.
 */
export type StatusClass = 1 | 2 | 3 | 4 | 5;

export interface HttpStatus {
  code: number;
  phrase: string;
  spec: string;
  /** Heuristically cacheable by default (RFC 9110 §15.1). */
  cacheable?: boolean;
  /** Deprecated, obsoleted or reserved: shown with a note, not for new use. */
  retired?: boolean;
}

export const HTTP_STATUSES: HttpStatus[] = [
  { code: 100, phrase: "Continue", spec: "RFC 9110" },
  { code: 101, phrase: "Switching Protocols", spec: "RFC 9110" },
  { code: 102, phrase: "Processing", spec: "RFC 2518", retired: true },
  { code: 103, phrase: "Early Hints", spec: "RFC 8297" },
  { code: 200, phrase: "OK", spec: "RFC 9110", cacheable: true },
  { code: 201, phrase: "Created", spec: "RFC 9110" },
  { code: 202, phrase: "Accepted", spec: "RFC 9110" },
  { code: 203, phrase: "Non-Authoritative Information", spec: "RFC 9110", cacheable: true },
  { code: 204, phrase: "No Content", spec: "RFC 9110", cacheable: true },
  { code: 205, phrase: "Reset Content", spec: "RFC 9110" },
  { code: 206, phrase: "Partial Content", spec: "RFC 9110", cacheable: true },
  { code: 207, phrase: "Multi-Status", spec: "RFC 4918" },
  { code: 208, phrase: "Already Reported", spec: "RFC 5842" },
  { code: 226, phrase: "IM Used", spec: "RFC 3229" },
  { code: 300, phrase: "Multiple Choices", spec: "RFC 9110", cacheable: true },
  { code: 301, phrase: "Moved Permanently", spec: "RFC 9110", cacheable: true },
  { code: 302, phrase: "Found", spec: "RFC 9110" },
  { code: 303, phrase: "See Other", spec: "RFC 9110" },
  { code: 304, phrase: "Not Modified", spec: "RFC 9110" },
  { code: 305, phrase: "Use Proxy", spec: "RFC 9110", retired: true },
  { code: 307, phrase: "Temporary Redirect", spec: "RFC 9110" },
  { code: 308, phrase: "Permanent Redirect", spec: "RFC 9110", cacheable: true },
  { code: 400, phrase: "Bad Request", spec: "RFC 9110" },
  { code: 401, phrase: "Unauthorized", spec: "RFC 9110" },
  { code: 402, phrase: "Payment Required", spec: "RFC 9110" },
  { code: 403, phrase: "Forbidden", spec: "RFC 9110" },
  { code: 404, phrase: "Not Found", spec: "RFC 9110", cacheable: true },
  { code: 405, phrase: "Method Not Allowed", spec: "RFC 9110", cacheable: true },
  { code: 406, phrase: "Not Acceptable", spec: "RFC 9110" },
  { code: 407, phrase: "Proxy Authentication Required", spec: "RFC 9110" },
  { code: 408, phrase: "Request Timeout", spec: "RFC 9110" },
  { code: 409, phrase: "Conflict", spec: "RFC 9110" },
  { code: 410, phrase: "Gone", spec: "RFC 9110", cacheable: true },
  { code: 411, phrase: "Length Required", spec: "RFC 9110" },
  { code: 412, phrase: "Precondition Failed", spec: "RFC 9110" },
  { code: 413, phrase: "Content Too Large", spec: "RFC 9110" },
  { code: 414, phrase: "URI Too Long", spec: "RFC 9110", cacheable: true },
  { code: 415, phrase: "Unsupported Media Type", spec: "RFC 9110" },
  { code: 416, phrase: "Range Not Satisfiable", spec: "RFC 9110" },
  { code: 417, phrase: "Expectation Failed", spec: "RFC 9110" },
  { code: 418, phrase: "(Unused)", spec: "RFC 9110", retired: true },
  { code: 421, phrase: "Misdirected Request", spec: "RFC 9110" },
  { code: 422, phrase: "Unprocessable Content", spec: "RFC 9110" },
  { code: 423, phrase: "Locked", spec: "RFC 4918" },
  { code: 424, phrase: "Failed Dependency", spec: "RFC 4918" },
  { code: 425, phrase: "Too Early", spec: "RFC 8470" },
  { code: 426, phrase: "Upgrade Required", spec: "RFC 9110" },
  { code: 428, phrase: "Precondition Required", spec: "RFC 6585" },
  { code: 429, phrase: "Too Many Requests", spec: "RFC 6585" },
  { code: 431, phrase: "Request Header Fields Too Large", spec: "RFC 6585" },
  { code: 451, phrase: "Unavailable For Legal Reasons", spec: "RFC 7725" },
  { code: 500, phrase: "Internal Server Error", spec: "RFC 9110" },
  { code: 501, phrase: "Not Implemented", spec: "RFC 9110", cacheable: true },
  { code: 502, phrase: "Bad Gateway", spec: "RFC 9110" },
  { code: 503, phrase: "Service Unavailable", spec: "RFC 9110" },
  { code: 504, phrase: "Gateway Timeout", spec: "RFC 9110" },
  { code: 505, phrase: "HTTP Version Not Supported", spec: "RFC 9110" },
  { code: 506, phrase: "Variant Also Negotiates", spec: "RFC 2295" },
  { code: 507, phrase: "Insufficient Storage", spec: "RFC 4918" },
  { code: 508, phrase: "Loop Detected", spec: "RFC 5842" },
  { code: 510, phrase: "Not Extended", spec: "RFC 2774", retired: true },
  { code: 511, phrase: "Network Authentication Required", spec: "RFC 6585" },
];

export const classOf = (code: number) => Math.floor(code / 100) as StatusClass;

const fold = (s: string) =>
  s
    .toLocaleLowerCase("en")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i");

/**
 * Filter by class and a query. A number matches codes that start with it
 * ("40" → 400–409, "4xx" → the class); words must all appear in the phrase or
 * the description.
 */
export function filterStatuses(list: HttpStatus[], query: string, cls: StatusClass | null, describe: (code: number) => string): HttpStatus[] {
  const q = fold(query.trim());
  const xx = /^([1-5])xx$/.exec(q);
  return list.filter((s) => {
    if (cls && classOf(s.code) !== cls) return false;
    if (!q) return true;
    if (xx) return classOf(s.code) === Number(xx[1]);
    if (/^\d+$/.test(q)) return String(s.code).startsWith(q);
    const hay = fold(`${s.code} ${s.phrase} ${describe(s.code)}`);
    return q.split(/\s+/).every((w) => hay.includes(w));
  });
}
