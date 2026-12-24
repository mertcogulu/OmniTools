import { Cpu, FileInput, FileOutput, Gauge, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FavoriteButton } from "@/components/tool-ui/FavoriteButton";
import { ToolCard } from "@/components/tool-ui/ToolCard";
import { Badge, LocalBadge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { LOCALES, isLocale } from "@/lib/i18n/config";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import { getMessages, getToolMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import { getRelatedReleasedTools, getRoutableTool, getRoutableTools } from "@/lib/registry";
import { pageMetadata } from "@/lib/seo";
import { absoluteUrl } from "@/lib/site";
import { ToolRenderer } from "@/tools/client-registry";

type Props = { params: Promise<{ locale: string; slug: string }> };

export const dynamicParams = false;

/** Only released/experimental tools get a page. Planned tools have no route. */
export function generateStaticParams() {
  return LOCALES.flatMap((locale) =>
    getRoutableTools()
      .filter((t) => getToolMessages(locale, t.slug))
      .map((t) => ({ locale, slug: t.slug })),
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, slug } = await params;
  const tool = getRoutableTool(slug);
  const tm = isLocale(locale) ? getToolMessages(locale, slug) : undefined;
  if (!isLocale(locale) || !tool || !tm) return {};
  return pageMetadata({
    locale,
    path: (l) => routes.tool(l, slug),
    title: tm.metaTitle,
    description: tm.metaDescription,
    absoluteTitle: true,
    indexable: tool.status === "released",
  });
}

export default async function ToolPage({ params }: Props) {
  const { locale, slug } = await params;
  const tool = getRoutableTool(slug);
  const tm = isLocale(locale) ? getToolMessages(locale, slug) : undefined;
  if (!isLocale(locale) || !tool || !tm) notFound();

  const m = getMessages(locale);
  const category = m.categories[tool.category];
  const related = getRelatedReleasedTools(tool);
  const isLocal = tool.processing === "local" && tool.privacyVerified;
  const input = tool.input;
  const isText = input.type === "text";
  const isGenerator = input.type === "none";
  const isValues = input.type === "values";
  const formats =
    input.type === "text"
      ? m.common.tool.textInput
      : input.type === "none"
        ? m.common.tool.noInput
        : input.type === "values"
        ? m.common.tool.valuesInput
        : input.kinds.includes("any") && !input.extensions.length
        ? m.common.tool.anyFile
        : input.extensions.map((e) => e.replace(".", "").toUpperCase()).join(", ");
  const output =
    tool.output.type === "report"
      ? m.common.tool.reportOutput
      : tool.output.extension === "*"
        ? m.common.tool.archiveContents
        : tool.output.extension === ""
          ? m.common.tool.originalFile
          : tool.output.extension.replace(/(^|\/)\./g, "$1").toUpperCase();

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: tm.name,
    description: tm.metaDescription,
    url: absoluteUrl(routes.tool(locale, slug)),
    applicationCategory: "UtilitiesApplication",
    operatingSystem: "Any (web browser)",
    inLanguage: locale,
    isAccessibleForFree: true,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  };
  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: tm.faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };

  return (
    <article>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify([jsonLd, faqLd]).replace(/</g, "\\u003c") }} />

      <header className="border-border bg-surface border-b">
        <div className="container-page py-8">
          <nav aria-label={m.common.nav.breadcrumb} className="text-muted mb-5 text-sm">
            <ol className="flex flex-wrap items-center gap-1.5">
              <li><Link href={routes.home(locale)} className="hover:text-fg">{m.common.nav.home}</Link></li>
              <li aria-hidden="true">/</li>
              <li><Link href={routes.category(locale, tool.category)} className="hover:text-fg">{category.name}</Link></li>
              <li aria-hidden="true">/</li>
              <li aria-current="page" className="text-fg">{tm.name}</li>
            </ol>
          </nav>
          <div className="flex items-start gap-4">
            <span className="bg-accent-soft text-accent-text hidden size-14 shrink-0 items-center justify-center rounded-2xl sm:inline-flex">
              <Icon name={tool.icon} size={28} />
            </span>
            <div className="min-w-0 flex-1">
              <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{tm.name}</h1>
              <p className="text-muted mt-2 text-lg">{tm.short}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {isLocal && <LocalBadge label={m.common.badges.local} description={isValues ? m.common.badges.localDescriptionValues : isGenerator ? m.common.badges.localDescriptionGenerated : isText ? m.common.badges.localDescriptionText : m.common.badges.localDescription} />}
                <Badge tone="accent">{m.common.badges.free}</Badge>
                <Badge>{m.common.badges.noWatermark}</Badge>
              </div>
            </div>
            <FavoriteButton slug={slug} />
          </div>
        </div>
      </header>

      <div className="container-page mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-label={tm.name} className="min-w-0">
          <noscript>
            <p className="card p-4">{m.common.tool.noscript}</p>
          </noscript>
          <ToolRenderer slug={slug} input={tool.input} messages={tm} />
        </section>

        <aside className="space-y-4 text-sm">
          <div className="card p-5">
            <h2 className="flex items-center gap-2 font-semibold">
              <ShieldCheck size={18} aria-hidden="true" className="text-success" /> {m.common.tool.privacy}
            </h2>
            <p className="text-muted mt-2">{format(isValues ? m.common.tool.privacyBodyValues : isGenerator ? m.common.tool.privacyBodyGenerated : isText ? m.common.tool.privacyBodyText : m.common.tool.privacyBody, { engine: tool.engine.library })}</p>
          </div>
          <div className="card p-5">
            <h2 className="flex items-center gap-2 font-semibold">
              <Cpu size={18} aria-hidden="true" /> {m.common.tool.formats}
            </h2>
            <dl className="mt-2 space-y-1.5">
              <div className="flex gap-2">
                <dt className="text-muted flex items-center gap-1.5"><FileInput size={16} aria-hidden="true" />{m.common.tool.input}:</dt>
                <dd className="font-medium">{formats}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted flex items-center gap-1.5"><FileOutput size={16} aria-hidden="true" />{m.common.tool.output}:</dt>
                <dd className="font-medium">{output}</dd>
              </div>
            </dl>
          </div>
          <div className="card p-5">
            <h2 className="flex items-center gap-2 font-semibold">
              <Gauge size={18} aria-hidden="true" /> {m.common.limits.title}
            </h2>
            <ul className="mt-2 space-y-1">
              {input.type === "values" ? (
                <li>
                  {input.precision === "calendar"
                    ? m.common.limits.valuesCalendar
                    : input.precision === "clock"
                      ? m.common.limits.valuesClock
                      : input.precision === "exact"
                        ? m.common.limits.valuesExact
                        : m.common.limits.values}
                </li>
              ) : input.type === "none" ? (
                <li>{format(m.common.limits.count, { count: input.maxCount.toLocaleString(locale) })}</li>
              ) : input.type === "text" ? (
                <li>{format(m.common.limits.text, { chars: input.maxChars.toLocaleString(locale) })}</li>
              ) : input.maxFiles === 1 ? (
                <li>{format(m.common.limits.oneFile, { size: formatBytes(input.maxFileBytes, locale) })}</li>
              ) : (
                <>
                  <li>
                    {input.minFiles === input.maxFiles
                      ? plural(locale, input.maxFiles, m.common.limits.filesExact)
                      : format(m.common.limits.files, { min: input.minFiles, max: input.maxFiles.toLocaleString(locale) })}
                  </li>
                  <li>{format(m.common.limits.fileSize, { size: formatBytes(input.maxFileBytes, locale) })}</li>
                  <li>{format(m.common.limits.totalSize, { size: formatBytes(input.maxTotalBytes, locale) })}</li>
                </>
              )}
            </ul>
            {!isValues && <p className="text-muted mt-2 text-xs">{m.common.limits.why}</p>}
          </div>
        </aside>
      </div>

      <div className="container-page mt-14 grid gap-10 lg:grid-cols-2">
        <section aria-labelledby="howto">
          <h2 id="howto" className="text-xl font-bold">{m.common.tool.howTo}</h2>
          <ol className="mt-4 space-y-3">
            {tm.howTo.map((step, i) => (
              <li key={step} className="flex gap-3">
                <span className="bg-accent-soft text-accent-text inline-flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-bold">{i + 1}</span>
                <span className="pt-0.5">{step}</span>
              </li>
            ))}
          </ol>
        </section>
        <section aria-labelledby="faq">
          <h2 id="faq" className="text-xl font-bold">{m.common.tool.faq}</h2>
          <div className="mt-4 space-y-2">
            {tm.faq.map((f) => (
              <details key={f.q} className="card group p-4">
                <summary className="cursor-pointer font-semibold">{f.q}</summary>
                <p className="text-muted mt-2">{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      </div>

      {related.length > 0 && (
        <section className="container-page mt-14" aria-labelledby="related">
          <h2 id="related" className="text-xl font-bold">{m.common.tool.related}</h2>
          <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {related.map((t) => (
              <li key={t.slug}><ToolCard tool={t} locale={locale} /></li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
