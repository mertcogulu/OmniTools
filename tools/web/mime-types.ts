/**
 * Media types (MIME types) that browsers and servers commonly use, with the
 * file extensions they are served for. Types under the "x-" subtype prefix are
 * not in the IANA standards tree (RFC 6838, RFC 6648); the page says so and
 * points to the IANA Media Types registry for registration status.
 * Names live in the message files so each language has its own.
 */
export type MimeGroup = "text" | "image" | "audio" | "video" | "font" | "model" | "application" | "multipart" | "message";

export interface MimeType {
  type: string;
  extensions: string[];
}

export const MIME_TYPES: MimeType[] = [
  { type: "text/plain", extensions: ["txt", "text", "log", "conf"] },
  { type: "text/html", extensions: ["html", "htm"] },
  { type: "text/css", extensions: ["css"] },
  { type: "text/javascript", extensions: ["js", "mjs", "cjs"] },
  { type: "text/csv", extensions: ["csv"] },
  { type: "text/tab-separated-values", extensions: ["tsv"] },
  { type: "text/markdown", extensions: ["md", "markdown"] },
  { type: "text/calendar", extensions: ["ics", "ifb"] },
  { type: "text/vcard", extensions: ["vcf", "vcard"] },
  { type: "text/vtt", extensions: ["vtt"] },
  { type: "application/json", extensions: ["json", "map"] },
  { type: "application/ld+json", extensions: ["jsonld"] },
  { type: "application/manifest+json", extensions: ["webmanifest"] },
  { type: "application/geo+json", extensions: ["geojson"] },
  { type: "application/x-ndjson", extensions: ["ndjson", "jsonl"] },
  { type: "application/xml", extensions: ["xml", "xsd"] },
  { type: "application/xhtml+xml", extensions: ["xhtml", "xht"] },
  { type: "application/rss+xml", extensions: ["rss"] },
  { type: "application/atom+xml", extensions: ["atom"] },
  { type: "application/yaml", extensions: ["yaml", "yml"] },
  { type: "application/sql", extensions: ["sql"] },
  { type: "application/rtf", extensions: ["rtf"] },
  { type: "application/pdf", extensions: ["pdf"] },
  { type: "application/epub+zip", extensions: ["epub"] },
  { type: "application/msword", extensions: ["doc"] },
  { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", extensions: ["docx"] },
  { type: "application/vnd.ms-excel", extensions: ["xls"] },
  { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extensions: ["xlsx"] },
  { type: "application/vnd.ms-powerpoint", extensions: ["ppt"] },
  { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation", extensions: ["pptx"] },
  { type: "application/vnd.oasis.opendocument.text", extensions: ["odt"] },
  { type: "application/vnd.oasis.opendocument.spreadsheet", extensions: ["ods"] },
  { type: "application/vnd.oasis.opendocument.presentation", extensions: ["odp"] },
  { type: "application/zip", extensions: ["zip"] },
  { type: "application/gzip", extensions: ["gz", "tgz"] },
  { type: "application/x-tar", extensions: ["tar"] },
  { type: "application/x-7z-compressed", extensions: ["7z"] },
  { type: "application/vnd.rar", extensions: ["rar"] },
  { type: "application/x-bzip2", extensions: ["bz2"] },
  { type: "application/x-xz", extensions: ["xz"] },
  { type: "application/zstd", extensions: ["zst"] },
  { type: "application/java-archive", extensions: ["jar"] },
  { type: "application/vnd.android.package-archive", extensions: ["apk"] },
  { type: "application/x-iso9660-image", extensions: ["iso"] },
  { type: "application/x-apple-diskimage", extensions: ["dmg"] },
  { type: "application/vnd.microsoft.portable-executable", extensions: ["exe", "dll"] },
  { type: "application/x-sh", extensions: ["sh"] },
  { type: "application/wasm", extensions: ["wasm"] },
  { type: "application/octet-stream", extensions: ["bin"] },
  { type: "application/vnd.sqlite3", extensions: ["sqlite", "sqlite3"] },
  { type: "application/vnd.apple.mpegurl", extensions: ["m3u8"] },
  { type: "application/dash+xml", extensions: ["mpd"] },
  { type: "application/pkix-cert", extensions: ["cer", "crt"] },
  { type: "application/pgp-signature", extensions: ["sig"] },
  { type: "application/vnd.ms-fontobject", extensions: ["eot"] },
  { type: "application/x-www-form-urlencoded", extensions: [] },
  { type: "multipart/form-data", extensions: [] },
  { type: "multipart/byteranges", extensions: [] },
  { type: "message/rfc822", extensions: ["eml"] },
  { type: "image/png", extensions: ["png"] },
  { type: "image/apng", extensions: ["apng"] },
  { type: "image/jpeg", extensions: ["jpg", "jpeg", "jpe", "jfif"] },
  { type: "image/gif", extensions: ["gif"] },
  { type: "image/webp", extensions: ["webp"] },
  { type: "image/avif", extensions: ["avif"] },
  { type: "image/svg+xml", extensions: ["svg"] },
  { type: "image/bmp", extensions: ["bmp"] },
  { type: "image/tiff", extensions: ["tif", "tiff"] },
  { type: "image/vnd.microsoft.icon", extensions: ["ico"] },
  { type: "image/heic", extensions: ["heic"] },
  { type: "image/heif", extensions: ["heif"] },
  { type: "image/jxl", extensions: ["jxl"] },
  { type: "audio/mpeg", extensions: ["mp3"] },
  { type: "audio/aac", extensions: ["aac"] },
  { type: "audio/mp4", extensions: ["m4a"] },
  { type: "audio/ogg", extensions: ["ogg", "oga"] },
  { type: "audio/opus", extensions: ["opus"] },
  { type: "audio/wav", extensions: ["wav"] },
  { type: "audio/flac", extensions: ["flac"] },
  { type: "audio/webm", extensions: ["weba"] },
  { type: "audio/aiff", extensions: ["aif", "aiff"] },
  { type: "audio/midi", extensions: ["mid", "midi"] },
  { type: "video/mp4", extensions: ["mp4", "m4v"] },
  { type: "video/webm", extensions: ["webm"] },
  { type: "video/ogg", extensions: ["ogv"] },
  { type: "video/quicktime", extensions: ["mov"] },
  { type: "video/x-msvideo", extensions: ["avi"] },
  { type: "video/matroska", extensions: ["mkv"] },
  { type: "video/mpeg", extensions: ["mpeg", "mpg"] },
  { type: "video/mp2t", extensions: ["ts"] },
  { type: "video/3gpp", extensions: ["3gp"] },
  { type: "font/woff2", extensions: ["woff2"] },
  { type: "font/woff", extensions: ["woff"] },
  { type: "font/ttf", extensions: ["ttf"] },
  { type: "font/otf", extensions: ["otf"] },
  { type: "font/collection", extensions: ["ttc"] },
  { type: "model/gltf+json", extensions: ["gltf"] },
  { type: "model/gltf-binary", extensions: ["glb"] },
  { type: "model/stl", extensions: ["stl"] },
  { type: "model/obj", extensions: ["obj"] },
];

export const MIME_GROUPS: MimeGroup[] = ["text", "image", "audio", "video", "font", "model", "application", "multipart", "message"];

export const groupOf = (type: string) => type.slice(0, type.indexOf("/")) as MimeGroup;

/** True for "x-" subtypes, which are outside the IANA standards tree. */
export const isUnregistered = (type: string) => type.slice(type.indexOf("/") + 1).startsWith("x-");

/**
 * A search query as an extension, if it looks like one: ".PNG", "png" or a
 * file name like "My photo.final.JPG" give "png"/"jpg". Types ("image/png") give null.
 */
export function extensionOf(query: string): string | null {
  const q = query.trim().toLowerCase();
  if (!q || q.includes("/")) return null;
  const dot = q.lastIndexOf(".");
  // File names may contain spaces ("Quarterly Report.docx"); bare words may not.
  if (dot < 0 && /\s/.test(q)) return null;
  const ext = dot >= 0 ? q.slice(dot + 1) : q;
  return /^[a-z0-9]+$/.test(ext) ? ext : null;
}

/**
 * Filter by group and query. A query that is an exact extension puts the
 * types served for it first; otherwise it matches the type, an extension
 * prefix or the localized name.
 */
export function filterMimeTypes(list: MimeType[], query: string, group: MimeGroup | null, nameOf: (type: string) => string): MimeType[] {
  const inGroup = group ? list.filter((m) => groupOf(m.type) === group) : list;
  const q = query.trim().toLowerCase();
  if (!q) return inGroup;
  const ext = extensionOf(q);
  const exact = ext ? inGroup.filter((m) => m.extensions.includes(ext)) : [];
  const words = q.split(/\s+/).filter(Boolean);
  const rest = inGroup.filter((m) => {
    if (exact.includes(m)) return false;
    const hay = `${m.type} ${m.extensions.map((e) => `.${e}`).join(" ")} ${nameOf(m.type)}`.toLowerCase();
    if (ext && m.extensions.some((e) => e.startsWith(ext))) return true;
    return words.every((w) => hay.includes(w.replace(/^\*?\./, ".")));
  });
  return [...exact, ...rest];
}
