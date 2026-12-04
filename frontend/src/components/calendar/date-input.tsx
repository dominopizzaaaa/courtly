'use client';

import { useEffect, useRef, type ComponentProps } from 'react';

/**
 * A date box that keeps what someone is typing. Typing a date passes through
 * other valid ones ("2" of 25 December, year 0002), and React would put the old
 * date back between two keys, so the browser owns the text here.
 *
 * `wait` is how long to let someone type before saying the new date. Leaving
 * the box or pressing Enter says it at once.
 */
export function DateInput({ value, onChange, wait = 0, ...props }: Omit<ComponentProps<'input'>, 'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max'> & { value: string; onChange: (date: string) => void; wait?: number }) {
  const box = useRef<HTMLInputElement>(null);
  const said = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    // The answer to what was just typed must not undo the keys pressed since.
    if (box.current && (value !== said.current || document.activeElement !== box.current)) box.current.value = value;
    said.current = value;
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const say = () => {
    clearTimeout(timer.current);
    const typed = box.current!;
    if (!typed.value || !typed.validity.valid || typed.value === said.current) return;
    said.current = typed.value;
    onChange(typed.value);
  };
  // The limits also keep a half-typed year from counting as a date.
  return <input {...props} ref={box} type="date" min="2000-01-01" max="2999-12-31" defaultValue={value}
    onChange={() => { clearTimeout(timer.current); if (wait) timer.current = setTimeout(say, wait); else say(); }}
    onKeyDown={event => { if (event.key === 'Enter') say(); }}
    onBlur={() => { say(); if (box.current!.value !== said.current) box.current!.value = said.current; }} />;
}
