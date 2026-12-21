import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import { LocalBadge } from "@/components/ui/Badge";
import type { Locale } from "@/lib/i18n/config";
import { getMessages, getToolMessages } from "@/lib/i18n/messages";
import { routes } from "@/lib/i18n/paths";
import type { ToolDefinition } from "@/lib/registry";

export function ToolCard({ tool, locale }: { tool: ToolDefinition; locale: Locale }) {
  const tm = getToolMessages(locale, tool.slug);
  const m = getMessages(locale);
  if (!tm) return null;
  return (
    <Link
      href={routes.tool(locale, tool.slug)}
      className="card group flex h-full flex-col gap-3 p-5 transition-colors hover:border-accent"
    >
      <span className="bg-accent-soft text-accent-text inline-flex size-11 items-center justify-center rounded-xl">
        <Icon name={tool.icon} size={22} />
      </span>
      <span className="text-base font-semibold group-hover:text-accent-text">{tm.name}</span>
      <span className="text-muted flex-1 text-sm">{tm.short}</span>
      {tool.processing === "local" && tool.privacyVerified && (
        <span>
          <LocalBadge label={m.common.badges.local} />
        </span>
      )}
    </Link>
  );
}
