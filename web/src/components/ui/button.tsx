import type { ButtonHTMLAttributes } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

// shadcn/ui styling pattern, adapted to the portal's theme tokens. `loading` shows a spinner, disables the button and
// marks it busy, so a form cannot be submitted twice; the label stays visible.
export function Button({ className, variant = 'primary', type = 'button', loading = false, disabled, children, ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'outline' | 'ghost'; loading?: boolean }) {
  return <button type={type} className={twMerge(clsx('button', variant, className))} disabled={disabled || loading}
    aria-busy={loading || undefined} {...props}>{loading && <span className="button-spinner" aria-hidden="true" />}{children}</button>;
}
