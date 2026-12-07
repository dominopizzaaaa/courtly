import { useState } from 'react';

/** Lists, such as opening hours, count by what is in them. */
export const changedFrom = <T extends object>(saved: T, edits: Partial<T>) =>
  Object.fromEntries(Object.entries(edits).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(saved[key as keyof T]))) as Partial<T>;

/**
 * A form that holds only what this person changed. Everything else shows what is
 * saved now, so someone else's change appears here and is never sent back.
 */
export function useEdits<T extends object>(saved: T) {
  const [edits, setEdits] = useState<Partial<T>>({});
  const changed = changedFrom(saved, edits);
  return {
    value: { ...saved, ...edits }, changed, dirty: Object.keys(changed).length > 0,
    edit: (next: Partial<T>) => setEdits(current => changedFrom(saved, { ...current, ...next })),
    /** After saving `sent`. What was typed in the meantime stays. */
    stored: (sent: Partial<T>) => setEdits(current => changedFrom(sent as T, current)),
    /** Back to what is saved. */
    reset: () => setEdits({}),
  };
}
