import type { Business, Pass, Prisma } from '@prisma/client';
import { clubWhen } from '../club-time.js';
import type { CreditHistoryItem, Page, PassSummary, TimeWindow, Wallet } from '../contract.js';
import { clubImageUrl } from '../images.js';
import { emptyPage, pageFrom, pageOf } from '../paging.js';
import { tableName } from './format.js';
import { broughtForward, heldPasses, laterPasses, startTodayUntil } from './passes.js';

type Tx = Prisma.TransactionClient;
type WalletClub = Pick<Business, 'id' | 'slug' | 'name' | 'timezone' | 'status'> & { images: Array<{ id: string }> };
export const walletClubSelect = { id: true, slug: true, name: true, timezone: true, status: true, images: { where: { kind: 'LOGO' }, select: { id: true } } } satisfies Prisma.BusinessSelect;

export const passJson = (pass: Pass): PassSummary => ({
  id: pass.id, name: pass.name, startsAt: pass.startsAt.toISOString(), endsAt: pass.endsAt.toISOString(),
  windows: pass.windows as unknown as TimeWindow[], tierIds: pass.tierIds, maxBookingsPerDay: pass.maxBookingsPerDay,
});

/** What starting it today gives, and what there is to choose about the ones behind it. */
function startTodayJson(pass: Pass, held: Pass[], now: Date): PassSummary['startToday'] {
  const endsAt = startTodayUntil(pass, held, now);
  if (!endsAt) return null;
  const later = laterPasses(pass, held);
  return { endsAt: endsAt.toISOString(), later: later.length ? { count: later.length, nextStartsAt: later[0]!.startsAt.toISOString(), broughtEndsAt: broughtForward(later, endsAt).at(-1)!.endsAt.toISOString() } : null };
}

/** One person's credits and memberships at one club. */
export async function walletJson(tx: Tx, club: WalletClub, userId: string, now = new Date()): Promise<Wallet> {
  const holder = { businessId: club.id, userId };
  const [lots, passes, bundles] = await Promise.all([
    tx.creditLot.findMany({
      where: { ...holder, remaining: { gt: 0 }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      orderBy: [{ expiresAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
    }),
    tx.pass.findMany({ where: heldPasses(holder, now), orderBy: { startsAt: 'asc' } }),
    tx.coachingBundlePurchase.findMany({
      where: { ...holder, OR: [{ remaining: { gt: 0 } }, { remainingMinutes: { gt: 0 } }] }, orderBy: { createdAt: 'asc' },
      select: { id: true, remaining: true, remainingMinutes: true, tier: { select: { name: true } }, coachingType: { select: { name: true } } },
    }),
  ]);
  const balance = lots.reduce((sum, lot) => sum + lot.remaining, 0);
  return {
    club: { slug: club.slug, name: club.name, logoUrl: clubImageUrl(club.images[0]?.id ?? null), live: club.status === 'LIVE' },
    ...(bundles.length > 0 && { coachingBundles: bundles.map(({ id, remaining, remainingMinutes, tier, coachingType }) => ({ id, remaining, tierName: tier.name, coachingTypeName: coachingType?.name ?? '1-1 coaching', ...(remainingMinutes !== null && { remainingMinutes }) })) }),
    balance, usable: { TABLE: balance, CLASS: balance, COACHING: balance },
    lots: lots.map(lot => ({ id: lot.id, label: lot.label, usableFor: [], remaining: lot.remaining, granted: lot.granted, expiresAt: lot.expiresAt?.toISOString() ?? null })),
    // Nothing can be booked at a hidden club, so starting early would only lose days.
    passes: passes.map(pass => ({ ...passJson(pass), startToday: club.status === 'LIVE' ? startTodayJson(pass, passes, now) : null })),
  };
}

/** Clubs where this person has a wallet: they play there or hold something. */
export async function walletsFor(tx: Tx, userId: string) {
  const clubs = await tx.business.findMany({
    where: { OR: [{ players: { some: { userId } } }, { creditLots: { some: { userId } } }, { passes: { some: { userId } } }, { coachingBundles: { some: { userId } } }] },
    select: walletClubSelect, orderBy: { name: 'asc' },
  });
  return Promise.all(clubs.map(club => walletJson(tx, club, userId)));
}

const entryInclude = {
  lot: { select: { label: true, source: true } },
  place: { select: { booking: { select: { startAt: true, kind: true, classType: { select: { name: true } }, coachingType: { select: { name: true } }, tables: { select: { table: { select: { number: true, tier: { select: { name: true } } } } } } } } } },
} satisfies Prisma.CreditEntryInclude;

function entryLabel(club: WalletClub, entry: Prisma.CreditEntryGetPayload<{ include: typeof entryInclude }>) {
  const booking = entry.place?.booking;
  const label = entry.lot.source === 'PACKAGE' ? 'Credit top-up' : entry.lot.label;
  const what = booking ? `${booking.classType?.name ?? booking.coachingType?.name ?? (booking.tables.length === 1 ? tableName(booking.tables[0]!.table) : 'Tables')}, ${clubWhen(club, booking.startAt)}` : label;
  if (entry.reason === 'BUNDLE_PURCHASE') return entry.note;
  if (entry.reason === 'SPEND') return what;
  if (entry.reason === 'RETURN') return `Returned: ${what}`;
  if (entry.reason === 'EXPIRE') return `Expired: ${label}`;
  if (entry.reason === 'REVOKE') return `Taken back after a refund: ${label}`;
  if (entry.reason === 'ADJUST') return entry.note || 'Changed by the club';
  return label;
}

export async function creditHistory(tx: Tx, club: WalletClub, userId: string, page: { cursor?: string; take: number }): Promise<Page<CreditHistoryItem>> {
  const where = { businessId: club.id, userId };
  const from = await pageFrom(page.cursor, id => tx.creditEntry.findFirst({ where: { ...where, id }, select: { id: true } }));
  if (!from) return emptyPage;
  const rows = await tx.creditEntry.findMany({ where, include: entryInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: page.take + 1, ...from });
  return pageOf(rows, page.take, entry => ({ id: entry.id, delta: entry.delta, reason: entry.reason, label: entryLabel(club, entry), createdAt: entry.createdAt.toISOString() }));
}
