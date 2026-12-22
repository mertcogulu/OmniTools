"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavLink } from "./MobileMenu";

export function NavLinks({ links, label }: { links: NavLink[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="hidden lg:block">
      <ul className="flex items-center gap-1">
        {links.map((l) => {
          const current = pathname === l.href || (l.href.split("/").length > 3 && pathname?.startsWith(l.href));
          return (
            <li key={l.href}>
              <Link
                href={l.href}
                aria-current={current ? "page" : undefined}
                className="text-muted hover:text-fg hover:bg-surface-2 rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap aria-[current=page]:text-fg"
              >
                {l.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
