import type { Locale } from "./config";

/**
 * Build an internal href. The site uses `trailingSlash: true` so every page is
 * exported as <path>/index.html and served without redirects on static hosts.
 */
export function localePath(locale: Locale, path = "/"): string {
  const clean = path.replace(/^\/+|\/+$/g, "");
  return clean ? `/${locale}/${clean}/` : `/${locale}/`;
}

export const routes = {
  home: (l: Locale) => localePath(l),
  allTools: (l: Locale) => localePath(l, "tools"),
  tool: (l: Locale, slug: string) => localePath(l, `tools/${slug}`),
  category: (l: Locale, id: string) => localePath(l, `categories/${id}`),
  roadmap: (l: Locale) => localePath(l, "roadmap"),
  about: (l: Locale) => localePath(l, "about"),
};

/** Replace the locale segment of a pathname, keeping the rest of the route. */
export function switchLocaleInPath(pathname: string, target: Locale): string {
  const parts = pathname.split("/");
  // parts[0] is "" (leading slash); parts[1] is the locale segment.
  if (parts.length > 1 && parts[1]) parts[1] = target;
  else return `/${target}/`;
  const out = parts.join("/");
  return out.endsWith("/") ? out : `${out}/`;
}
