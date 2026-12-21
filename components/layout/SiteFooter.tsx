import Link from "next/link";
import { CATEGORIES } from "@/lib/registry";
import { LOCALE_INFO, type Locale } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import { LogoMark } from "./Logo";

export function SiteFooter({ locale }: { locale: Locale }) {
  const m = getMessages(locale);
  return (
    <footer className="border-border bg-surface mt-16 border-t">
      <div className="container-page grid gap-10 py-10 md:grid-cols-[1.2fr_2fr_1fr]">
        <div>
          <p className="flex items-center gap-2 font-bold">
            <LogoMark size={24} /> {m.meta.siteName}
          </p>
          <p className="text-muted mt-3 text-sm">{m.common.footer.tagline}</p>
          <p className="text-muted mt-3 text-sm">{m.common.footer.principles}</p>
        </div>
        <nav aria-label={m.common.nav.categories}>
          <h2 className="text-sm font-semibold">{m.common.nav.categories}</h2>
          <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-3">
            {CATEGORIES.map((c) => (
              <li key={c.id}>
                <Link href={routes.category(locale, c.id)} className="text-muted hover:text-fg">
                  {m.categories[c.id].name}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label={m.common.footer.project}>
          <h2 className="text-sm font-semibold">{m.common.footer.project}</h2>
          <ul className="mt-3 space-y-1.5 text-sm">
            <li><Link href={routes.allTools(locale)} className="text-muted hover:text-fg">{m.common.nav.allTools}</Link></li>
            <li><Link href={routes.roadmap(locale)} className="text-muted hover:text-fg">{m.common.nav.roadmap}</Link></li>
            <li><Link href={routes.about(locale)} className="text-muted hover:text-fg">{m.common.nav.about}</Link></li>
          </ul>
        </nav>
      </div>
      {!LOCALE_INFO[locale].reviewed && (
        <p className="container-page text-muted pb-6 text-xs">{m.common.footer.translationNote}</p>
      )}
    </footer>
  );
}
