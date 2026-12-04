import { expect, it } from 'vitest';
import { changedFrom } from '../src/components/setup/settings/use-edits';

const saved = { name: 'Club', tagline: 'Old', days: 60 as number | null };

it('sends only what differs from what is saved', () => {
  expect(changedFrom(saved, {})).toEqual({});
  expect(changedFrom(saved, { name: 'Club', tagline: 'New' })).toEqual({ tagline: 'New' });
  // An emptied field is a change, not a missing one.
  expect(changedFrom(saved, { tagline: '', days: null })).toEqual({ tagline: '', days: null });
});
it('drops an edit once someone else has saved the same', () => {
  expect(changedFrom({ ...saved, tagline: 'New' }, { tagline: 'New' })).toEqual({});
});
it('counts a list by what is in it', () => {
  const opened = { hours: [{ weekday: 1, startMinute: 540 }] };
  expect(changedFrom(opened, { hours: [{ weekday: 1, startMinute: 540 }] })).toEqual({});
  expect(changedFrom(opened, { hours: [] })).toEqual({ hours: [] });
});
