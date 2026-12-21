import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import "../../globals.css";
import { I18nProvider } from "@/components/layout/I18nProvider";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { THEME_INIT_SCRIPT } from "@/components/layout/ThemeToggle";
import { LOCALES, LOCALE_INFO, isLocale } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import { CONTENT_SECURITY_POLICY, IS_PRODUCTION_BUILD } from "@/lib/privacy/csp";
import { SITE_URL } from "@/lib/site";

export const dynamicParams = false;

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const m = getMessages(locale);
  return {
    metadataBase: new URL(SITE_URL),
    title: { default: m.meta.homeTitle, template: `%s · ${m.meta.siteName}` },
    description: m.meta.homeDescription,
    applicationName: m.meta.siteName,
    formatDetection: { telephone: false, email: false, address: false },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f7f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0c11" },
  ],
};

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const info = LOCALE_INFO[locale];
  const m = getMessages(locale);

  return (
    <html lang={info.bcp47} dir={info.dir} suppressHydrationWarning>
      <head>
        {IS_PRODUCTION_BUILD && <meta httpEquiv="Content-Security-Policy" content={CONTENT_SECURITY_POLICY} />}
        <meta name="referrer" content="strict-origin-when-cross-origin" />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-dvh flex-col">
        <a
          href="#main"
          className="sr-only-focusable bg-accent text-on-accent fixed left-3 top-3 z-50 rounded-lg px-4 py-2 font-semibold"
        >
          {m.common.skipToContent}
        </a>
        <I18nProvider locale={locale} common={m.common}>
          <SiteHeader locale={locale} />
          <main id="main" tabIndex={-1} className="flex-1 outline-none">
            {children}
          </main>
          <SiteFooter locale={locale} />
        </I18nProvider>
      </body>
    </html>
  );
}
