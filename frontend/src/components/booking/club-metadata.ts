// Relative value imports, so Vitest can load this without the app's path alias.
import { clubContactLinks, clubDecisionSummary } from "../../lib/club-profile";
import type { PublicBusiness } from "@/lib/types";
import { money } from "../../lib/utils";

/*
 * What a booking page says about its club to search engines and link previews.
 * Everything here is already printed on the public page itself.
 */

/** The API's answer for a slug no bookable club has. */
const unknownClubMessage = "Booking page not found";

/**
 * Only Courtly's own answer means "no such club". A 404 from a proxy, a
 * sleeping host or an older API is an outage, and must not retire a real link.
 */
export function isUnknownClubResponse(status: number, body: unknown) {
  return status === 404 && !!body && typeof body === "object" && (body as { error?: unknown }).error === unknownClubMessage;
}

function oneLine(value: string | null | undefined) {
  return value?.replace(/\s+/g, " ").trim() ?? "";
}

function shorten(value: string, length: number) {
  if (value.length <= length) return value;
  const cut = value.slice(0, length - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > length / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:–—-]+$/, "")}…`;
}

export function clubPageTitle(data: PublicBusiness) {
  return `${oneLine(data.business.name)} — Book a class | Courtly`;
}

export function clubPageDescription(data: PublicBusiness) {
  const summary = clubDecisionSummary(data);
  const about = oneLine(data.business.description) || oneLine(data.business.tagline);
  const sports = summary.sports.slice(0, 3).join(", ");
  const facts = [
    `See ${sports ? `${sports} ` : ""}classes, coaches and open times at ${oneLine(data.business.name)}`,
    summary.priceFrom === null ? "" : `from ${money(summary.priceFrom, data.business.currency)} a class`,
  ].filter(Boolean).join(", ");
  return shorten([about && /[.!?…]$/.test(about) ? about : about && `${about}.`, `${facts}.`].filter(Boolean).join(" "), 200);
}

export function clubStructuredData(data: PublicBusiness) {
  const { business } = data;
  const summary = clubDecisionSummary(data);
  const contact = Object.fromEntries(clubContactLinks(business).map((link) => [link.kind, link]));
  const description = oneLine(business.description) || oneLine(business.tagline);
  // A player's home and an online session are not places to list.
  const venues = data.locations.filter((location) => location.active && location.type !== "HOME" && location.type !== "ONLINE" && oneLine(location.address));
  return {
    "@context": "https://schema.org",
    "@type": "SportsActivityLocation",
    name: oneLine(business.name),
    ...(description ? { description } : {}),
    ...(contact.email ? { email: contact.email.label } : {}),
    ...(contact.phone ? { telephone: contact.phone.label } : {}),
    ...(contact.website ? { sameAs: [contact.website.href] } : {}),
    ...(summary.sports.length ? { keywords: summary.sports.join(", ") } : {}),
    ...(summary.priceFrom === null ? {} : { priceRange: `From ${business.currency} ${(summary.priceFrom / 100).toFixed(2)}` }),
    ...(venues.length ? {
      location: venues.map((venue) => ({ "@type": "Place", name: oneLine(venue.name), address: oneLine(venue.address) })),
    } : {}),
  };
}

/**
 * JSON for a `<script type="application/ld+json">`. Club-entered text cannot
 * close the element or open a comment, because no markup character survives.
 */
export function safeJsonLd(value: unknown) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
