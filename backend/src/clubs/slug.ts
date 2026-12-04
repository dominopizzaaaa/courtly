import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from '../http.js';

/** Words that would read as Courtly itself, or that a page may need one day. */
const RESERVED = new Set([
  'about', 'account', 'admin', 'api', 'app', 'auth', 'blog', 'book', 'booking', 'bookings', 'club', 'clubs', 'contact', 'courtly', 'create',
  'create-club', 'dashboard', 'help', 'home', 'invite', 'legal', 'login', 'logout', 'manage', 'me', 'new', 'null', 'official', 'privacy', 'public',
  'rallyone', 'security', 'settings', 'signup', 'sitemap', 'static', 'status', 'support', 'terms', 'undefined', 'wallet', 'www',
]);
export const isReservedSlug = (slug: string) => RESERVED.has(slug) || slug.startsWith('courtly-');

/** What a club types for its own address. The database repeats the shape. */
export const slugInput = z.string().trim().toLowerCase()
  .min(3, 'Use at least 3 letters or numbers').max(60, 'Keep the address under 60 characters')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use only letters, numbers and single dashes')
  .refine(slug => !isReservedSlug(slug), 'That address is not available. Please choose another.');

/** "Bukit Merah T.T. Club" becomes "bukit-merah-t-t-club". A name with no
 * Latin letters, or a reserved word, still gets a usable address. */
export function slugFromName(name: string) {
  const slug = name.normalize('NFKD').replace(/[̀-ͯ'’]/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, '-').slice(0, 50).replace(/^-+|-+$/gu, '');
  if (slug.length >= 3 && !isReservedSlug(slug)) return slug;
  return slug && !slug.startsWith('courtly') ? `${slug}-table-tennis` : `club-${randomBytes(3).toString('hex')}`;
}

export const slugTaken = () => new HttpError(409, 'Another club already uses that address. Please choose another.');
