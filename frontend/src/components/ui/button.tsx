import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

const buttonVariants = cva('inline-flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50', {
  variants: {
    variant: {
      // The edge is only seen on a club's light colour; otherwise it is the button's own colour.
      default: 'bg-brand text-brand-ink shadow-[inset_0_0_0_1px_var(--brand-edge)] hover:bg-[color-mix(in_oklab,var(--brand)_88%,black)] hover:shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--brand-edge)_88%,black)]',
      outline: 'border border-line bg-surface text-ink hover:bg-sunken',
      ghost: 'text-muted hover:bg-sunken hover:text-ink',
      destructive: 'bg-danger-soft text-danger hover:bg-[color-mix(in_oklab,var(--color-danger-soft)_92%,black)]',
    },
    size: { default: 'min-h-11 px-4 py-2', sm: 'min-h-9 px-3 py-1.5 text-[.8125rem]', lg: 'min-h-12 px-6 text-base', icon: 'h-11 w-11' },
  },
  defaultVariants: { variant: 'default', size: 'default' },
});
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Shows a spinner and blocks a second press. */
  busy?: boolean;
}
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, asChild, busy, disabled, children, type, ...props }, ref) => {
  const shared = { className: cn(buttonVariants({ variant, size }), className), ref, ...props };
  if (asChild) return <Slot {...shared}>{children}</Slot>;
  return <button type={type ?? 'button'} disabled={disabled || busy} aria-busy={busy || undefined} {...shared}>{busy && <LoaderCircle size={16} className="animate-spin" aria-hidden />}{children}</button>;
});
Button.displayName = 'Button';
export { buttonVariants };
