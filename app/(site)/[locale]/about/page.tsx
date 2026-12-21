import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/PageHeader";
import { isLocale } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import { resolveLocale } from "@/lib/i18n/server";
import { pageMetadata } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const m = getMessages(locale);
  return pageMetadata({ locale, path: routes.about, title: m.pages.about.title, description: m.pages.about.metaDescription });
}

export default async function AboutPage({ params }: Props) {
  const locale = await resolveLocale(params);
  const a = getMessages(locale).pages.about;
  const sections: [string, string][] = [
    [a.privacyTitle, a.privacyBody],
    [a.storageTitle, a.storageBody],
    [a.analyticsTitle, a.analyticsBody],
    [a.technicalTitle, a.technicalBody],
    [a.contactTitle, a.contactBody],
  ];
  return (
    <>
      <PageHeader title={a.title} intro={a.intro} />
      <div className="container-page mt-10 max-w-3xl space-y-10">
        <section>
          <h2 className="text-xl font-bold">{a.principlesTitle}</h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5">
            {a.principles.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </section>
        {sections.map(([title, body]) => (
          <section key={title}>
            <h2 className="text-xl font-bold">{title}</h2>
            <p className="text-muted mt-2">{body}</p>
          </section>
        ))}
      </div>
    </>
  );
}
