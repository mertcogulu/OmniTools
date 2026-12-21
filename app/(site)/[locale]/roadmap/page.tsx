import { Check } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { isLocale } from "@/lib/i18n/config";
import { plural } from "@/lib/i18n/format";
import { getMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import { resolveLocale } from "@/lib/i18n/server";
import { CATEGORIES, getCategoryStats } from "@/lib/registry";
import { pageMetadata } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

/** Index of the stage the project is currently working towards (0-based). */
const CURRENT_STAGE = 1;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const m = getMessages(locale);
  return pageMetadata({ locale, path: routes.roadmap, title: m.pages.roadmap.title, description: m.pages.roadmap.metaDescription });
}

export default async function RoadmapPage({ params }: Props) {
  const locale = await resolveLocale(params);
  const m = getMessages(locale);
  const r = m.pages.roadmap;
  const stats = getCategoryStats();

  return (
    <>
      <PageHeader title={r.title} intro={r.intro} />
      <div className="container-page mt-10 grid gap-10 lg:grid-cols-[1fr_1fr]">
        <section aria-labelledby="stages">
          <h2 id="stages" className="sr-only">{r.title}</h2>
          <ol className="space-y-3">
            {r.stages.map((s, i) => (
              <li
                key={s.title}
                aria-current={i === CURRENT_STAGE ? "step" : undefined}
                className={`card flex gap-4 p-4 ${i === CURRENT_STAGE ? "border-accent" : ""}`}
              >
                <span
                  className={`inline-flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                    i < CURRENT_STAGE ? "bg-success-soft text-success" : i === CURRENT_STAGE ? "bg-accent text-on-accent" : "bg-surface-2 text-muted"
                  }`}
                >
                  {i < CURRENT_STAGE ? <Check size={16} aria-hidden="true" /> : i}
                </span>
                <span>
                  <span className="flex flex-wrap items-center gap-2 font-semibold">
                    {s.title}
                    {i === CURRENT_STAGE && <Badge tone="accent">{r.current}</Badge>}
                  </span>
                  <span className="text-muted mt-0.5 block text-sm">{s.body}</span>
                </span>
              </li>
            ))}
          </ol>
          <h2 className="mt-10 text-xl font-bold">{r.rules}</h2>
          <ul className="mt-3 space-y-2">
            {r.rulesList.map((x) => (
              <li key={x} className="flex gap-2.5">
                <Check size={20} aria-hidden="true" className="text-success mt-0.5 shrink-0" />
                {x}
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="by-category">
          <h2 id="by-category" className="text-xl font-bold">{r.byCategory}</h2>
          <table className="mt-4 w-full text-sm">
            <tbody>
              {CATEGORIES.map((c) => {
                const s = stats.find((x) => x.id === c.id)!;
                return (
                  <tr key={c.id} className="border-border border-b">
                    <th scope="row" className="py-2.5 pr-3 text-left font-medium">
                      <Link href={routes.category(locale, c.id)} className="hover:text-accent-text">{m.categories[c.id].name}</Link>
                    </th>
                    <td className="text-success py-2.5 text-right font-semibold whitespace-nowrap">
                      {s.released > 0 ? plural(locale, s.released, m.common.counts.tools) : ""}
                    </td>
                    <td className="text-muted py-2.5 pl-3 text-right whitespace-nowrap">{plural(locale, s.planned, m.common.counts.planned)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}
