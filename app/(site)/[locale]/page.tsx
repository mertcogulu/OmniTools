import { ArrowRight, Check } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PersonalTools } from "@/components/home/PersonalTools";
import { UniversalDrop } from "@/components/home/UniversalDrop";
import { SearchBox } from "@/components/search/SearchBox";
import { CategoryCard } from "@/components/tool-ui/CategoryCard";
import { ToolCard } from "@/components/tool-ui/ToolCard";
import { LocalBadge, Badge } from "@/components/ui/Badge";
import { isLocale } from "@/lib/i18n/config";
import { format, plural } from "@/lib/i18n/format";
import { getMessages, getToolMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import { resolveLocale } from "@/lib/i18n/server";
import { CATEGORIES, getCategoryStats, getReleasedTools } from "@/lib/registry";
import { buildSearchIndex } from "@/lib/search/index-builder";
import { pageMetadata } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const m = getMessages(locale);
  return pageMetadata({ locale, path: routes.home, title: m.meta.homeTitle, description: m.meta.homeDescription, absoluteTitle: true });
}

export default async function HomePage({ params }: Props) {
  const locale = await resolveLocale(params);
  const m = getMessages(locale);
  const released = getReleasedTools();
  const stats = getCategoryStats();
  const plannedTotal = stats.reduce((n, s) => n + s.planned, 0);

  const dropTargets = released.flatMap((t) => {
    const tm = getToolMessages(locale, t.slug);
    return tm ? [{ slug: t.slug, name: tm.name, short: tm.short, href: routes.tool(locale, t.slug), kinds: t.input.type === "files" ? t.input.kinds : [] }] : [];
  });

  return (
    <>
      <section className="border-border bg-surface border-b">
        <div className="container-page grid gap-10 py-12 sm:py-16 lg:grid-cols-[1.1fr_1fr] lg:items-center">
          <div>
            <div className="flex flex-wrap gap-2">
              {/* Site-wide claim only while every released tool is verified local. */}
              {released.every((t) => t.processing === "local" && t.privacyVerified) && <LocalBadge label={m.common.badges.local} />}
              <Badge tone="accent">{m.common.badges.free}</Badge>
              <Badge>{m.common.badges.noWatermark}</Badge>
            </div>
            <h1 className="mt-5 text-4xl font-bold tracking-tight text-balance sm:text-5xl">{m.home.heroTitle}</h1>
            <p className="text-muted mt-4 max-w-xl text-lg text-pretty">{m.home.heroSubtitle}</p>
            <div className="mt-8 max-w-xl">
              <SearchBox items={buildSearchIndex(locale)} size="lg" />
            </div>
          </div>
          <div>
            <h2 className="mb-3 text-base font-semibold">{m.home.universalTitle}</h2>
            <UniversalDrop
              targets={dropTargets}
              title={m.common.dropzone.title}
              hint={m.home.universalHint}
              detectedLabel={m.home.universalDetected}
              unknownLabel={m.home.universalUnknown}
              suggestionsLabel={m.home.universalSuggestions}
            />
          </div>
        </div>
      </section>

      <PersonalTools
        tools={dropTargets.map((t) => ({ slug: t.slug, name: t.name, href: t.href }))}
      />

      <section className="container-page mt-12" aria-labelledby="available-title">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="available-title" className="text-2xl font-bold tracking-tight">{m.home.availableTitle}</h2>
            <p className="text-muted mt-1 text-sm">
              {format(m.home.availableSubtitle, {
                released: plural(locale, released.length, m.common.counts.tools),
                planned: plannedTotal,
              })}
            </p>
          </div>
          <Link href={routes.allTools(locale)} className="text-accent-text inline-flex items-center gap-1 text-sm font-semibold">
            {m.common.nav.allTools} <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
        <ul className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {released.map((t) => (
            <li key={t.slug}>
              <ToolCard tool={t} locale={locale} />
            </li>
          ))}
        </ul>
      </section>

      <section className="container-page mt-14" aria-labelledby="categories-title">
        <h2 id="categories-title" className="text-2xl font-bold tracking-tight">{m.home.categoriesTitle}</h2>
        <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CATEGORIES.map((c) => {
            const s = stats.find((x) => x.id === c.id)!;
            return (
              <li key={c.id}>
                <CategoryCard category={c} locale={locale} released={s.released} planned={s.planned} />
              </li>
            );
          })}
        </ul>
      </section>

      <section className="container-page mt-14 grid gap-4 lg:grid-cols-2">
        <div className="card p-6">
          <h2 className="text-xl font-bold">{m.home.privacyTitle}</h2>
          <ul className="mt-4 space-y-2.5">
            {m.home.privacyPoints.map((p) => (
              <li key={p} className="flex gap-2.5">
                <Check size={20} aria-hidden="true" className="text-success mt-0.5 shrink-0" />
                <span>{p}</span>
              </li>
            ))}
          </ul>
          <Link href={routes.about(locale)} className="text-accent-text mt-4 inline-flex items-center gap-1 text-sm font-semibold">
            {m.common.nav.about} <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
        <div className="card p-6">
          <h2 className="text-xl font-bold">{m.home.roadmapTitle}</h2>
          <p className="text-muted mt-3">{m.home.roadmapBody}</p>
          <Link href={routes.roadmap(locale)} className="btn btn-secondary mt-5">
            {m.home.roadmapLink} <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </section>
    </>
  );
}
