import type { ButtonHTMLAttributes } from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

// shadcn/ui styling pattern, adapted to the portal's theme tokens.
export function Button({ className, variant = 'primary', type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'outline' | 'ghost' }) {
  return <button type={type} className={twMerge(clsx('button', variant, className))} {...props} />;
}
