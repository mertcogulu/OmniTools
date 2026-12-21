/**
 * In-memory hand-off of files between pages during client-side navigation
 * (e.g. the home page's universal drop → a tool page). Files stay in this tab's
 * memory only; nothing is persisted or put in the URL. A full page load clears it.
 */
let pending: { slug: string; files: File[] } | null = null;

export function handOffFiles(slug: string, files: File[]): void {
  pending = { slug, files };
}

export function takeHandedOffFiles(slug: string): File[] {
  if (!pending || pending.slug !== slug) return [];
  const files = pending.files;
  pending = null;
  return files;
}
