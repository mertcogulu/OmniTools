import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ToolCard } from "@/components/tool-ui/ToolCard";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { LOCALES, isLocale } from "@/lib/i18n/config";
import { format } from "@/lib/i18n/format";
import { getMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import { getActiveCategories, getCategory, getReleasedToolsInCategory } from "@/lib/registry";
import { pageMetadata } from "@/lib/seo";

type Props = { params: Promise<{ locale: string; category: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return LOCALES.flatMap((locale) => getActiveCategories().map((c) => ({ locale, category: c.id })));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, category } = await params;
  const c = getCategory(category);
  if (!isLocale(locale) || !c) return {};
  const cm = getMessages(locale).categories[c.id];
  return pageMetadata({
    locale,
    path: (l) => routes.category(l, c.id),
    title: cm.name,
    description: format(getMessages(locale).pages.category.metaDescription, { name: cm.name, description: cm.description }),
    // A category with no released tools is a thin page: keep it out of the index.
    indexable: getReleasedToolsInCategory(c.id).length > 0,
  });
}

export default async function CategoryPage({ params }: Props) {
  const { locale, category } = await params;
  const c = getCategory(category);
  if (!isLocale(locale) || !c) notFound();
  const m = getMessages(locale);
  const cm = m.categories[c.id];
  const tools = getReleasedToolsInCategory(c.id);

  return (
    <>
      <PageHeader title={cm.name} intro={cm.description}>
        <nav aria-label={m.common.nav.breadcrumb} className="text-muted mb-4 text-sm">
          <ol className="flex flex-wrap items-center gap-1.5">
            <li><Link href={routes.home(locale)} className="hover:text-fg">{m.common.nav.home}</Link></li>
            <li aria-hidden="true">/</li>
            <li><Link href={routes.allTools(locale)} className="hover:text-fg">{m.common.nav.allTools}</Link></li>
            <li aria-hidden="true">/</li>
            <li aria-current="page" className="text-fg">{cm.name}</li>
          </ol>
        </nav>
        <span className="bg-accent-soft text-accent-text mb-4 inline-flex size-12 items-center justify-center rounded-xl">
          <Icon name={c.icon} size={24} />
        </span>
      </PageHeader>

      <div className="container-page mt-10 space-y-12">
        <section aria-labelledby="available">
          <h2 id="available" className="text-xl font-bold">{m.pages.category.available}</h2>
          {tools.length ? (
            <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {tools.map((t) => (
                <li key={t.slug}>
                  <ToolCard tool={t} locale={locale} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted mt-3">{m.pages.category.noneYet}</p>
          )}
        </section>
      </div>
    </>
  );
}
