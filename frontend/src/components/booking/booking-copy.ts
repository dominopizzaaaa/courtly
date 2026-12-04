import type { ResolvedPreselection } from "@/lib/club-profile";
import type { AuthSession, Slot } from "@/lib/types";
// Relative, so Vitest can load it without the app's path alias.
import { dateKey } from "../../lib/utils";

/**
 * How a booking is paid for, in plain words. True in every payment mode: this
 * page never charges anyone, and any online option the club has appears on the
 * booking afterwards. It does not say who is legally paid.
 */
export function paymentNote(input: { clubName: string; childName?: string; packageName?: string }) {
  if (input.packageName) return `Nothing is charged here. Your ${input.packageName} package covers this booking.`;
  if (input.childName) return `Nothing is charged here. Contact ${input.clubName} to arrange payment for ${input.childName}.`;
  return `Nothing is charged here. Payment is arranged with ${input.clubName} after you book.`;
}

/**
 * The guardian question applies to young players only. Adults book with their
 * own details and add children in Family. An older account whose age is not
 * known is asked only if it already names a guardian.
 */
export function asksForGuardian(user: Pick<AuthSession["user"], "ageBand" | "parentName"> | null | undefined) {
  if (!user || user.ageBand === "ADULT") return false;
  return user.ageBand === "TEEN" || user.ageBand === "CHILD" || !!user.parentName?.trim();
}

/**
 * Whether a typed birth date belongs to someone under 18, only to decide which
 * question to show. The server alone decides what an account may do.
 */
export function isMinorBirthDate(dateOfBirth: string, today: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || dateOfBirth > today) return false;
  return `${Number(dateOfBirth.slice(0, 4)) + 18}${dateOfBirth.slice(4)}` > today;
}

/** The open time to offer from an empty day: the first one from that day on, or else the earliest. */
export function nextOpenSlot(slots: readonly Slot[], date: string, timezone: string) {
  const open = slots.filter((slot) => slot.available !== false)
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  return open.find((slot) => dateKey(slot.startAt, timezone) >= date) ?? open[0] ?? null;
}

/** Says which earlier choices could not be kept when the page is reopened. */
export function restoredSelectionNotice(resolved: Pick<ResolvedPreselection, "requested" | "applied">) {
  const { requested, applied } = resolved;
  if (requested.service && !applied.service) return "The class you chose is no longer open for booking.";
  const gone = [
    requested.venue && !applied.venue ? "place" : "",
    requested.coach && !applied.coach ? "coach" : "",
  ].filter(Boolean);
  return gone.length ? `The ${gone.join(" and ")} you chose ${gone.length > 1 ? "are" : "is"} no longer available for this class.` : "";
}
