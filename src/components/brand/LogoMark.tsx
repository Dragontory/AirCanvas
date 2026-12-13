/** AirCanvas mark: a single freehand stroke ending in a fingertip dot. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect width="24" height="24" rx="7" fill="var(--color-accent-soft)" />
      <path
        d="M5.5 16c1.9-4.8 3.5-7.4 5.1-7.4 2.6 0 .3 7.9 2.9 7.9 1.4 0 2.7-2.2 4.3-5.9"
        fill="none"
        stroke="var(--color-accent-strong)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="18.6" cy="7.4" r="1.7" fill="var(--color-ink)" />
    </svg>
  );
}
