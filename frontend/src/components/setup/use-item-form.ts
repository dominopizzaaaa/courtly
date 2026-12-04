'use client';

import { useState } from 'react';
import { ApiError, errorCode } from '@/lib/api';
import type { ApiError as ApiErrorBody, EditInput } from '@/lib/contract';
import { changedFrom, useEdits } from './settings/use-edits';
import { useSave } from './use-save';

/** How each field is called and written out, for when someone else changed it. */
export type Say<Input> = { [Key in keyof Input]: readonly [label: string, text: (value: Input[Key]) => string] };
export const asTyped = (text: string) => text || 'Empty';

const only = <Input extends object>(item: Input, input: Input) => Object.fromEntries(Object.keys(input).map(key => [key, item[key as keyof Input]])) as Input;
const savedNow = (cause: unknown) => (errorCode(cause) === 'CHANGED_SINCE' ? ((cause as ApiError).details as ApiErrorBody).latest ?? null : null);

/**
 * A form for one thing of the club that others on the team can edit too. Saving
 * sends only what this person changed, and what they were looking at when they did.
 * When that is no longer what is saved, the API stores nothing. The form then
 * moves on to what is saved now, says what is different, and keeps what was typed.
 *
 * `opened` is on purpose not the list behind the dialog: that reloads by itself,
 * and would make a price nobody here has seen look like the one being replaced.
 */
export function useItemForm<Input extends object, Form extends object>({ item, blank, read, write, say, reload }: {
  /** Null for a new one, which starts as `blank`. */
  item: Input | null; blank?: Form;
  read: (item: Input) => Form; write: (form: Form) => Input;
  say: Say<Input>;
  /** Also bring the page behind up to date, for someone who then cancels. */
  reload: () => unknown;
}) {
  const [opened, setOpened] = useState(item);
  const [news, setNews] = useState<Array<{ label: string; text: string }>>([]);
  const { value, edit, dirty } = useEdits(opened ? read(opened) : blank!);
  const save = useSave();
  /** Answers whether the dialog is done. */
  async function store(send: (input: Input | EditInput<Input>) => Promise<unknown>, done: string) {
    const input = write(value);
    if (!opened) return save.run(() => send(input), done);
    const was = only(opened, input);
    const changes = changedFrom(was, input);
    if (!Object.keys(changes).length) return true;
    return save.run(async () => {
      try {
        await send({ ...changes, was });
        // A page that stays open goes on from here.
        setOpened({ ...opened, ...changes });
      } catch (cause) {
        const latest = savedNow(cause) as Input | null;
        if (latest) {
          const different = changedFrom(was, only(latest, input));
          setNews((Object.keys(different) as Array<keyof Input>).map(key => ({ label: say[key][0], text: say[key][1](latest[key]) })));
          setOpened(latest);
          void reload();
        }
        throw cause;
      }
    }, done);
  }
  return { value, edit, dirty, save, news, store };
}
