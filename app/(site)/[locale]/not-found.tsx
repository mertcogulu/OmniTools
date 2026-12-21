import Link from "next/link";
import { DEFAULT_LOCALE } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";

// not-found receives no params; it renders inside the locale layout, which
// already provides the localized chrome. The body text uses the default locale.
export default function NotFound() {
  const m = getMessages(DEFAULT_LOCALE);
  return (
    <div className="container-page py-24 text-center">
      <p className="text-accent-text text-sm font-semibold">404</p>
      <h1 className="mt-2 text-3xl font-bold">{m.common.notFound.title}</h1>
      <p className="text-muted mt-3">{m.common.notFound.body}</p>
      <Link href={routes.home(DEFAULT_LOCALE)} className="btn btn-primary mt-8">
        {m.common.notFound.home}
      </Link>
    </div>
  );
}
