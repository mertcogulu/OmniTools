"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useI18n } from "./I18nProvider";
import { LanguageSwitcher } from "./LanguageSwitcher";

export interface NavLink {
  href: string;
  label: string;
}

export function MobileMenu({ links }: { links: NavLink[] }) {
  const { common } = useI18n();
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const panelId = useId();

  // Close when navigating.
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="md:hidden">
      <button
        type="button"
        className="btn btn-ghost btn-icon"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? common.header.closeMenu : common.header.openMenu}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
      </button>
      <div
        id={panelId}
        hidden={!open}
        className="border-border bg-surface absolute inset-x-0 top-full z-40 border-b shadow-card"
      >
        <nav aria-label={common.nav.primary} className="container-page flex flex-col py-3">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={pathname === l.href ? "page" : undefined}
              className="hover:bg-surface-2 rounded-lg px-3 py-3 font-medium aria-[current=page]:text-accent-text"
            >
              {l.label}
            </Link>
          ))}
          <div className="border-border mt-2 border-t px-3 pt-3">
            <LanguageSwitcher />
          </div>
        </nav>
      </div>
    </div>
  );
}
