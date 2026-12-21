import Link from "next/link";
import type { Locale } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import { buildSearchIndex } from "@/lib/search/index-builder";
import { SearchDialog } from "@/components/search/SearchDialog";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { LogoMark } from "./Logo";
import { MobileMenu } from "./MobileMenu";
import { NavLinks } from "./NavLinks";
import { ThemeToggle } from "./ThemeToggle";

export function SiteHeader({ locale }: { locale: Locale }) {
  const m = getMessages(locale);
  const links = [
    { href: routes.allTools(locale), label: m.common.nav.allTools },
    { href: routes.roadmap(locale), label: m.common.nav.roadmap },
    { href: routes.about(locale), label: m.common.nav.about },
  ];
  return (
    <header className="border-border bg-surface/90 sticky top-0 z-30 border-b backdrop-blur supports-[backdrop-filter]:bg-surface/75">
      <div className="container-page relative flex h-16 items-center gap-3">
        <Link href={routes.home(locale)} className="flex shrink-0 items-center gap-2 rounded-lg font-bold tracking-tight">
          <LogoMark />
          <span className="text-lg">{m.meta.siteName}</span>
        </Link>
        <NavLinks links={links} label={m.common.nav.primary} />
        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <SearchDialog items={buildSearchIndex(locale)} />
          <LanguageSwitcher className="hidden md:flex" />
          <ThemeToggle />
          <MobileMenu links={links} />
        </div>
      </div>
    </header>
  );
}
