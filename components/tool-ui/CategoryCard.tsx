import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import type { Locale } from "@/lib/i18n/config";
import { plural } from "@/lib/i18n/format";
import { getMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import type { Category } from "@/lib/registry/categories";

export function CategoryCard({
  category,
  locale,
  released,
}: {
  category: Category;
  locale: Locale;
  released: number;
  /** Ignored: planned work is not shown on the site (D-081). Kept so older callers still compile. */
  planned?: number;
}) {
  const m = getMessages(locale);
  const cm = m.categories[category.id];
  return (
    <Link href={routes.category(locale, category.id)} className="card group flex items-start gap-3 p-4 transition-colors hover:border-accent">
      <span className="bg-surface-2 text-fg inline-flex size-10 shrink-0 items-center justify-center rounded-lg group-hover:text-accent-text">
        <Icon name={category.icon} size={20} />
      </span>
      <span className="min-w-0">
        <span className="block font-semibold group-hover:text-accent-text">{cm.name}</span>
        <span className="text-muted mt-0.5 block text-xs">
          <span className="text-success font-semibold">{plural(locale, released, m.common.counts.tools)}</span>
        </span>
      </span>
    </Link>
  );
}
