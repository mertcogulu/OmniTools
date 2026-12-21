#!/usr/bin/env node
/**
 * Minimal static file server for the exported site in ./out — used for local
 * preview and end-to-end tests, so they exercise exactly what a static host
 * (CDN) would serve. No dependencies. Not intended for production hosting.
 *
 * Usage: node scripts/serve-static.mjs [port]   (default 3000, or $PORT)
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("../out", import.meta.url)));
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 3000);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
};

async function resolveFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]);
  } catch {
    return null;
  }
  const candidate = normalize(join(ROOT, decoded));
  if (candidate !== ROOT && !candidate.startsWith(ROOT + sep)) return null; // path traversal
  for (const p of [candidate, join(candidate, "index.html"), `${candidate}.html`]) {
    try {
      const s = await stat(p);
      if (s.isFile()) return p;
    } catch {
      /* try next */
    }
  }
  return null;
}

createServer(async (req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  const url = req.url ?? "/";
  // Mirror trailingSlash: true — /en/tools -> /en/tools/
  if (!extname(url.split("?")[0]) && !url.split("?")[0].endsWith("/")) {
    res.writeHead(308, { Location: url.replace(/^([^?]*)/, "$1/") }).end();
    return;
  }
  const file = await resolveFile(url);
  const status = file ? 200 : 404;
  const path = file ?? join(ROOT, "404.html");
  res.writeHead(status, {
    "Content-Type": TYPES[extname(path)] ?? "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Cache-Control": "no-cache",
  });
  if (req.method === "HEAD") return res.end();
  createReadStream(path).on("error", () => res.end()).pipe(res);
}).listen(PORT, () => console.log(`Serving ${ROOT} at http://localhost:${PORT}`));
