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

it('sends, as `was`, every setting a form can change, as the page shows it', async () => {
  const { shownSettings } = await import('../src/components/setup/settings/settings-page');
  const settings = {
    slug: 'club', name: 'Club', status: 'DRAFT', statusNote: '', tagline: '', description: '', brandColor: '#123456', publicEmail: '', publicPhone: '', whatsapp: '', websiteUrl: '',
    rules: { minBookingMinutes: 60, maxBookingMinutes: 120, noticeMinutes: 0, advanceDays: 14, tableCancelHours: 24, classCancelHours: 24, coachingCancelHours: 24 }, payCoachForLateCancel: false,
    business: { legalName: '', registrationNumber: null, supportEmail: '', supportAddress: '', gstRegistrationStatus: 'NOT_DECLARED', gstRegistrationNumber: null, pricesIncludeGst: null },
    images: [], checklist: [],
  } as const;
  const was = shownSettings(settings as never);
  expect(Object.keys(was)).not.toEqual(expect.arrayContaining(['status']));
  expect(was).toMatchObject({ slug: 'club', rules: settings.rules, business: settings.business });
  expect(was).not.toHaveProperty('images');
  expect(was).not.toHaveProperty('checklist');
});
