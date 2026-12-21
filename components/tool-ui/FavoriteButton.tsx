"use client";

import { Star } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { getFavorites, subscribePrefs, toggleFavorite } from "@/lib/storage/local-prefs";

export function FavoriteButton({ slug }: { slug: string }) {
  const { common } = useI18n();
  const isFav = useSyncExternalStore(
    subscribePrefs,
    () => getFavorites().includes(slug),
    () => false,
  );
  const label = isFav ? common.favorites.remove : common.favorites.add;
  return (
    <button
      type="button"
      className="btn btn-secondary btn-icon"
      aria-pressed={isFav}
      aria-label={label}
      title={label}
      onClick={() => toggleFavorite(slug)}
    >
      <Star size={20} aria-hidden="true" className={isFav ? "fill-current text-warning" : ""} />
    </button>
  );
}
