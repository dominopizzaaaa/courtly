import { expect, it } from 'vitest';
import { changedFrom } from '../src/components/setup/settings/use-edits';
import { afterSave } from '../src/components/setup/use-item-form';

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

it('goes on from what the API stored, so a second save in one visit is not taken for someone else’s change', () => {
  const opened = { coachTitle: 'Coach', coachBio: 'Old' };
  // The API trims: the words typed end in a new line, the stored ones do not.
  const sent = { coachBio: 'Twenty years of coaching.\n' };
  const answer = { memberId: 'm1', name: 'Chen', coachTitle: 'Head coach', coachBio: 'Twenty years of coaching.', photoUrl: null };
  const next = afterSave(opened, sent, answer);
  expect(next.coachBio).toBe('Twenty years of coaching.');
  // Only what this save sent: the rest is still what this person was looking at.
  expect(next.coachTitle).toBe('Coach');
  expect(Object.keys(next)).toEqual(['coachTitle', 'coachBio']);
  // The next save then sends, as `was`, exactly what is stored.
  expect(changedFrom(next, { coachBio: 'Twenty years of coaching. Juniors too.' })).toEqual({ coachBio: 'Twenty years of coaching. Juniors too.' });
  // A save that answers nothing, or without the field, goes on from what was sent.
  expect(afterSave(opened, sent, undefined)).toEqual({ coachTitle: 'Coach', coachBio: sent.coachBio });
  expect(afterSave(opened, sent, { ok: true })).toEqual({ coachTitle: 'Coach', coachBio: sent.coachBio });
});

it('says, in the page’s words, what someone else saved in a part of the settings', async () => {
  const { savedSince } = await import('../src/components/setup/settings/use-section');
  const hours = (count: number | null) => `${count} hours`;
  const say = { tableCancelHours: ['Tables', hours], classCancelHours: ['Classes', hours], payCoachForLateCancel: ['Pay the coach', (yes: boolean) => (yes ? 'Yes' : 'No')] } as const;
  const opened = { tableCancelHours: 72 as number | null, classCancelHours: 24 as number | null, payCoachForLateCancel: true };
  // Someone else made tables 48 while this person was typing 24 into the same box.
  expect(savedSince(opened, { ...opened, tableCancelHours: 48 }, say)).toEqual([{ label: 'Tables', text: '48 hours' }]);
  expect(savedSince(opened, { ...opened, tableCancelHours: 48, payCoachForLateCancel: false }, say)).toEqual([{ label: 'Tables', text: '48 hours' }, { label: 'Pay the coach', text: 'No' }]);
  expect(savedSince(opened, opened, say)).toEqual([]);
});
