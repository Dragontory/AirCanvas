import type { ButtonHTMLAttributes } from 'react';
import { cx } from '../../utils/cx';

type ButtonVariant = 'primary' | 'secondary' | 'danger';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-app hover:bg-accent-strong',
  secondary: 'border border-line-strong bg-transparent text-ink hover:bg-hover',
  danger: 'bg-danger text-white hover:bg-danger-strong',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
}

export function Button({ variant = 'secondary', className, type, ...props }: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      className={cx(
        'inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-3.5 text-[13px] font-medium transition-colors duration-100 disabled:pointer-events-none disabled:opacity-45',
        VARIANT_CLASSES[variant],
        className,
      )}
      {...props}
    />
  );
}
