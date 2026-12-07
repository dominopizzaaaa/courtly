'use client';

import { useId, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { cloneElement } from 'react';
import { cn } from '@/lib/utils';

/** A labelled control with its hint and error wired up for screen readers. */
export function Field({ label, hint, error, optional, className, children }: {
  label: ReactNode; hint?: ReactNode; error?: string | null; optional?: boolean; className?: string; children: ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>;
}) {
  const id = useId();
  const controlId = children.props.id ?? id;
  return <div className={cn('min-w-0', className)}>
    <label htmlFor={controlId}>{label}{optional && <span className="font-normal text-muted"> (optional)</span>}</label>
    {hint && <p id={`${id}-hint`} className="mt-0.5 text-sm text-muted">{hint}</p>}
    <div className="mt-1.5">{cloneElement(children, {
      id: controlId, 'aria-invalid': error ? true : undefined,
      'aria-describedby': [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
    })}</div>
    {error && <p id={`${id}-error`} role="alert" className="mt-1.5 text-sm text-danger">{error}</p>}
  </div>;
}

/** Dollars (or credits) in the box, integer cents in the code. */
export function MoneyInput({ value, onChange, prefix = 'S$', ...props }: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & { value: number | null; onChange: (cents: number | null) => void; prefix?: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? '' : String(value / 100));
  return <div className="relative">
    {prefix && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted">{prefix}</span>}
    <input {...props} inputMode="decimal" value={shown} style={prefix ? { paddingLeft: `${1.1 + prefix.length * 0.6}rem` } : undefined}
      onChange={event => {
        const next = event.target.value;
        if (!/^\d*(?:\.\d{0,2})?$/u.test(next)) return;
        setText(next);
        onChange(next === '' || next === '.' ? null : Math.round(Number(next) * 100));
      }} onBlur={event => { setText(null); props.onBlur?.(event); }} />
  </div>;
}

/** A set of choices shown as buttons. One is always selected. */
export function Segmented<T extends string | number>({ label, value, options, onChange, className }: {
  label: string; value: T; options: Array<{ value: T; label: ReactNode; disabled?: boolean }>; onChange: (value: T) => void; className?: string;
}) {
  const name = useId();
  return <fieldset className={className}><legend className="sr-only">{label}</legend><div className="flex flex-wrap gap-2">
    {options.map(option => <label key={option.value} className={cn('relative flex min-h-11 items-center rounded-xl border px-4 font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand',
      option.value === value ? 'border-brand bg-brand-soft' : 'border-line bg-surface hover:bg-sunken', option.disabled && 'pointer-events-none opacity-45')}>
      <input type="radio" name={name} className="sr-only" checked={option.value === value} disabled={option.disabled} onChange={() => onChange(option.value)} />{option.label}
    </label>)}
  </div></fieldset>;
}
export const CheckRow = ({ label, hint, ...props }: Omit<ComponentProps<'input'>, 'type'> & { label: ReactNode; hint?: ReactNode }) =>
  <label className="flex items-start gap-3 font-medium pointer-coarse:min-h-11 pointer-coarse:py-2.5"><input type="checkbox" className="mt-0.5" {...props} /><span>{label}{hint && <span className="block font-normal text-muted">{hint}</span>}</span></label>;
