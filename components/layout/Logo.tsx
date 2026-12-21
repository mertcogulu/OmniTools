import { BRAND_NAME } from "@/lib/brand";

export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" className="fill-accent" />
      <circle cx="16" cy="16" r="7.5" fill="none" strokeWidth="3" className="stroke-on-accent" />
      <circle cx="16" cy="16" r="2.5" className="fill-on-accent" />
    </svg>
  );
}

/**
 * The TULYRA wordmark. The text stays "Tulyra" and is uppercased with CSS, so
 * assistive technology reads the name instead of spelling it letter by letter.
 */
export function Wordmark({ className = "" }: { className?: string }) {
  return <span className={`font-bold tracking-[0.14em] uppercase ${className}`}>{BRAND_NAME}</span>;
}
