export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" className="fill-accent" />
      <circle cx="16" cy="16" r="7.5" fill="none" strokeWidth="3" className="stroke-on-accent" />
      <circle cx="16" cy="16" r="2.5" className="fill-on-accent" />
    </svg>
  );
}
