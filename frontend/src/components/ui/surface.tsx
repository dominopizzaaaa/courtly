import type { ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { Button } from './button';
import { cn } from '@/lib/utils';

/** The small set of blocks every page is built from. Add to this file rather
 * than restyling a card inside a feature. */

export const Card = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) =>
  <div className={cn('rounded-2xl border border-line bg-surface p-5', className)} {...props} />;

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
    <div className="min-w-0"><h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>{description && <p className="mt-1.5 max-w-2xl text-muted">{description}</p>}</div>
    {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
  </header>;
}

const tones = {
  neutral: 'bg-sunken text-ink', brand: 'bg-brand-soft text-ink', success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning', danger: 'bg-danger-soft text-danger',
} as const;
export type Tone = keyof typeof tones;
export const Badge = ({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) =>
  <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold', tones[tone])}>{children}</span>;
export const Notice = ({ tone = 'neutral', title, children, className }: { tone?: Tone; title?: string; children?: ReactNode; className?: string }) =>
  <div role={tone === 'danger' ? 'alert' : undefined} className={cn('rounded-xl p-4 text-sm leading-relaxed', tones[tone], className)}>{title && <p className="font-semibold">{title}</p>}{children}</div>;

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center">
    <p className="font-semibold">{title}</p>{children && <p className="mx-auto mt-1 max-w-md text-sm text-muted">{children}</p>}{action && <div className="mt-5 flex justify-center">{action}</div>}
  </div>;
}
export const Loading = ({ label = 'Loading…' }: { label?: string }) =>
  <div role="status" className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted"><LoaderCircle size={18} className="animate-spin" aria-hidden />{label}</div>;
export const LoadError = ({ message, retry }: { message: string; retry: () => void }) =>
  <div role="alert" className="rounded-2xl border border-line bg-surface px-6 py-10 text-center"><p>{message}</p><Button variant="outline" className="mt-4" onClick={retry}>Try again</Button></div>;
