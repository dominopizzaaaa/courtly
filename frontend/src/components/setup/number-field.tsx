'use client';

import { useState, type ComponentProps } from 'react';

/** A whole or decimal number that is applied when the person is done typing
 * (Enter, or leaving the box), so "1" on the way to "12" never counts. */
export function CommitNumber({ value, onCommit, step = 1, min, max, ...props }: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & { value: number; onCommit: (value: number) => void; min?: number; max?: number; step?: number }) {
  const [text, setText] = useState<string | null>(null);
  const apply = () => {
    const next = text === null || text.trim() === '' ? NaN : Number(text);
    setText(null);
    if (Number.isFinite(next) && next !== value) onCommit(Math.min(Math.max(next, min ?? -Infinity), max ?? Infinity));
  };
  return <input {...props} inputMode={step % 1 ? 'decimal' : 'numeric'} value={text ?? String(value)} onFocus={event => event.target.select()}
    onChange={event => { if (/^-?\d*(?:\.\d{0,2})?$/u.test(event.target.value)) setText(event.target.value); }} onBlur={apply}
    onKeyDown={event => {
      if (event.key === 'Enter') { event.preventDefault(); apply(); }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); setText(null); onCommit(Math.min(Math.max(Math.round((value + (event.key === 'ArrowUp' ? step : -step)) * 100) / 100, min ?? -Infinity), max ?? Infinity)); }
    }} />;
}

/** A whole number someone may leave empty while typing. */
export function WholeNumber({ value, onChange, suffix, ...props }: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> & { value: number | null; onChange: (value: number | null) => void; suffix?: string }) {
  return <div className="relative"><input {...props} inputMode="numeric" value={value ?? ''} onChange={event => { if (/^\d{0,6}$/u.test(event.target.value)) onChange(event.target.value === '' ? null : Number(event.target.value)); }} style={suffix ? { paddingRight: `${1.2 + suffix.length * 0.55}rem` } : undefined} />
    {suffix && <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted">{suffix}</span>}</div>;
}
