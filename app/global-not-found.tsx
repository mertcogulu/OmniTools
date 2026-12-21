import type { Metadata } from "next";
import { BRAND_NAME } from "@/lib/brand";
import "./globals.css";
import { LOCALES, LOCALE_INFO } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import { THEME_INIT_SCRIPT } from "@/components/layout/ThemeToggle";

export const metadata: Metadata = {
  title: `404 · ${BRAND_NAME}`,
  robots: { index: false, follow: true },
};

/** 404 for URLs outside any locale. Shows the message in every supported language. */
export default function GlobalNotFound() {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="flex min-h-dvh items-center justify-center">
        <main className="container-page py-16 text-center">
          <p className="text-accent-text text-sm font-semibold">404</p>
          <ul className="mt-4 space-y-6">
            {LOCALES.map((l) => {
              const m = getMessages(l);
              return (
                <li key={l} lang={LOCALE_INFO[l].bcp47}>
                  <h1 className="text-2xl font-bold">{m.common.notFound.title}</h1>
                  <a href={routes.home(l)} className="text-accent-text mt-1 inline-block underline">
                    {m.common.notFound.home}
                  </a>
                </li>
              );
            })}
          </ul>
        </main>
      </body>
    </html>
  );
}
