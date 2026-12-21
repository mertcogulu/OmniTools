/**
 * Brand identity (docs/DECISIONS.md, D-013). The name is the same in every
 * language; the localized catalogs repeat it as `meta.siteName`, and a unit
 * test keeps them in sync with this constant.
 */
export const BRAND_NAME = "Tulyra";

/**
 * How the logo writes the name. Rendered by styling BRAND_NAME in uppercase,
 * so screen readers say "Tulyra" instead of spelling out capital letters.
 */
export const BRAND_WORDMARK = "TULYRA";

/**
 * Intended production domain. NOT registered or verified yet: never use it for
 * canonical URLs, the sitemap or links. Those come from NEXT_PUBLIC_SITE_URL
 * (lib/site.ts) and only point at tulyra.com once the owner confirms the domain.
 */
export const INTENDED_DOMAIN = "tulyra.com";
