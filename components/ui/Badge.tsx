import { ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";

type Tone = "neutral" | "accent" | "success" | "warning";

const TONES: Record<Tone, string> = {
  neutral: "bg-surface-2 text-muted",
  accent: "bg-accent-soft text-accent-text",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
};

export function Badge({ tone = "neutral", children, className = "" }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[tone]} ${className}`}>
      {children}
    </span>
  );
}

/** Shown only for tools whose registry entry has privacyVerified=true. */
export function LocalBadge({ label, description }: { label: string; description?: string }) {
  return (
    <Badge tone="success">
      <ShieldCheck size={14} aria-hidden="true" />
      <span>{label}</span>
      {description && <span className="sr-only">: {description}</span>}
    </Badge>
  );
}
