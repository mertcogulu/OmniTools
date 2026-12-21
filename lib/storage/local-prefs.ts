/**
 * Non-sensitive preferences kept in localStorage: theme, favorite tools and
 * recently used tools. Only tool slugs are stored — never file names or
 * contents (ARCHITECTURE.md). All access is defensive: storage can be disabled,
 * full, or contain tampered values.
 */
const KEYS = {
  favorites: "omnitools:favorites",
  recents: "omnitools:recents",
} as const;

const MAX_RECENTS = 8;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EVENT = "omnitools:prefs";

function readList(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string" && SLUG_RE.test(s)) : [];
  } catch {
    return [];
  }
}

function writeList(key: string, list: string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(list));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    // Storage unavailable (private mode, quota): preferences are best-effort.
  }
}

export function getFavorites(): string[] {
  return readList(KEYS.favorites);
}

export function toggleFavorite(slug: string): boolean {
  const list = getFavorites();
  const has = list.includes(slug);
  writeList(KEYS.favorites, has ? list.filter((s) => s !== slug) : [slug, ...list]);
  return !has;
}

export function getRecents(): string[] {
  return readList(KEYS.recents);
}

export function recordRecent(slug: string): void {
  if (!SLUG_RE.test(slug)) return;
  writeList(KEYS.recents, [slug, ...getRecents().filter((s) => s !== slug)].slice(0, MAX_RECENTS));
}

/** Subscribe to preference changes from this tab and other tabs. */
export function subscribePrefs(callback: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || Object.values(KEYS).includes(e.key as (typeof KEYS)[keyof typeof KEYS])) callback();
  };
  window.addEventListener(EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}
