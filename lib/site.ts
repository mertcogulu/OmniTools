/**
 * Public origin used for canonical URLs, hreflang and the sitemap.
 * The production domain is not decided yet (PROJECT.md: verify trademark and
 * domain first), so it comes from NEXT_PUBLIC_SITE_URL at build time.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/+$/, "");

export function absoluteUrl(path: string): string {
  return `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}
