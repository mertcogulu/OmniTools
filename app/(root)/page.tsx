import type { Metadata } from "next";
import { LogoMark, Wordmark } from "@/components/layout/Logo";
import { BRAND_NAME } from "@/lib/brand";
import { DEFAULT_LOCALE, LOCALES, LOCALE_INFO } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import { absoluteUrl } from "@/lib/site";

export const metadata: Metadata = {
  title: BRAND_NAME,
  description: getMessages(DEFAULT_LOCALE).meta.homeDescription,
  robots: { index: false, follow: true },
  alternates: { canonical: absoluteUrl(routes.home(DEFAULT_LOCALE)) },
};

/**
 * Static hosting can't negotiate Accept-Language on the server, so "/" picks a
 * locale in the browser from navigator.languages and replaces the URL. Without
 * JavaScript the visitor simply chooses a language from the links.
 */
const REDIRECT_SCRIPT = `(function(){try{var s=${JSON.stringify(LOCALES)};var l=(navigator.languages&&navigator.languages.length?navigator.languages:[navigator.language||'']);for(var i=0;i<l.length;i++){var c=String(l[i]).toLowerCase().split('-')[0];if(s.indexOf(c)>=0){location.replace('/'+c+'/');return;}}location.replace('/${DEFAULT_LOCALE}/');}catch(e){}})();`;

export default function LanguagePickerPage() {
  return (
    <main className="container-page max-w-md py-16 text-center">
      <script dangerouslySetInnerHTML={{ __html: REDIRECT_SCRIPT }} />
      <div className="flex justify-center">
        <LogoMark size={48} />
      </div>
      <h1 className="mt-4 text-2xl">
        <Wordmark />
      </h1>
      <p className="text-muted mt-1">{getMessages(DEFAULT_LOCALE).meta.slogan}</p>
      <ul className="mt-8 grid gap-3">
        {LOCALES.map((l) => (
          <li key={l}>
            <a href={routes.home(l)} hrefLang={LOCALE_INFO[l].bcp47} lang={LOCALE_INFO[l].bcp47} className="btn btn-secondary w-full">
              {LOCALE_INFO[l].nativeName}
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
