import type { ReactNode } from 'react';

export function Field({
  label,
  value,
  children,
}: {
  label: string;
  value?: string;
  children: ReactNode;
}) {
  return (
    <div className="mt-2.5 first:mt-0">
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="text-ink-2">{label}</span>
        {value !== undefined && <span className="text-ink-3 tabular-nums">{value}</span>}
      </div>
      {children}
    </div>
  );
}
