/**
 * Content Security Policy for the static site, delivered as a <meta> tag
 * (static hosting has no server to send headers; public/_headers repeats it for
 * hosts that support header files, adding frame-ancestors which meta can't set).
 *
 * The key privacy guarantee is `connect-src 'self'`: page and worker code can
 * only make network requests to this site's own origin, so a local tool cannot
 * send file data to any third party even if a dependency tried to.
 *
 * 'unsafe-inline' for scripts is required by Next.js static export (inline
 * hydration payloads, no per-request nonces). Hash-based script-src is a
 * tracked hardening task (docs/DECISIONS.md, D-007).
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-src 'none'",
  "manifest-src 'self'",
].join("; ");

export const IS_PRODUCTION_BUILD = process.env.NODE_ENV === "production";
