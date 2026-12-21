"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { getFavorites, getRecents, subscribePrefs } from "@/lib/storage/local-prefs";

interface ToolLink {
  slug: string;
  name: string;
  href: string;
}

const EMPTY = "[]";

/**
 * Favorites and recently used tools from localStorage. Renders nothing on the
 * server and nothing for first-time visitors.
 */
export function PersonalTools({ tools }: { tools: ToolLink[] }) {
  const { common } = useI18n();
  const favRaw = useSyncExternalStore(subscribePrefs, () => JSON.stringify(getFavorites()), () => EMPTY);
  const recRaw = useSyncExternalStore(subscribePrefs, () => JSON.stringify(getRecents()), () => EMPTY);

  const bySlug = new Map(tools.map((t) => [t.slug, t]));
  const pick = (raw: string) => (JSON.parse(raw) as string[]).map((s) => bySlug.get(s)).filter((t): t is ToolLink => Boolean(t));
  const favorites = pick(favRaw);
  const recents = pick(recRaw).filter((t) => !favorites.some((f) => f.slug === t.slug));

  if (!favorites.length && !recents.length) return null;

  const group = (title: string, list: ToolLink[]) =>
    list.length > 0 && (
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <ul className="mt-2 flex flex-wrap gap-2">
          {list.map((t) => (
            <li key={t.slug}>
              <Link href={t.href} className="btn btn-secondary min-h-9 py-1.5 text-sm">
                {t.name}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    );

  return (
    <section className="container-page mt-10" aria-label={common.favorites.title}>
      <div className="card flex flex-col gap-4 p-5 sm:flex-row sm:gap-10">
        {group(common.favorites.title, favorites)}
        {group(common.favorites.recent, recents)}
        <p className="text-muted text-xs sm:ml-auto sm:self-end">{common.favorites.storedLocally}</p>
      </div>
    </section>
  );
}
