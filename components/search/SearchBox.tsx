"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, plural } from "@/lib/i18n/format";
import { routes } from "@/lib/i18n/paths";
import { searchItems, type SearchItem } from "@/lib/search/search";

interface Props {
  items: SearchItem[];
  autoFocus?: boolean;
  size?: "md" | "lg";
  onNavigate?: () => void;
}

/**
 * Accessible combobox (WAI-ARIA 1.2 pattern) over released tools and
 * categories. Runs entirely client-side on a prebuilt index — queries are never
 * sent anywhere and never placed in the URL.
 */
export function SearchBox({ items, autoFocus, size = "md", onNavigate }: Props) {
  const { locale, common } = useI18n();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const statusId = useId();

  const results = useMemo(() => searchItems(items, query), [items, query]);
  const open = query.trim().length > 0;
  const activeIndex = Math.min(active, Math.max(results.length - 1, 0));

  function go(item: SearchItem) {
    onNavigate?.();
    router.push(item.href);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!open || results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((activeIndex + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((activeIndex - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(results[activeIndex]);
    }
  }

  const optionId = (i: number) => `${listId}-opt-${i}`;
  const big = size === "lg";

  return (
    <div className="relative w-full">
      <label htmlFor={`${listId}-input`} className="sr-only">
        {common.search.label}
      </label>
      <div className="relative">
        <Search
          aria-hidden="true"
          size={big ? 22 : 18}
          className={`text-muted pointer-events-none absolute top-1/2 -translate-y-1/2 ${big ? "left-4" : "left-3"}`}
        />
        <input
          id={`${listId}-input`}
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && results.length ? optionId(activeIndex) : undefined}
          aria-describedby={statusId}
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={query}
          placeholder={common.search.placeholder}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className={`input ${big ? "min-h-14 rounded-xl pl-12 text-lg" : "pl-10"}`}
        />
      </div>

      <p id={statusId} className="sr-only" aria-live="polite">
        {open ? plural(locale, results.length, common.search.results) : ""}
      </p>

      {open && (
        <div className="card mt-2 overflow-hidden text-left">
          {results.length > 0 ? (
            <ul id={listId} role="listbox" aria-label={common.search.label} className="max-h-[60vh] overflow-y-auto py-1">
              {results.map((item, i) => (
                <li
                  key={`${item.kind}-${item.id}`}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === activeIndex}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => go(item)}
                  className={`flex cursor-pointer flex-col gap-0.5 px-4 py-2.5 ${i === activeIndex ? "bg-accent-soft" : ""}`}
                >
                  <span className="flex items-center gap-2 font-semibold">
                    {item.title}
                    <span className="text-muted text-xs font-medium uppercase tracking-wide">
                      {item.kind === "tool" ? common.search.tools : common.search.categories}
                    </span>
                  </span>
                  <span className="text-muted line-clamp-1 text-sm">{item.subtitle}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div id={listId} role="listbox" aria-label={common.search.label} className="px-4 py-4 text-sm">
              <p>{format(common.search.noResults, { query: query.trim() })}</p>
              <p className="text-muted mt-1">
                <Link href={routes.roadmap(locale)} className="text-accent-text underline" onClick={onNavigate}>
                  {common.search.noResultsHint}
                </Link>
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
