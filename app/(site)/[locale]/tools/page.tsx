import type { Metadata } from "next";
import Link from "next/link";
import { ToolCard } from "@/components/tool-ui/ToolCard";
import { PageHeader } from "@/components/ui/PageHeader";
import { isLocale } from "@/lib/i18n/config";
import { format, plural } from "@/lib/i18n/format";
import { getMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import { resolveLocale } from "@/lib/i18n/server";
import { CATEGORIES, getReleasedTools, getReleasedToolsInCategory } from "@/lib/registry";
import { pageMetadata } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const m = getMessages(locale);
  return pageMetadata({ locale, path: routes.allTools, title: m.pages.allTools.title, description: m.pages.allTools.metaDescription });
}

export default async function AllToolsPage({ params }: Props) {
  const locale = await resolveLocale(params);
  const m = getMessages(locale);
  const released = getReleasedTools();
  const groups = CATEGORIES.map((c) => ({ c, tools: getReleasedToolsInCategory(c.id) })).filter((g) => g.tools.length > 0);

  return (
    <>
      <PageHeader
        title={m.pages.allTools.title}
        intro={format(m.pages.allTools.intro, { released: plural(locale, released.length, m.common.counts.tools) })}
      />
      <div className="container-page mt-10 space-y-12">
        {groups.map(({ c, tools }) => (
          <section key={c.id} aria-labelledby={`cat-${c.id}`}>
            <h2 id={`cat-${c.id}`} className="text-xl font-bold">
              <Link href={routes.category(locale, c.id)} className="hover:text-accent-text">
                {m.categories[c.id].name}
              </Link>
            </h2>
            <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {tools.map((t) => (
                <li key={t.slug}>
                  <ToolCard tool={t} locale={locale} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
