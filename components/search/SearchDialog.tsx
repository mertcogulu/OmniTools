"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import type { SearchItem } from "@/lib/search/search";
import { SearchBox } from "./SearchBox";

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

/** Header search: a modal <dialog> opened by button, "/" or Ctrl/⌘+K. */
export function SearchDialog({ items }: { items: SearchItem[] }) {
  const { common } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      if ((mod && e.key.toLowerCase() === "k") || (e.key === "/" && !mod && !isTypingTarget(e.target))) {
        e.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn btn-secondary text-muted h-10 min-h-10 w-10 justify-start px-2.5 font-normal sm:w-56 sm:px-3 lg:w-10 lg:px-2.5 xl:w-56 xl:px-3"
        aria-haspopup="dialog"
        aria-keyshortcuts="/ Control+K Meta+K"
      >
        <Search size={18} aria-hidden="true" className="shrink-0" />
        {/* Between lg and xl the navigation links need the room, so the field shrinks to an icon. */}
        <span className="sr-only min-w-0 sm:not-sr-only lg:sr-only xl:not-sr-only">
          {/* not-sr-only resets white-space, so the inner span does the truncating. */}
          <span className="block truncate">{common.search.label}</span>
        </span>
        <kbd aria-hidden="true" className="border-border ml-auto hidden rounded border px-1.5 text-xs sm:inline lg:hidden xl:inline">/</kbd>
      </button>
      <dialog
        ref={ref}
        onClose={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === ref.current) setOpen(false);
        }}
        aria-label={common.search.label}
        className="bg-transparent backdrop:bg-black/50 m-0 mx-auto mt-[10vh] w-[min(40rem,calc(100vw-2rem))] max-w-none p-0 text-fg"
      >
        {open && (
          <div className="card p-3">
            <div className="flex items-start gap-2">
              <SearchBox items={items} autoFocus onNavigate={() => setOpen(false)} />
              <button
                type="button"
                className="btn btn-ghost btn-icon shrink-0"
                onClick={() => setOpen(false)}
                aria-label={common.header.close}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <p className="text-muted mt-2 px-1 text-xs">{common.search.shortcut}</p>
          </div>
        )}
      </dialog>
    </>
  );
}
