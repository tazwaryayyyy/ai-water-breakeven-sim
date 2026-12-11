import { type ButtonHTMLAttributes, forwardRef } from 'react';
import { cn } from '@/lib/utils';

type Variant = 'solid' | 'outline' | 'ghost';
type Size = 'sm' | 'md';

const VARIANTS: Record<Variant, string> = {
  solid: 'bg-ink text-paper border-ink hover:bg-ink/88',
  outline: 'bg-transparent text-ink border-line hover:border-ink/60 hover:bg-ink/[0.03]',
  ghost: 'bg-transparent text-ink-soft border-transparent hover:text-ink hover:bg-ink/[0.05]',
};

const SIZES: Record<Size, string> = {
  sm: 'min-h-8 px-3 py-1 text-xs tracking-[0.02em]',
  md: 'min-h-9 px-4 py-1.5 text-sm tracking-[0.01em]',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

/** Minimal Swiss-editorial button: crisp border, accessible sizing, clear focus ring. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = 'outline', size = 'md', type = 'button', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 border font-sans font-medium whitespace-nowrap',
        'transition-colors duration-100 cursor-pointer',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal',
        'disabled:pointer-events-none disabled:opacity-45',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    />
  );
});
