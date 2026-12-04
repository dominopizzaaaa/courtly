"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Clock3,
  ExternalLink,
  Home,
  Info,
  LoaderCircle,
  MapPin,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  UserRound,
  UsersRound,
  Video,
} from "lucide-react";
import {
  ApiError,
  createFamilyChildBooking,
  createPublicBooking,
  joinWaitlist,
  loadAccountPackages,
  loadAuthSession,
  loadFamilyBookingChildren,
  loadNextAvailableSlots,
  loadPublicBusiness,
  loadSlots,
  isMfaLoginChallenge,
  loginStudentAccount,
  logoutAccount,
  registerStudentAccount,
} from "@/lib/api";
import { storeMfaLoginChallenge } from '@/lib/account-security';
import type {
  AccountWaitlistEntry,
  AuthSession,
  BookingResult,
  PublicBookingBusiness,
  PublicLocation,
  PublicBusiness,
  AccountPackage,
  FamilyBookingChild,
  FamilyChildBookingResult,
  Service,
  Slot,
} from "@/lib/types";
import { markProductTourPending } from "@/lib/product-tour";
import {
  CURRENT_LEGAL_POLICY_SET_HASH, CURRENT_PRIVACY_NOTICE_VERSION, CURRENT_TERMS_VERSION, POLICY_PATHS,
} from "@/lib/policies";
import { isFamilyBookingAuthorityError } from "@/components/family/family-booking-errors";
import { singaporeCivilDate, validPastDate } from "@/components/family/family-helpers";
import { cn, coversWeeklyOccurrences, dateKey, money, shortDate, time } from "@/lib/utils";
import {
  bookingSelectionSearch,
  bookingStepIndex,
  furthestBookingStep,
  historyDistanceToStep,
  parseBookingPreselection,
  parseRepeatWeeks,
  repeatWeekChoices,
  restoredBookingStep,
} from "@/lib/booking-links";
import {
  bookingReturnPath,
  clubDecisionSummary,
  fullGroupSlots,
  isFullGroupSlot,
  preselectedDate,
  preselectionBanner,
  resolveBookingPreselection,
  sameInstant,
  signInHref,
  type VenueConfirmation,
} from "@/lib/club-profile";
import { button, field, panel, quietText, secondary } from "@/components/booking/styles";
import { ClubNotFound } from "@/components/booking/club-not-found";
import { asksForGuardian, isMinorBirthDate, nextOpenSlot, paymentNote, restoredSelectionNotice } from "@/components/booking/booking-copy";
import { ClubDecisionHeader } from "@/components/booking/club-decision-header";
import { CoachChoiceCard } from "@/components/booking/coach-choice-card";
import { FullSlotWaitlist } from "@/components/booking/full-slot-waitlist";
import { NextAvailableStrip, type NextAvailableState } from "@/components/booking/next-available-strip";
import { PreselectionBanner } from "@/components/booking/preselection-banner";
import { WaitlistDialog } from "@/components/booking/waitlist-dialog";
import { SeeMoreButton } from "@/components/ui/progressive-disclosure";
const venueMessage = "Venue to be arranged — booking does not reserve a court";
const steps = [
  "Class",
  "Coach & place",
  "Date & time",
  "Student account",
  "Review",
];

function plusDays(key: string, days: number) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function dayLabel(key: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("en-SG", {
    ...options,
    timeZone: "UTC",
  }).format(new Date(`${key}T12:00:00Z`));
}
function classCountLabel(count: number) {
  return `${count} class${count === 1 ? "" : "es"}`;
}
function packageCreditLabel(count: number) {
  return `${count} package credit${count === 1 ? "" : "s"}`;
}
function packageCoversOccurrences(pkg: AccountPackage, startAt: string, repeatWeeks: number, timezone: string) {
  if (!startAt || pkg.state !== "ACTIVE" || !pkg.paid || pkg.remainingCredits < repeatWeeks) return false;
  return coversWeeklyOccurrences(pkg.expiresAt, startAt, repeatWeeks, timezone);
}
function BoundedChoices({
  items,
  initialCount,
  noun,
  className,
  listLabel,
  preserveIndex = -1,
}: {
  items: ReactNode[];
  initialCount: number;
  noun: string;
  className: string;
  listLabel?: string;
  preserveIndex?: number;
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const collapsed = items.filter((_, index) => index < initialCount || index === preserveIndex);
  const visible = expanded ? items : collapsed;
  const canToggle = collapsed.length < items.length;
  return (
    <>
      {listLabel ? (
        <ul id={id} role="list" aria-label={listLabel} className={className}>{visible}</ul>
      ) : (
        <div id={id} className={className}>{visible}</div>
      )}
      {canToggle && (
        <SeeMoreButton
          expanded={expanded}
          onToggle={() => setExpanded((value) => !value)}
          controls={id}
          hiddenCount={items.length - visible.length}
          noun={noun}
          className="!mt-2"
        />
      )}
    </>
  );
}
function messageOf(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";
}
function conflictList(error: unknown): { date: string; reason: string }[] {
  if (
    !(error instanceof ApiError) ||
    !error.details ||
    typeof error.details !== "object"
  )
    return [];
  const conflicts = (error.details as { conflicts?: unknown }).conflicts;
  return Array.isArray(conflicts)
    ? conflicts.filter(
        (item): item is { date: string; reason: string } =>
          !!item &&
          typeof item === "object" &&
          typeof item.date === "string" &&
          typeof item.reason === "string",
      )
    : [];
}
function familyBookingErrorMessage(error: unknown) {
  if (isFamilyBookingAuthorityError(error)) {
    return "Your permission to book for this child has changed. Review Family or choose another player.";
  }
  if (error instanceof ApiError && error.status === 409) {
    return "This child or class is no longer available for this guardian booking. Review Family and choose another time if needed.";
  }
  return messageOf(error);
}
function isPendingVenue(location?: PublicLocation) {
  return !!location?.requiresApproval;
}
function LocationIcon({
  location,
  size = 20,
}: {
  location?: PublicLocation;
  size?: number;
}) {
  const Icon =
    location?.type === "HOME"
      ? Home
      : location?.type === "ONLINE"
        ? Video
        : MapPin;
  return <Icon size={size} strokeWidth={1.7} />;
}

/*
 * Each step is its own history entry, so Back (the browser's or the page's)
 * returns to the previous step. An entry remembers which steps sit behind it.
 */
function stepsBehind(): number[] {
  const value = (window.history.state as { bookingSteps?: unknown } | null)?.bookingSteps;
  return Array.isArray(value) ? value.filter((item): item is number => Number.isInteger(item)) : [];
}
function replaceAddressSearch(search: string, behind = stepsBehind()) {
  if (search === window.location.search && behind.length === stepsBehind().length) return;
  window.history.replaceState({ bookingSteps: behind }, "", window.location.pathname + search + window.location.hash);
}
/** Only a package link outlives a booking; its choices and source are spent. */
function finishedBookingSearch(current: string) {
  const packageId = new URLSearchParams(current).get("packageId");
  return packageId ? `?${new URLSearchParams({ packageId })}` : "";
}
function dropPackageFromAddress() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("packageId")) return;
  params.delete("packageId");
  replaceAddressSearch(params.size ? `?${params}` : "");
}

function isStudentSession(session: AuthSession | null): boolean {
  return session?.user.accountType === "STUDENT";
}

function useAccountSession() {
  const router = useRouter();
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const value = await loadAuthSession();
      if (value.user.requiredAction) {
        setSession(null);
        router.replace("/account/action-required");
        return;
      }
      setSession(value);
    } catch (err) {
      setSession(null);
      if (!(err instanceof ApiError) || err.status !== 401) setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [router]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const signOut = useCallback(async () => {
    setSigningOut(true);
    setError("");
    try {
      await logoutAccount();
      setSession(null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSigningOut(false);
    }
  }, []);
  return { session, setSession, loading, error, refresh, signOut, signingOut };
}

type AccountAccessMode = "login" | "register";
const accountBusyLabels: Record<AccountAccessMode, string> = {
  login: "Signing you in…",
  register: "Creating your account…",
};

function StudentAccountAccess({
  onAuthenticated,
  onBusyChange,
  formId,
}: {
  onAuthenticated: (session: AuthSession) => void;
  /** The visible submit buttons live outside this form, in the booking actions. */
  onBusyChange: (busy: AccountAccessMode | null) => void;
  formId: string;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [values, setValues] = useState({
    name: "",
    username: "",
    dateOfBirth: "",
    email: "",
    password: "",
    parentName: "",
  });
  const [busy, setBusy] = useState(false);
  const guardianApplies = mode === "register" && isMinorBirthDate(values.dateOfBirth, singaporeCivilDate());
  const [error, setError] = useState("");
  const [familyRequired, setFamilyRequired] = useState(false);
  const [legalAccepted, setLegalAccepted] = useState(false);
  const tabRefs = useRef<Record<"login" | "register", HTMLButtonElement | null>>({ login: null, register: null });
  function selectMode(next: "login" | "register") {
    setMode(next);
    setError("");
    setFamilyRequired(false);
    setLegalAccepted(false);
  }
  function handleModeKey(event: KeyboardEvent<HTMLButtonElement>, value: "login" | "register") {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "ArrowLeft" || event.key === "Home" ? "login" : "register";
    if (next !== value) selectMode(next);
    tabRefs.current[next]?.focus();
  }
  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (mode === "register" && !validPastDate(values.dateOfBirth)) {
      setError("Enter your complete date of birth.");
      setFamilyRequired(false);
      return;
    }
    if (mode === "register" && !legalAccepted) {
      setError("Please accept the Terms of Service and acknowledge the Privacy Notice.");
      setFamilyRequired(false);
      return;
    }
    setBusy(true);
    onBusyChange(mode);
    setError("");
    setFamilyRequired(false);
    // Stays busy while another page opens, so the form never looks idle again.
    let leaving = false;
    try {
      const email = values.email.trim().toLowerCase();
      const session =
        mode === "login"
          ? await loginStudentAccount({ email, password: values.password })
          : await registerStudentAccount({
              name: values.name.trim(),
              username: values.username.trim().toLowerCase(),
              dateOfBirth: values.dateOfBirth,
              email,
              password: values.password,
              ...(guardianApplies && values.parentName.trim()
                ? { parentName: values.parentName.trim() }
                : {}),
              termsAccepted: true,
              privacyNoticeAcknowledged: true,
              termsVersion: CURRENT_TERMS_VERSION,
              privacyPolicyVersion: CURRENT_PRIVACY_NOTICE_VERSION,
              policySetHash: CURRENT_LEGAL_POLICY_SET_HASH,
            });
      if (isMfaLoginChallenge(session)) {
        storeMfaLoginChallenge(session, `${window.location.pathname}${window.location.search}`);
        leaving = true;
        router.push('/auth/mfa');
        return;
      }
      if (session.user.requiredAction) {
        leaving = true;
        router.replace("/account/action-required");
        return;
      }
      if (mode === "register") markProductTourPending(session.user.id);
      onAuthenticated(session);
    } catch (err) {
      const details = err instanceof ApiError && err.details && typeof err.details === "object"
        ? err.details as { code?: string; reason?: string }
        : null;
      setFamilyRequired(details?.code === "PARENT_ACCOUNT_REQUIRED" || details?.reason === "PARENT_ACCOUNT_REQUIRED");
      setError(messageOf(err));
    } finally {
      if (!leaving) {
        setBusy(false);
        onBusyChange(null);
      }
    }
  }
  return (
    <section className={cn(panel, "overflow-hidden")}>
      <div className="border-b border-[#edf0e8] bg-[#fafbf7] p-2">
        <div className="grid grid-cols-2 gap-1" role="tablist" aria-label="Student account access">
          {(["login", "register"] as const).map((value) => (
            <button
              key={value}
              ref={(node) => { tabRefs.current[value] = node; }}
              type="button"
              role="tab"
              id={formId + "-" + value + "-tab"}
              aria-controls={formId}
              aria-selected={mode === value}
              tabIndex={mode === value ? 0 : -1}
              disabled={busy}
              onClick={() => selectMode(value)}
              onKeyDown={(event) => handleModeKey(event, value)}
              className={cn(
                "min-h-11 rounded-xl px-3 text-sm font-semibold transition",
                mode === value
                  ? "bg-white text-[#174c3c] shadow-sm"
                  : "text-[#59675c] hover:text-[#52644f]",
              )}
            >
              {value === "login" ? "Sign in" : "Create account"}
            </button>
          ))}
        </div>
      </div>
      <form id={formId} role="tabpanel" aria-labelledby={formId + "-" + mode + "-tab"} onSubmit={submitAccount} className="space-y-5 p-5 sm:p-7">
        <div>
          <h2 className="!text-base">
            {mode === "login" ? "Welcome back" : "Your personal account"}
          </h2>
          <p className="!mt-2 text-xs leading-relaxed text-[#59675c]">
            {mode === "login"
              ? "Sign in to book and keep every session in one secure place."
              : "Use your own details for this login. If you are an adult booking for a child, add the child separately in Family after signing in."}
          </p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          {mode === "register" && (
            <>
              <div>
                <label htmlFor={`${formId}-name`}>Full name</label>
                <input
                  id={`${formId}-name`}
                  className={field}
                  required
                  minLength={2}
                  maxLength={120}
                  autoComplete="name"
                  value={values.name}
                  onChange={(event) => setValues({ ...values, name: event.target.value })}
                />
              </div>
              <div>
                <label htmlFor={`${formId}-username`}>Username</label>
                <input
                  id={`${formId}-username`}
                  className={field}
                  required
                  minLength={3}
                  maxLength={30}
                  pattern="[a-z0-9_]{3,30}"
                  autoComplete="username"
                  placeholder="e.g. sam_player"
                  value={values.username}
                  onChange={(event) => setValues({ ...values, username: event.target.value.toLowerCase() })}
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor={`${formId}-date-of-birth`}>Your date of birth</label>
                <input
                  id={`${formId}-date-of-birth`}
                  className={field}
                  type="date"
                  required
                  min="1900-01-01"
                  max={singaporeCivilDate()}
                  autoComplete="bday"
                  value={values.dateOfBirth}
                  onChange={(event) => setValues({ ...values, dateOfBirth: event.target.value })}
                />
                <p className="!mt-1.5 text-[11px] leading-relaxed text-[#59675c]">Enter the date of birth of the person creating this login. Under-13s need an adult-managed Family profile; ages 13–17 may sign in but cannot book or pay directly yet.</p>
              </div>
            </>
          )}
          <div className={mode === "login" ? "sm:col-span-2" : ""}>
            <label htmlFor={`${formId}-email`}>Email address</label>
            <input
              id={`${formId}-email`}
              className={field}
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              value={values.email}
              onChange={(event) => setValues({ ...values, email: event.target.value })}
            />
          </div>
          <div className={mode === "login" ? "sm:col-span-2" : ""}>
            <div className="flex items-center justify-between gap-3"><label htmlFor={`${formId}-password`}>Password</label>{mode === 'login' && <Link href="/forgot-password" target="_blank" rel="noopener noreferrer" className="mb-[7px] text-xs font-semibold text-[#45673c] underline-offset-2 hover:underline">Forgot password?<span className="sr-only"> (opens in a new tab, so your booking stays here)</span></Link>}</div>
            <input
              id={`${formId}-password`}
              className={field}
              type="password"
              required
              minLength={mode === "register" ? 12 : 8}
              maxLength={72}
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              value={values.password}
              onChange={(event) => setValues({ ...values, password: event.target.value })}
            />
            {mode === "register" && (
              <p className="!mt-1.5 text-[11px] text-[#59675c]">Use at least 12 characters.</p>
            )}
          </div>
          {guardianApplies && (
            <div className="sm:col-span-2">
              <label htmlFor={`${formId}-parent`}>
                Parent or guardian <span className="font-normal text-[#59675c]">optional</span>
              </label>
              <input
                id={`${formId}-parent`}
                className={field}
                maxLength={120}
                value={values.parentName}
                onChange={(event) => setValues({ ...values, parentName: event.target.value })}
              />
            </div>
          )}
        </div>
        {mode === "register" && <fieldset className="rounded-xl border border-[#dfe7d8] bg-[#f3f7ef] p-4">
          <legend className="px-1 text-sm font-semibold text-[#304b39]">Before you create your account</legend>
          <label htmlFor={`${formId}-legal-acceptance`} className="!mb-0 flex cursor-pointer items-start gap-3 text-sm font-medium leading-6 text-[#304b39]">
            <input id={`${formId}-legal-acceptance`} type="checkbox" required checked={legalAccepted} onChange={event => { setLegalAccepted(event.target.checked); setError(""); }} disabled={busy} className="mt-1" />
            <span>I agree to the <Link href={POLICY_PATHS.terms} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">Terms of Service</Link> (version {CURRENT_TERMS_VERSION}) and acknowledge the <Link href={POLICY_PATHS.privacy} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">Privacy Notice</Link> (version {CURRENT_PRIVACY_NOTICE_VERSION}).</span>
          </label>
          <p className="!mt-3 text-xs leading-relaxed text-[#59675c]">This is required to create an account. It is not consent to marketing.</p>
        </fieldset>}
        {error && <div><ErrorNotice message={error} />{familyRequired && <p className="!mt-3 text-xs leading-relaxed text-[#6f6044]">Ask a parent or guardian to <Link href="/login?next=%2Ffamily" className="font-semibold underline underline-offset-2">sign in and open Family</Link> to create a managed child profile.</p>}</div>}
        <p role="status" className="sr-only">{busy ? accountBusyLabels[mode] : ""}</p>
        <p className="text-[11px] leading-relaxed text-[#59675c]">
          Your contact details are handled as described in the Privacy Notice and shared only as needed to provide and administer Courtly services.
        </p>
      </form>
    </section>
  );
}
export function CourtlyLogo({ light = false }: { light?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 text-[22px] font-bold tracking-[-1px] sm:gap-2.5 sm:text-[27px] sm:tracking-[-1.2px]",
        light ? "text-white" : "text-[#174c3c]",
      )}
    >
      <span
        className={cn(
          "flex h-7 w-7 items-center justify-center rounded-full sm:h-8 sm:w-8",
          light ? "bg-[#d6e7b7] text-[#174c3c]" : "bg-[#174c3c] text-[#d8e9bb]",
        )}
      >
        <CircleDot
          className="h-6 w-6 sm:h-[26px] sm:w-[26px]"
          strokeWidth={1.4}
        />
      </span>
      Courtly
      <span className="-ml-1 mt-2 h-1.5 w-1.5 rounded-full bg-[#a6bb7d]" />
    </span>
  );
}
export function PublicShell({
  business,
  children,
  homeHref,
}: {
  business?: PublicBookingBusiness;
  children: ReactNode;
  homeHref?: string;
}) {
  const href = homeHref ?? "/login";
  return (
    <div
      className="min-h-screen overflow-x-clip bg-[#f6f7f4] text-[#1c3029] [&_label.sr-only]:!absolute [&_label.sr-only]:!m-[-1px] [&_label.sr-only]:!h-px [&_label.sr-only]:!w-px [&_label.sr-only]:!overflow-hidden"
      style={
        business?.color?.startsWith("#")
          ? { borderTop: `4px solid ${business.color}` }
          : undefined
      }
    >
      <header className="sticky top-0 z-40 border-b border-[#e5e9e4] bg-white/95 backdrop-blur-xl">
        <div className="!mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:min-h-20 sm:px-8">
          <Link
            className="inline-flex min-h-11 items-center"
            href={href}
            aria-label="Back to Courtly"
          >
            <CourtlyLogo />
            <span className="ml-2 hidden text-xs font-semibold text-[#59675c] lg:inline">Back to Courtly</span>
          </Link>
          <div className="flex min-w-0 items-center gap-3">
            <span className="hidden text-xs text-[#59675c] md:block">
              A little less admin. A lot more play.
            </span>
            {business && (
              <span className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#e5e9e4] bg-[#f6f8f2] px-2.5 py-1.5 text-[10px] font-medium text-[#59675c] sm:px-3 sm:text-[11px]">
                <ShieldCheck size={13} /> Student account required
              </span>
            )}
          </div>
        </div>
      </header>
      {children}
      <footer className="!mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-5 py-8 text-[11px] text-[#59675c] sm:flex-row sm:px-8">
        <span>Thoughtfully powered by Courtly</span>
        {business && <span>{business.name} · {business.timezone.replaceAll("_", " ")}</span>}
      </footer>
    </div>
  );
}

function Loading({ text = "Getting everything ready…" }: { text?: string }) {
  return (
    <div
      role="status"
      className="flex min-h-72 flex-col items-center justify-center gap-4 text-sm text-[#59675c]"
    >
      <LoaderCircle className="animate-spin text-[#174c3c]" size={26} />
      <span>{text}</span>
    </div>
  );
}
function ErrorNotice({
  message,
  conflicts = [],
}: {
  message: string;
  conflicts?: { date: string; reason: string }[];
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-[#eedbd5] bg-[#fff7f3] p-4 text-sm leading-relaxed text-[#925541]"
    >
      <div className="flex items-start gap-2.5">
        <Info size={17} className="!mt-0.5 shrink-0" />
        <span>{message}</span>
      </div>
      {conflicts.length > 0 && (
        <ul className="!mt-3 space-y-2 pl-7">
          {conflicts.map((conflict, i) => (
            <li key={`${conflict.date}-${i}`}>
              <strong>{conflict.date}</strong> — {conflict.reason}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
function DetailRow({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="!mt-0.5 text-[#59675c]">{icon}</span>
      <div className="min-w-0">
        <p className="text-[10px] font-medium uppercase tracking-wider text-[#59675c]">
          {title}
        </p>
        <div className="!mt-1 text-sm leading-relaxed text-[#415244]">
          {children}
        </div>
      </div>
    </div>
  );
}
function VenueNotice({ location }: { location?: PublicLocation }) {
  if (!isPendingVenue(location)) return null;
  return (
    <div className="flex gap-3 rounded-2xl border border-[#e8d9b4] bg-[#fff9e9] p-4 text-xs leading-relaxed text-[#7c6636]">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#f4e8c5] text-[#6b5320]">
        <Info size={16} />
      </span>
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-[1.3px] text-[#6b5320]">
          Venue confirmation required
        </p>
        <strong className="!mt-1 block font-semibold text-[#6f5b30]">
          {venueMessage}
        </strong>
        <p className="!mt-1">
          Your coach will confirm the venue separately. This is a request for a
          lesson, not a facility reservation.
        </p>
      </div>
    </div>
  );
}

/** What to do about a day without open times: go straight to the next one. */
function EmptyDayNextStep({
  date,
  timezone,
  state,
  onChoose,
  onChangePlace,
}: {
  date: string;
  timezone: string;
  state: NextAvailableState | null;
  onChoose: (slot: Slot) => void;
  onChangePlace: () => void;
}) {
  const text = cn("!mx-auto !mt-2 max-w-xs text-xs leading-relaxed", quietText);
  if (!state || state.loading)
    return <p role="status" className={text}>Looking for the next open time…</p>;
  if (state.error)
    return <p className={text}>Try another day, coach or place.</p>;
  const next = nextOpenSlot(state.slots, date, timezone);
  if (!next)
    return (
      <>
        <p role="status" className={text}>We couldn’t find an open time in the next four weeks with this coach and place.</p>
        <button type="button" className={cn(secondary, "!mt-4")} onClick={onChangePlace}>Change coach or place</button>
      </>
    );
  const when = `${shortDate(next.startAt, timezone)} at ${time(next.startAt, timezone)}`;
  return (
    <>
      <p role="status" className={text}>
        {dateKey(next.startAt, timezone) < date ? "There is an earlier open time:" : "The next open time is"} {when}.
      </p>
      <button type="button" className={cn(button, "!mt-4")} onClick={() => onChoose(next)}>
        Go to {when}
      </button>
    </>
  );
}

function DateSlots({
  date,
  onDateChange,
  slots,
  loading,
  error,
  onRetry,
  selected,
  onSelect,
  timezone,
  minimumDate,
  nextOpen,
  onChooseNextOpen,
  onChangePlace,
}: {
  date: string;
  onDateChange: (date: string) => void;
  slots: Slot[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  selected: string;
  onSelect: (slot: Slot) => void;
  timezone: string;
  minimumDate: string;
  /** The next open time, looked up only when the chosen day has none. */
  nextOpen: NextAvailableState | null;
  onChooseNextOpen: (slot: Slot) => void;
  onChangePlace: () => void;
}) {
  const [week, setWeek] = useState(date || minimumDate);
  const [showAllTimes, setShowAllTimes] = useState(false);
  const timesId = useId();
  // A date chosen from outside the week strip (a link or "Next available")
  // brings its week into view, so the selected day is never off-screen.
  useEffect(() => {
    if (!date) return;
    setWeek((current) => (date < current || date > plusDays(current, 6) ? date : current));
  }, [date]);
  useEffect(() => setShowAllTimes(false), [date]);
  const dates = Array.from({ length: 7 }, (_, i) => plusDays(week, i));
  const available = slots.filter((slot) => slot.available);
  const collapsedTimes = available.filter((candidate, index) => index < 8 || candidate.startAt === selected);
  const visibleTimes = showAllTimes ? available : collapsedTimes;
  return (
    <div className="space-y-6">
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="!text-base !font-semibold">
          {dayLabel(week, { month: "long", year: "numeric" })}
        </h3>
        <div className="grid w-full min-w-0 grid-cols-[44px_44px_minmax(0,1fr)] gap-2 sm:w-auto sm:grid-cols-[44px_44px_146px]">
          <button
            type="button"
            className={cn(secondary, "!h-11 !min-h-11 !w-11 !px-0 !py-0")}
            disabled={week <= minimumDate}
            onClick={() =>
              setWeek(
                plusDays(week, -7) < minimumDate
                  ? minimumDate
                  : plusDays(week, -7),
              )
            }
            aria-label="Previous week"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            className={cn(secondary, "!h-11 !min-h-11 !w-11 !px-0 !py-0")}
            onClick={() => setWeek(plusDays(week, 7))}
            aria-label="Next week"
          >
            <ChevronRight size={18} />
          </button>
          <div className="min-w-0 overflow-hidden rounded-xl">
            <label htmlFor="booking-date" className="!mb-0 sr-only">
              Choose a date
            </label>
            <input
              id="booking-date"
              aria-label="Choose a date"
              type="date"
              value={date}
              min={minimumDate}
              onChange={(event) => {
                if (event.target.value && event.target.value >= minimumDate) {
                  onDateChange(event.target.value);
                  setWeek(event.target.value);
                }
              }}
              className="!block !min-h-11 !w-full !min-w-0 !max-w-full !rounded-xl !px-2.5 !py-2 !text-base sm:!text-xs"
            />
          </div>
        </div>
      </div>
      <div className="-mx-5 flex snap-x snap-mandatory gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:grid sm:grid-cols-7 sm:px-0">
        {dates.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => onDateChange(key)}
            aria-pressed={date === key}
            aria-label={dayLabel(key, {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
            className={cn(
              "flex min-h-[76px] w-[54px] shrink-0 snap-start flex-col items-center justify-center gap-1.5 rounded-xl border px-1 py-2.5 transition sm:w-auto",
              date === key
                ? "border-[#174c3c] bg-[#174c3c] text-white shadow-sm"
                : "border-[#e5e9e4] bg-white text-[#59675c] hover:border-[#a1b397] hover:bg-[#f8faf5]",
            )}
          >
            <span className="text-[10px] font-medium uppercase tracking-wide sm:text-xs sm:normal-case sm:tracking-normal">
              {dayLabel(key, { weekday: "short" })}
            </span>
            <span
              className={cn(
                "text-xl font-semibold",
                date !== key && "text-[#3b5140]",
              )}
            >
              {dayLabel(key, { day: "numeric" })}
            </span>
          </button>
        ))}
      </div>
      <div className="border-t border-[#eef0eb] pt-5" aria-busy={loading}>
        <div className="!mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="!text-sm">Available start times</h3>
          <span className="flex items-center gap-1 text-[11px] text-[#59675c]">
            <Clock3 size={12} /> {timezone.replaceAll("_", " ")}
          </span>
        </div>
        <p role="status" aria-live="polite" className="sr-only">
          {loading ? 'Checking availability.' : error ? 'Available times could not be loaded.' : available.length === 1 ? '1 available time loaded.' : available.length + ' available times loaded.'}
        </p>
        {loading ? (
          <div
            role="status"
            className="flex min-h-28 items-center justify-center gap-2 py-8 text-sm text-[#59675c]"
          >
            <LoaderCircle size={17} className="animate-spin" />
            Checking availability…
          </div>
        ) : error ? (
          <div className="space-y-3">
            <ErrorNotice message={error} />
            <button type="button" className={secondary} onClick={onRetry}>
              <RefreshCw size={15} />
              Retry availability
            </button>
          </div>
        ) : available.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#dfe6db] bg-[#f8faf5] px-5 py-9 text-center">
            <CalendarDays
              size={28}
              strokeWidth={1.5}
              className="!mx-auto mb-3 text-[#59675c]"
            />
            <h3 className="!text-sm">No open times on this day</h3>
            <EmptyDayNextStep
              date={date}
              timezone={timezone}
              state={nextOpen}
              onChoose={onChooseNextOpen}
              onChangePlace={onChangePlace}
            />
            <button
              type="button"
              onClick={() => {
                const next = plusDays(date, 1);
                onDateChange(next);
                if (!dates.includes(next)) setWeek(next);
              }}
              className="!mt-2 inline-flex min-h-11 items-center gap-1.5 px-2 text-xs font-semibold text-[#174c3c]"
            >
              Try the next day <ArrowRight size={14} />
            </button>
          </div>
        ) : (
          <>
          <div id={timesId} role="radiogroup" aria-label="Available start times" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {visibleTimes.map((slot) => (
              <button
                key={slot.startAt}
                type="button"
                role="radio"
                aria-checked={selected === slot.startAt}
                onClick={() => onSelect(slot)}
                className={cn(
                  "flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-3 text-sm font-semibold transition sm:px-2",
                  selected === slot.startAt
                    ? "border-[#174c3c] bg-[#e8eee9] text-[#174c3c] ring-1 ring-[#174c3c]"
                    : "border-[#e5e9e4] bg-white text-[#5b6c58] hover:border-[#9eaf94]",
                )}
              >
                <span className="whitespace-nowrap">
                  {time(slot.startAt, timezone)}
                </span>
                {slot.placesRemaining > 1 && (
                  <span className="text-[9px] font-normal text-[#59675c]">
                    {slot.placesRemaining} places left
                  </span>
                )}
              </button>
            ))}
          </div>
          {collapsedTimes.length < available.length && (
            <SeeMoreButton
              expanded={showAllTimes}
              onToggle={() => setShowAllTimes((value) => !value)}
              controls={timesId}
              hiddenCount={available.length - visibleTimes.length}
              noun="times"
              className="!mt-2"
            />
          )}
          </>
        )}
      </div>
    </div>
  );
}

/** Shown while the booking page's query-string preselection is resolved. */
export function PublicBookingLoading() {
  return (
    <PublicShell>
      <Loading text="Finding your next great class…" />
    </PublicShell>
  );
}

export function PublicBooking({ slug }: { slug: string }) {
  const account = useAccountSession();
  const [data, setData] = useState<PublicBusiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [clubMissing, setClubMissing] = useState(false);
  const [authBusy, setAuthBusy] = useState<AccountAccessMode | null>(null);
  const [step, setStep] = useState(0);
  const [serviceId, setServiceId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [instructorId, setInstructorId] = useState("");
  const [date, setDate] = useState("");
  const [slot, setSlot] = useState<Slot | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState("");
  const [slotsVersion, setSlotsVersion] = useState(0);
  // Which request `slots` answers, so "no times" is never said too early.
  const [loadedSlotsKey, setLoadedSlotsKey] = useState("");
  const [bookingContact, setBookingContact] = useState({
    phone: "",
    parentName: "",
  });
  const [bookingChildren, setBookingChildren] = useState<FamilyBookingChild[]>([]);
  const [bookingChildrenLoading, setBookingChildrenLoading] = useState(false);
  const [bookingChildrenError, setBookingChildrenError] = useState("");
  const [playerId, setPlayerId] = useState<"self" | string>("self");
  const [familyBookingActionRequired, setFamilyBookingActionRequired] = useState(false);
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [repeatWeeks, setRepeatWeeks] = useState(1);
  const [requestedPackageId, setRequestedPackageId] = useState("");
  const [selectedPackage, setSelectedPackage] = useState<AccountPackage | null>(null);
  const [packageNotice, setPackageNotice] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [conflicts, setConflicts] = useState<
    { date: string; reason: string }[]
  >([]);
  const [result, setResult] = useState<BookingResult | FamilyChildBookingResult | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // "Book again" and search links arrive with a Class, coach, venue and
  // sometimes an exact slot. They are suggestions: applied once, and only
  // where the catalogue can still book them.
  const searchParams = useSearchParams();
  const preselection = useMemo(() => parseBookingPreselection(searchParams), [searchParams]);
  // A further booking made after the receipt is an ordinary visit again.
  const [attributionCleared, setAttributionCleared] = useState(false);
  const bookingSource = attributionCleared ? "DIRECT" : preselection.source;
  const rebooking = bookingSource === "REBOOK";
  // Choices live in the page address, so they are written back only after the
  // ones it arrived with have been checked against the live catalogue.
  const [selectionReady, setSelectionReady] = useState(false);
  // Set while an exact time from the address is checked before its step opens.
  const [restoringStep, setRestoringStep] = useState<number | null>(null);
  const pendingStart = useRef<{ startAt: string; date: string } | null>(null);
  const [banner, setBanner] = useState<{ title: string; text: string } | null>(null);
  const [missedStartAt, setMissedStartAt] = useState("");
  const [clubDetailsOpen, setClubDetailsOpen] = useState<boolean | null>(null);
  const [nextAvailable, setNextAvailable] = useState<NextAvailableState | null>(null);
  const nextAvailableKey = useRef("");
  const [waitlistSlot, setWaitlistSlot] = useState<Slot | null>(null);
  const [waitlistEntries, setWaitlistEntries] = useState<Record<string, AccountWaitlistEntry>>({});
  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    setClubMissing(false);
    try {
      const value = await loadPublicBusiness(slug);
      setData(value);
      setDate((current) => current || dateKey(new Date(), value.business.timezone));
    } catch (error) {
      setClubMissing(error instanceof ApiError && error.status === 404);
      setLoadError(messageOf(error));
    } finally {
      setLoading(false);
    }
  }, [slug]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!data || selectionReady) return;
    setSelectionReady(true);
    const resolved = resolveBookingPreselection(data, preselection);
    const zone = data.business.timezone;
    const requestedStep = bookingStepIndex(searchParams.get("step"));
    let when: string | undefined;
    if (resolved.serviceId) {
      setServiceId(resolved.serviceId);
      setLocationId(resolved.locationId);
      setInstructorId(resolved.instructorId);
      setRepeatWeeks(parseRepeatWeeks(searchParams.get("weeks")));
      const wantedStartAt = resolved.complete ? preselection.startAt : undefined;
      const day = resolved.complete ? preselectedDate(preselection, zone, dateKey(new Date(), zone)) : null;
      if (day) setDate(day);
      if (wantedStartAt) {
        when = `${shortDate(wantedStartAt, zone)} at ${time(wantedStartAt, zone)}`;
        if (day) {
          pendingStart.current = { startAt: wantedStartAt, date: day };
          if (requestedStep !== null && requestedStep >= 3) setRestoringStep(restoredBookingStep(requestedStep, 3));
        } else setMissedStartAt(wantedStartAt);
      }
      setStep(restoredBookingStep(requestedStep, resolved.complete ? 2 : 1));
    }
    if (preselection.source === "DIRECT" && requestedStep !== null) {
      const notice = restoredSelectionNotice(resolved);
      setBanner(notice ? { title: "Please choose again", text: notice } : null);
      return;
    }
    setBanner(preselectionBanner({
      source: preselection.source,
      resolved,
      serviceName: data.services.find((value) => value.id === resolved.serviceId)?.name,
      coachName: data.instructors.find((value) => value.id === resolved.instructorId)?.name,
      venueName: data.locations.find((value) => value.id === resolved.locationId)?.name,
      when,
    }));
  }, [data, preselection, searchParams, selectionReady]);
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("packageId")?.trim() ?? "";
    setRequestedPackageId(value);
  }, []);
  useEffect(() => {
    const session = account.session;
    if (!session || !isStudentSession(session)) return;
    setBookingContact({
      phone: session.user.phone ?? "",
      parentName: session.user.parentName ?? "",
    });
  }, [account.session]);
  const commerceUnavailable = account.session?.user.capabilities?.commerce === false;
  const canUseCommerce = !commerceUnavailable;
  const canManageFamily = account.session?.user.accountType !== "CLUB"
    && account.session?.user.capabilities?.familyManagement === true;
  const canBookSelf = isStudentSession(account.session) && canUseCommerce;
  const selectedChild = playerId === "self"
    ? null
    : bookingChildren.find((child) => child.id === playerId) ?? null;
  const bookingForChild = !!selectedChild;
  const guardianApplies = !bookingForChild && asksForGuardian(account.session?.user);
  const canBookSelectedPlayer = bookingForChild ? canManageFamily : canBookSelf;
  useEffect(() => {
    if (account.loading || !canManageFamily) {
      setBookingChildren([]);
      setBookingChildrenError("");
      if (!canBookSelf) setPlayerId("self");
      return;
    }
    let ignore = false;
    setBookingChildrenLoading(true);
    setBookingChildrenError("");
    loadFamilyBookingChildren()
      .then(({ children }) => {
        if (ignore) return;
        setBookingChildren(children);
        setPlayerId((current) => {
          if (current !== "self" && children.some((child) => child.id === current)) return current;
          return canBookSelf ? "self" : children[0]?.id ?? "self";
        });
      })
      .catch((error) => {
        if (ignore) return;
        setBookingChildren([]);
        setPlayerId("self");
        // An adult who cannot use Family yet (an unverified email, say) has no
        // child to choose; that is not a problem with booking for themselves.
        setBookingChildrenError(canBookSelf && isFamilyBookingAuthorityError(error) ? "" : familyBookingErrorMessage(error));
      })
      .finally(() => { if (!ignore) setBookingChildrenLoading(false); });
    return () => { ignore = true; };
  }, [account.loading, canBookSelf, canManageFamily]);
  function selectPlayer(next: "self" | string) {
    setPlayerId(next);
    setAgreed(false);
    setSubmitError("");
    setFamilyBookingActionRequired(false);
    if (next !== "self") {
      setRequestedPackageId("");
      setSelectedPackage(null);
      setPackageNotice("Class packages cannot be used for a guardian booking. No payment is collected here.");
      dropPackageFromAddress();
    } else {
      setPackageNotice("");
    }
  }
  useEffect(() => {
    if (!bookingForChild) return;
    setRequestedPackageId("");
    setSelectedPackage(null);
    setPackageNotice("Class packages cannot be used for a guardian booking. No payment is collected here.");
    dropPackageFromAddress();
  }, [bookingForChild]);
  useEffect(() => {
    if (bookingForChild || !requestedPackageId || !data || account.loading || !canUseCommerce) {
      setSelectedPackage(null);
      if (!bookingForChild) setPackageNotice("");
      return;
    }
    if (!isStudentSession(account.session)) {
      setSelectedPackage(null);
      setPackageNotice(account.session ? "Sign in with a student account to use this package." : "Sign in to verify and use this class package.");
      return;
    }
    let ignore = false;
    setPackageNotice("Checking your class package…");
    loadAccountPackages()
      .then(({ packages }) => {
        if (ignore) return;
        const requested = packages.find(item => item.id === requestedPackageId && item.business.slug === data.business.slug) ?? null;
        const coversSelectedClass = !!serviceId && (
          requested?.offerId
            ? requested.serviceIds.includes(serviceId)
            : !requested?.serviceId || requested.serviceId === serviceId
        );
        const value = requested && requested.state === "ACTIVE" && requested.paid && requested.remainingCredits > 0
          && coversSelectedClass ? requested : null;
        setSelectedPackage(value);
        setPackageNotice(value
          ? value.remainingCredits >= repeatWeeks
            ? `${value.name} will use ${packageCreditLabel(repeatWeeks)} for this booking.`
            : `${value.name} has ${packageCreditLabel(value.remainingCredits)} left. This booking needs ${packageCreditLabel(repeatWeeks)}.`
          : requested && !serviceId
            ? `Choose a class covered by ${requested.name}.`
            : "That package is not eligible for this class. The standard price will apply.");
      })
      .catch(() => {
        if (!ignore) {
          setSelectedPackage(null);
          setPackageNotice("We could not verify that package. The standard price will apply.");
        }
      });
    return () => { ignore = true; };
  }, [account.loading, account.session, bookingForChild, canUseCommerce, data, requestedPackageId, repeatWeeks, serviceId]);

  const bookingPath = `/book/${encodeURIComponent(slug)}`;
  // A time still being checked is kept, so a refresh meanwhile loses nothing.
  const addressStartAt = slot?.startAt ?? pendingStart.current?.startAt ?? "";
  const selectionSearch = (atStep: number, current: string) => bookingSelectionSearch(current, {
    step: atStep, serviceId, locationId, instructorId, date, repeatWeeks, startAt: addressStartAt,
  });
  const returnPath = bookingPath + (serviceId ? selectionSearch(step, searchParams.toString()) : "");
  const shellHomeHref = account.loading
    ? `/login?${new URLSearchParams({ next: returnPath })}`
    : account.session?.user.accountType === "STUDENT"
      ? `/manage?${new URLSearchParams({ slug, tab: "home" })}`
      : account.session
        ? "/"
        : `/login?${new URLSearchParams({ next: returnPath })}`;
  const slotsKey = [slug, serviceId, locationId, instructorId, date, slotsVersion].join("|");
  useEffect(() => {
    if (!serviceId || !locationId || !instructorId || !date) return;
    let ignore = false;
    setSlotsLoading(true);
    setLoadedSlotsKey("");
    setSlotsError("");
    setSlots([]);
    setSlot(null);
    loadSlots(slug, { serviceId, locationId, instructorId, date })
      .then((value) => {
        if (ignore) return;
        setSlots(value.slots);
        setLoadedSlotsKey(slotsKey);
        const wanted = pendingStart.current;
        if (!wanted) return;
        pendingStart.current = null;
        // A person who moved to another day meanwhile has chosen for themselves.
        if (wanted.date !== date) return;
        const match = value.slots.find((candidate) => sameInstant(candidate.startAt, wanted.startAt));
        if (match?.available) {
          setSlot(match);
          if (restoringStep !== null) setStep(restoringStep);
        } else setMissedStartAt(wanted.startAt);
      })
      .catch((error) => {
        if (!ignore) setSlotsError(messageOf(error));
      })
      .finally(() => {
        if (ignore) return;
        setSlotsLoading(false);
        setRestoringStep(null);
      });
    return () => {
      ignore = true;
    };
    // `restoringStep` is set in the same update as the choices that start this
    // request, so it is deliberately not a reason to ask for the times again.
  }, [slug, serviceId, locationId, instructorId, date, slotsVersion]);
  const dayIsEmpty = step === 2 && loadedSlotsKey === slotsKey && !slots.some((candidate) => candidate.available);
  useEffect(() => {
    if (!serviceId || !locationId || !instructorId) {
      nextAvailableKey.current = "";
      setNextAvailable(null);
      return;
    }
    // Re-booking leads with the next open times; otherwise they are looked up
    // only once a chosen day turns out to be empty.
    if (!rebooking && !dayIsEmpty) return;
    const key = [slug, serviceId, locationId, instructorId, slotsVersion].join("|");
    if (nextAvailableKey.current === key) return;
    nextAvailableKey.current = key;
    setNextAvailable({ loading: true, slots: [], error: "" });
    loadNextAvailableSlots(slug, { serviceId, instructorId, locationId, limit: 5 })
      .then((value) => {
        if (nextAvailableKey.current === key) setNextAvailable({ loading: false, slots: value.slots.filter((candidate) => candidate.available !== false).slice(0, 5), error: "" });
      })
      .catch((error) => {
        if (nextAvailableKey.current === key) setNextAvailable({ loading: false, slots: [], error: messageOf(error) });
      });
  }, [rebooking, dayIsEmpty, slug, serviceId, locationId, instructorId, slotsVersion]);

  const service = data?.services.find((value) => value.id === serviceId);
  const location = data?.locations.find((value) => value.id === locationId);
  const instructor = data?.instructors.find(
    (value) => value.id === instructorId,
  );
  const mapping = service?.locations.find(
    (value) => value.locationId === locationId,
  );
  const price = mapping?.price ?? service?.price ?? 0;
  const duration = mapping?.duration ?? service?.duration ?? 0;
  const packageCreditsNeeded = repeatWeeks;
  const packageCreditsAvailable = selectedPackage?.remainingCredits ?? 0;
  const packageCreditsEnough = !!selectedPackage && !!slot && packageCoversOccurrences(
    selectedPackage, slot.startAt, packageCreditsNeeded, data?.business.timezone ?? "Asia/Singapore",
  );
  const packageExpiresBeforeLastClass = !!selectedPackage && !!slot
    && packageCreditsAvailable >= packageCreditsNeeded && !packageCreditsEnough;
  const packageSummaryTitle = selectedPackage
    ? packageCreditsEnough
      ? "Package coverage"
      : "Package credit check"
    : `Total · ${classCountLabel(repeatWeeks)}`;
  const packageSummaryValue = selectedPackage
    ? packageCreditLabel(packageCreditsNeeded)
    : money(price * repeatWeeks, data?.business.currency);
  const packageSummaryNote = selectedPackage
    ? packageCreditsEnough
      ? `${selectedPackage.name} will use ${packageCreditLabel(packageCreditsNeeded)} for this booking. No new payment is due here.`
      : packageExpiresBeforeLastClass
        ? `${selectedPackage.name} expires before the final weekly class.`
        : `${selectedPackage.name} has ${packageCreditLabel(packageCreditsAvailable)} left. This booking needs ${packageCreditLabel(packageCreditsNeeded)}.`
    : null;
  function useStandardPrice() {
    setRequestedPackageId("");
    setSelectedPackage(null);
    setPackageNotice("The standard class price will apply.");
    setAgreed(false);
    dropPackageFromAddress();
  }
  const eligibleLocations =
    data?.locations.filter(
      (value) =>
        value.active &&
        service?.locations.some(
          (item) =>
            item.locationId === value.id &&
            item.instructorIds.some((id) =>
              data.instructors.some((coach) => coach.id === id && coach.active),
            ),
        ),
    ) ?? [];
  const eligibleInstructors =
    data?.instructors.filter(
      (value) => value.active && mapping?.instructorIds.includes(value.id),
    ) ?? [];
  const timezone = data?.business.timezone ?? "Asia/Singapore";
  const today = dateKey(new Date(), timezone);
  const currentYear = Number(today.slice(0, 4));
  // Only a signed-in, self-managed student may queue for themselves; a visitor
  // is asked to sign in first. Guardians cannot waitlist a child.
  const waitlistMode: "join" | "sign-in" | null =
    service?.type !== "GROUP" || account.loading
      ? null
      : !account.session
        ? "sign-in"
        : !bookingForChild && isStudentSession(account.session)
            && account.session.user.accountControl !== "GUARDIAN_MANAGED" && canUseCommerce
          ? "join"
          : null;
  const fullSlots = waitlistMode && !slotsLoading && !slotsError ? fullGroupSlots(slots, service?.type) : [];
  const waitlistKey = (startAt: string) => `${serviceId}|${instructorId}|${locationId}|${Date.parse(startAt)}`;
  const missedSlot = missedStartAt ? slots.find((candidate) => sameInstant(candidate.startAt, missedStartAt)) : undefined;
  const venueConfirmation: VenueConfirmation = location
    ? isPendingVenue(location) ? "SELECTED" : "NONE"
    : data?.locations.some((value) => value.active && value.requiresApproval) ? "SOME" : "NONE";
  const canContinue = (canUseCommerce || canManageFamily) && (
    step === 0
      ? !!serviceId
      : step === 1
        ? !!locationId && !!instructorId
        : step === 2
          ? !!slot && !slotsLoading
          : step === 3
            ? canBookSelectedPlayer
            : !selectedPackage || packageCreditsEnough
  );
  const continueHint = step === 0 && !serviceId
    ? "Choose a class above to continue."
    : step === 1 && (!locationId || !instructorId)
      ? "Choose both a place and a coach to continue."
      : step === 2 && !slot
        ? slotsLoading ? "Checking available times…" : "Choose an available time to continue."
        : step === 3 && bookingChildrenError && !canBookSelf
          ? bookingChildrenError
        : step === 3 && !canBookSelectedPlayer
          ? bookingChildrenLoading
            ? "Loading children you can book for…"
            : "Choose an eligible player to continue."
        : step === 4 && selectedPackage && !packageCreditsEnough
          ? packageExpiresBeforeLastClass
            ? "This package expires before the final weekly class. Choose fewer weeks or continue without it."
            : "Choose fewer weekly classes or continue without this package."
        : "";
  const actionLabel =
    step === 3
      ? "Review booking"
      : step === 4
        ? isPendingVenue(location)
          ? "Request booking"
          : "Confirm booking"
        : "Continue";
  const mobilePrice = !service
    ? ""
    : bookingForChild || !selectedPackage
      ? money(price * repeatWeeks, data?.business.currency)
      : packageSummaryValue;
  // The latest choice made; what is still missing is said once, by the hint.
  const mobileSummary = step === 4 && isPendingVenue(location)
    ? "Venue arranged separately"
    : step >= 3
      ? classCountLabel(repeatWeeks)
      : slot && step === 2
        ? `${shortDate(slot.startAt, timezone)} · ${time(slot.startAt, timezone)}`
        : location && instructor && step > 0
          ? `${location.name} · ${instructor.name}`
          : service?.name ?? "";

  function showStep(next: number) {
    setStep(next);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }
  function goTo(next: number) {
    if (next > step && !canUseCommerce && !canManageFamily) return;
    setSubmitError("");
    setConflicts([]);
    const behind = stepsBehind();
    if (next > step) {
      const search = selectionSearch(next, window.location.search);
      window.history.pushState({ bookingSteps: [...behind, step] }, "", window.location.pathname + search);
      showStep(next);
      return;
    }
    const distance = historyDistanceToStep(behind, next);
    // The page's Back takes the same path as the browser's; popstate shows the step.
    if (distance) window.history.go(-distance);
    else {
      replaceAddressSearch(selectionSearch(next, window.location.search), behind.filter((value) => value < next));
      showStep(next);
    }
  }
  // Keep the address in step with the choices, so a refresh, two-step sign-in
  // or a return from another page finds them again. Only a changed choice may
  // write: on Back the router renders once with the old step, and rewriting the
  // entry then would undo the move.
  useEffect(() => {
    if (!selectionReady || result) return;
    replaceAddressSearch(selectionSearch(step, window.location.search));
    // `selectionSearch` is made of exactly the values listed here.
  }, [selectionReady, result, step, serviceId, locationId, instructorId, date, repeatWeeks, addressStartAt]);
  const detailsReady = canBookSelectedPlayer && (location?.type !== "HOME" || !!address.trim());
  const historyView = useRef({ furthest: 0, finished: false, showStep, selectionSearch });
  useEffect(() => {
    const furthest = furthestBookingStep({ serviceId, locationId, instructorId, startAt: slot?.startAt ?? "" });
    historyView.current = { furthest: furthest === 3 && detailsReady ? 4 : furthest, finished: !!result, showStep, selectionSearch };
  });
  useEffect(() => {
    function onPopState() {
      if (window.location.pathname !== bookingPath) return;
      const view = historyView.current;
      if (view.finished) {
        // A finished booking has no steps to return to.
        replaceAddressSearch(finishedBookingSearch(window.location.search), []);
        // The browser restores that entry's old scroll position; show the receipt's top.
        requestAnimationFrame(() => window.scrollTo({ top: 0 }));
        return;
      }
      const requested = bookingStepIndex(new URLSearchParams(window.location.search).get("step")) ?? 0;
      const next = Math.min(requested, view.furthest);
      // Forward to a step whose choices have since changed stops short of it.
      if (next !== requested) replaceAddressSearch(view.selectionSearch(next, window.location.search));
      view.showStep(next);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [bookingPath]);
  useEffect(() => {
    if (!result) return;
    // Return to the entry this booking started on, so Back from the receipt
    // leaves the page instead of reopening the steps of a booked session.
    const behind = stepsBehind();
    if (behind.length) window.history.go(-behind.length);
    else replaceAddressSearch(finishedBookingSearch(window.location.search), []);
  }, [result]);
  function chooseService(value: Service) {
    setServiceId(value.id);
    setLocationId("");
    setInstructorId("");
    setSlot(null);
    setAgreed(false);
    if (selectedPackage && !selectedPackage.serviceIds.includes(value.id) && selectedPackage.serviceId !== value.id) {
      setSelectedPackage(null);
    }
    const valid = value.locations.filter(
      (item) =>
        data?.locations.some(
          (place) => place.id === item.locationId && place.active,
        ) &&
        item.instructorIds.some((id) =>
          data?.instructors.some((coach) => coach.id === id && coach.active),
        ),
    );
    if (valid.length === 1) {
      setLocationId(valid[0].locationId);
      const coaches = valid[0].instructorIds.filter((id) =>
        data?.instructors.some((coach) => coach.id === id && coach.active),
      );
      if (coaches.length === 1) setInstructorId(coaches[0]);
    }
  }
  function chooseLocation(id: string) {
    setLocationId(id);
    setSlot(null);
    setAgreed(false);
    const nextMapping = service?.locations.find(
      (value) => value.locationId === id,
    );
    const coaches =
      data?.instructors.filter(
        (value) =>
          value.active && nextMapping?.instructorIds.includes(value.id),
      ) ?? [];
    setInstructorId(
      coaches.some((value) => value.id === instructorId)
        ? instructorId
        : coaches.length === 1
          ? coaches[0].id
          : "",
    );
  }
  function chooseNextAvailable(candidate: Slot) {
    const key = dateKey(candidate.startAt, timezone);
    setAgreed(false);
    setMissedStartAt("");
    if (key === date && !slotsLoading) {
      setSlot(slots.find((value) => value.available && sameInstant(value.startAt, candidate.startAt)) ?? candidate);
      return;
    }
    // The day's grid reloads first; the slot is selected once it arrives.
    pendingStart.current = { startAt: candidate.startAt, date: key };
    setDate(key);
  }
  async function confirmWaitlist(): Promise<AccountWaitlistEntry> {
    const target = waitlistSlot;
    if (!target) throw new Error("Choose a full time to join its waitlist.");
    try {
      const { entry } = await joinWaitlist(slug, { serviceId, instructorId, locationId, startAt: target.startAt });
      setWaitlistEntries((current) => ({ ...current, [waitlistKey(target.startAt)]: entry }));
      return entry;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) await account.refresh();
      // A place may have opened (or the Class moved) since the grid loaded.
      if (error instanceof ApiError && error.status === 409) setSlotsVersion((value) => value + 1);
      throw error;
    }
  }
  async function submit() {
    if (
      !data ||
      !service ||
      !location ||
      !instructor ||
      !slot ||
      !agreed ||
      !canBookSelectedPlayer ||
      (!!selectedPackage && !packageCreditsEnough) ||
      !account.session ||
      saving
    )
      return;
    setSaving(true);
    setSubmitError("");
    setFamilyBookingActionRequired(false);
    setConflicts([]);
    try {
      const value = selectedChild
        ? await createFamilyChildBooking(selectedChild.id, {
            businessSlug: slug,
            serviceId,
            locationId,
            instructorId,
            startAt: slot.startAt,
            repeatWeeks,
            notes: notes.trim(),
            address: location.type === "HOME" ? address.trim() : undefined,
          })
        : await createPublicBooking(slug, {
            serviceId,
            locationId,
            instructorId,
            startAt: slot.startAt,
            student: {
              phone: bookingContact.phone.trim(),
              ...(guardianApplies ? { parentName: bookingContact.parentName.trim() } : {}),
            },
            repeatWeeks,
            ...(selectedPackage ? { packageId: selectedPackage.id } : {}),
            notes: notes.trim(),
            address: location.type === "HOME" ? address.trim() : undefined,
            // Funnel attribution only; a plain visit is the server's default.
            ...(bookingSource !== "DIRECT" ? { source: bookingSource } : {}),
          });
      if (!value.bookings?.length) {
        setSubmitError(
          "Your booking could not be completed. Please choose another time.",
        );
        setConflicts(value.conflicts ?? []);
        return;
      }
      setResult(value);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await account.refresh();
        goTo(3);
      }
      if (selectedChild && error instanceof ApiError && (isFamilyBookingAuthorityError(error) || error.status === 409)) {
        setFamilyBookingActionRequired(true);
        if (isFamilyBookingAuthorityError(error)) {
          try {
            const { children } = await loadFamilyBookingChildren();
            setBookingChildren(children);
            if (!children.some((child) => child.id === selectedChild.id)) {
              setPlayerId(canBookSelf ? "self" : children[0]?.id ?? "self");
            }
          } catch {
            // Keep the explicit Family recovery link when the refreshed chooser
            // cannot be loaded; the failed booking must not be retried implicitly.
          }
        }
      }
      setSubmitError(selectedChild ? familyBookingErrorMessage(error) : messageOf(error));
      setConflicts(conflictList(error));
    } finally {
      setSaving(false);
    }
  }

  if (loading)
    return (
      <PublicShell>
        <Loading text="Finding your next great class…" />
      </PublicShell>
    );
  if (clubMissing) return <ClubNotFound />;
  if (loadError || !data)
    return (
      <PublicShell>
        <main className="!mx-auto max-w-lg px-5 py-20">
          <div className={cn(panel, "space-y-5 p-8")}>
            <CalendarDays className="text-[#59675c]" size={32} />
            <h1 className="!text-2xl">We couldn’t open this booking page</h1>
            <ErrorNotice
              message={loadError || "This business is not available."}
            />
            <button className={secondary} onClick={() => void load()}>
              <RefreshCw size={15} />
              Try again
            </button>
          </div>
        </main>
      </PublicShell>
    );
  if (restoringStep !== null)
    return (
      <PublicShell business={data.business} homeHref={shellHomeHref}>
        <Loading text="Checking your time is still open…" />
      </PublicShell>
    );
  if (result)
    return (
      <PublicShell business={data.business} homeHref={shellHomeHref}>
        <BookingReceipt
          data={data}
          result={result}
          studentName={("bookedFor" in result ? result.bookedFor.displayName : null) ?? account.session?.user.name ?? "Student"}
          guardianBooking={"bookedFor" in result}
          coveredByPackage={!("bookedFor" in result) && !!selectedPackage}
          location={location}
          onBookAgain={() => {
            setResult(null);
            setAttributionCleared(true);
            setBanner(null);
            setMissedStartAt("");
            setStep(0);
            setServiceId("");
            setLocationId("");
            setInstructorId("");
            setSlot(null);
            setRepeatWeeks(1);
            setAgreed(false);
            setSubmitError("");
          }}
        />
      </PublicShell>
    );
  if (commerceUnavailable && !canManageFamily)
    return (
      <PublicShell business={data.business} homeHref={shellHomeHref}>
        <main className="!mx-auto max-w-xl px-5 py-16 sm:px-8 sm:py-24">
          <section className={cn(panel, "p-7 sm:p-9")}>
            <ShieldCheck size={30} className="text-[#59675c]" />
            <h1 className="!mt-5 !text-2xl">Booking is unavailable for this account</h1>
            <p className="!mt-3 text-sm leading-relaxed text-[#59675c]">
              This account can’t make new bookings or use packages on Courtly.
            </p>
            <Link
              href="/manage"
              className={cn(secondary, "!mt-6")}
            >
              <ArrowLeft size={15} /> Return to the player app
            </Link>
          </section>
        </main>
      </PublicShell>
    );

  // Package cover is promised only once the server has confirmed it.
  const payment = paymentNote({
    clubName: data.business.name,
    childName: selectedChild?.displayName,
    packageName: selectedPackage && packageCreditsEnough ? selectedPackage.name : undefined,
  });
  const authBusyLabel = !account.session && authBusy ? accountBusyLabels[authBusy] : "";
  const titles = [
    "Choose a class",
    "Choose a place and coach",
    "Choose a date and time",
    account.session ? "Add your details" : "Sign in or create an account",
    "Review and confirm",
  ];
  const subtitles = [
    "Select the class you want to book.",
    "Choose where to play, then choose an available coach.",
    "Pick an available time from the coach’s schedule.",
    account.session
      ? "Check who is playing and add anything your coach should know."
      : "Your class and time will stay selected.",
    "Check the player, session, price, payment and cancellation details.",
  ];
  return (
    <PublicShell business={data.business} homeHref={shellHomeHref}>
      <main className="!mx-auto max-w-6xl px-4 pb-40 pt-5 sm:px-8 sm:pb-10 sm:pt-10">
        <ClubDecisionHeader
          business={data.business}
          summary={clubDecisionSummary(data)}
          venueConfirmation={venueConfirmation}
          open={clubDetailsOpen ?? false}
          onOpenChange={setClubDetailsOpen}
        />
        {banner && (
          <PreselectionBanner
            kind={bookingSource}
            title={banner.title}
            text={banner.text}
            onDismiss={() => {
              setBanner(null);
              heading.current?.focus({ preventScroll: true });
            }}
          />
        )}
        <nav aria-label="Booking progress" className="!mb-7 sm:!mb-10">
          <div className="flex items-start">
            {steps.map((label, index) => (
              <div
                key={label}
                className={cn(
                  "flex min-w-0 items-start",
                  index < steps.length - 1 ? "flex-1" : "",
                )}
              >
                <button
                  type="button"
                  disabled={index > step || saving}
                  onClick={() => goTo(index)}
                  aria-current={step === index ? "step" : undefined}
                  className={cn(
                    "flex min-h-11 min-w-11 flex-col items-center justify-start gap-1.5 text-center text-[10px] leading-tight disabled:cursor-default sm:min-w-0 sm:flex-row sm:justify-center sm:gap-2 sm:text-xs",
                    index <= step ? "text-[#174c3c]" : "text-[#59675c]",
                  )}
                >
                  <span
                    className={cn(
                      "grid h-8 w-8 shrink-0 place-items-center rounded-full text-[10px] font-semibold sm:h-7 sm:w-7",
                      index < step
                        ? "bg-[#e1eadb] text-[#59675c]"
                        : index === step
                          ? "bg-[#174c3c] text-white shadow-sm"
                          : "border border-[#dfe5da] bg-white",
                    )}
                  >
                    {index < step ? <Check size={13} /> : index + 1}
                  </span>
                  <span
                    className={cn(
                      "hidden whitespace-nowrap sm:inline",
                      index === step && "font-semibold",
                    )}
                  >
                    {label}
                  </span>
                  <span
                    className={cn(
                      "max-w-[64px] sm:hidden",
                      index !== step && "sr-only",
                    )}
                  >
                    {label}
                  </span>
                </button>
                {index < steps.length - 1 && (
                  <span
                    className={cn(
                      "mx-0.5 !mt-4 h-px min-w-0 flex-1 sm:mx-4",
                      index < step ? "bg-[#b4c3aa]" : "bg-[#e0e5da]",
                    )}
                  />
                )}
              </div>
            ))}
          </div>
        </nav>
        <div className="!mb-6 sm:!mb-8">
          <p className="!mb-2 text-[10px] font-semibold uppercase tracking-[1.7px] text-[#59675c]">
            Step {step + 1} of 5 · {steps[step]}
          </p>
          <h1
            ref={heading}
            tabIndex={-1}
            className="scroll-mt-28 !text-[27px] !font-medium !leading-[1.15] !tracking-[-0.8px] outline-none sm:scroll-mt-6 sm:!text-[36px] sm:!tracking-[-1px]"
          >
            {titles[step]}
          </h1>
          <p className="!mt-3 max-w-xl text-sm leading-relaxed text-[#59675c]">
            {subtitles[step]}
          </p>
        </div>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_310px] lg:gap-8">
          <div className="min-w-0">
            {step === 0 && (
              <div className="space-y-3">
                {packageNotice && (
                  <div role="status" className={cn("rounded-xl border p-4 text-xs leading-relaxed", selectedPackage ? "border-[#d8e4cb] bg-[#edf5e4] text-[#567440]" : "border-[#eadfca] bg-[#fff9ec] text-[#7c6636]")}>
                    {packageNotice}
                  </div>
                )}
                {data.services.filter((value) => value.active).length === 0 ? (
                  <div className={cn(panel, "p-10 text-center")}>
                    <CircleDot
                      size={32}
                      className="!mx-auto mb-4 text-[#59675c]"
                    />
                    <h2 className="!text-lg">Good things are on their way</h2>
                    <p className="!mt-2 text-sm leading-relaxed text-[#59675c]">
                      There aren’t any classes available to book yet. Please
                      check back soon.
                    </p>
                  </div>
                ) : (
                  <BoundedChoices
                    initialCount={4}
                    noun="classes"
                    className="space-y-3"
                    preserveIndex={data.services.filter((value) => value.active).findIndex((value) => value.id === serviceId)}
                    items={data.services
                    .filter((value) => value.active)
                    .map((value) => {
                      const prices = value.locations
                        .filter(
                          (item) =>
                            data.locations.some(
                              (place) =>
                                place.id === item.locationId && place.active,
                            ) &&
                            item.instructorIds.some((id) =>
                              data.instructors.some(
                                (coach) => coach.id === id && coach.active,
                              ),
                            ),
                        )
                        .map((item) => item.price);
                      const bookable = prices.length > 0;
                      return (
                        <button
                          key={value.id}
                          type="button"
                          disabled={!bookable}
                          onClick={() => chooseService(value)}
                          aria-pressed={serviceId === value.id}
                          className={cn(
                            panel,
                            "group w-full p-4 text-left transition hover:border-[#acbea0] sm:p-6",
                            serviceId === value.id &&
                              "!border-[#688761] bg-[#fbfdf8] ring-1 ring-[#688761]",
                            !bookable && "cursor-not-allowed opacity-60",
                          )}
                        >
                          <div className="flex items-start gap-3.5 sm:gap-4">
                            <span
                              className={cn(
                                "grid h-11 w-11 shrink-0 place-items-center rounded-xl sm:h-12 sm:w-12",
                                value.type === "GROUP"
                                  ? "bg-[#eef0e2] text-[#59675c]"
                                  : "bg-[#e8eee9] text-[#59675c]",
                              )}
                            >
                              {value.type === "GROUP" ? (
                                <UsersRound size={22} strokeWidth={1.5} />
                              ) : (
                                <CircleDot size={24} strokeWidth={1.5} />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="!mb-1 flex flex-wrap items-center gap-2">
                                <span className="text-[10px] font-medium uppercase tracking-wider text-[#59675c]">
                                  {value.category ||
                                    (value.type === "GROUP"
                                      ? "Better together"
                                      : "Space to grow")}
                                </span>
                                {value.type === "GROUP" && (
                                  <span className="rounded bg-[#f0f3e8] px-1.5 py-0.5 text-[9px] text-[#59675c]">
                                    Small group
                                  </span>
                                )}
                              </div>
                              <h2 className="!text-base !font-semibold sm:!text-lg">
                                {value.name}
                              </h2>
                              <p className="!mt-1.5 max-w-md text-xs leading-relaxed text-[#59675c]">
                                {value.description}
                              </p>
                              <div className="!mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-[#59675c] sm:!mt-4 sm:gap-x-4 sm:gap-y-2">
                                <span className="inline-flex items-center gap-1.5">
                                  <Clock3 size={13} />
                                  {value.duration} min
                                  {value.locations.some(
                                    (item) => item.duration !== value.duration,
                                  )
                                    ? " · varies by location"
                                    : ""}
                                </span>
                                <span className="inline-flex items-center gap-1.5">
                                  <UserRound size={13} />
                                  {value.type === "GROUP"
                                    ? `Up to ${value.capacity} players`
                                    : "Just you & your coach"}
                                </span>
                              </div>
                            </div>
                            <span
                              className={cn(
                                "mt-1 grid h-6 w-6 shrink-0 place-items-center rounded-full border",
                                serviceId === value.id
                                  ? "border-[#174c3c] bg-[#174c3c] text-white"
                                  : "border-[#dce3d6]",
                              )}
                            >
                              {serviceId === value.id && <Check size={13} />}
                            </span>
                          </div>
                          <div className="!mt-4 flex items-end justify-between gap-3 border-t border-[#eef1e9] pt-3.5 sm:!mt-5 sm:pt-4">
                            {!bookable && (
                              <span className="text-[10px] leading-snug text-[#59675c] sm:text-[11px]">
                                Not currently available
                              </span>
                            )}
                            <span className="ml-auto shrink-0 text-lg font-semibold tracking-tight text-[#36543b]">
                              {bookable && new Set(prices).size > 1 && (
                                <span className="mr-1 text-[10px] font-normal text-[#59675c]">
                                  from
                                </span>
                              )}
                              {money(
                                bookable ? Math.min(...prices) : value.price,
                                data.business.currency,
                              )}
                              <span className="ml-1 text-[10px] font-normal text-[#59675c]">
                                / class
                              </span>
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  />
                )}
              </div>
            )}
            {step === 1 && (
              <div className="space-y-5">
                <section className={cn(panel, "p-4 sm:p-6")}>
                  <div className="!mb-4 flex items-center gap-2 sm:!mb-5">
                    <MapPin size={17} className="text-[#59675c]" />
                    <h2 className="!text-base">
                      Where would you like to play?
                    </h2>
                  </div>
                  <BoundedChoices
                    initialCount={4}
                    noun="places"
                    className="space-y-3"
                    preserveIndex={eligibleLocations.findIndex((value) => value.id === locationId)}
                    items={eligibleLocations.map((value) => {
                      const option = service?.locations.find(
                        (item) => item.locationId === value.id,
                      );
                      return (
                        <button
                          type="button"
                          key={value.id}
                          onClick={() => chooseLocation(value.id)}
                          aria-pressed={locationId === value.id}
                          className={cn(
                            "flex min-h-20 w-full items-start gap-3 rounded-xl border p-3.5 text-left transition sm:gap-3.5 sm:p-4",
                            locationId === value.id
                              ? "border-[#65885c] bg-[#f6f9f1] ring-1 ring-[#65885c]"
                              : "border-[#e5e9e0] hover:border-[#b2c2a7]",
                          )}
                        >
                          <span className="!mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[#edf2e7] text-[#59675c]">
                            <LocationIcon location={value} size={19} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="text-sm font-semibold">
                                {value.name}
                              </span>
                              {value.area?.trim() && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-[#eef3e8] px-1.5 py-0.5 text-[11px] font-medium text-[#3f5a46]">
                                  <span className="sr-only">Area: </span>
                                  {value.area.trim()}
                                </span>
                              )}
                            </span>
                            <p className="!mt-1 text-xs leading-relaxed text-[#59675c]">
                              {value.type === "HOME"
                                ? "Your home or private court · add your address later"
                                : value.type === "ONLINE"
                                  ? "Join your coach online"
                                  : value.address ||
                                    "Venue details shared by your coach"}
                            </p>
                            <p className="!mt-2 text-[11px] font-medium text-[#58704f]">
                              {money(
                                option?.price ?? price,
                                data.business.currency,
                              )}{" "}
                              · {option?.duration ?? duration} minutes
                              {isPendingVenue(value)
                                ? " · Venue confirmation needed"
                                : ""}
                            </p>
                          </div>
                          <span
                            className={cn(
                              "mt-1 grid h-6 w-6 shrink-0 place-items-center rounded-full border",
                              locationId === value.id
                                ? "border-[#174c3c] bg-[#174c3c] text-white"
                                : "border-[#dce3d6]",
                            )}
                          >
                            {locationId === value.id && <Check size={13} />}
                          </span>
                        </button>
                      );
                    })}
                  />
                  {eligibleLocations.length === 0 && (
                    <p className="text-sm text-[#59675c]">
                      No locations are available for this class. Please choose
                      another class.
                    </p>
                  )}
                </section>
                <VenueNotice location={location} />
                <section className={cn(panel, "p-4 sm:p-6")}>
                  <div className="!mb-4 flex items-center gap-2 sm:!mb-5">
                    <UserRound size={17} className="text-[#59675c]" />
                    <h2 className="!text-base">Find your coach</h2>
                  </div>
                  {!locationId ? (
                    <p className="rounded-xl bg-[#f7f9f4] p-4 text-sm text-[#59675c]">
                      Choose a location above to see your available coaches.
                    </p>
                  ) : (
                    <BoundedChoices
                      initialCount={4}
                      noun="coaches"
                      listLabel="Coaches"
                      className="grid gap-3 sm:grid-cols-2"
                      preserveIndex={eligibleInstructors.findIndex((value) => value.id === instructorId)}
                      items={eligibleInstructors.map((value) => (
                        <CoachChoiceCard
                          key={value.id}
                          coach={value}
                          selected={instructorId === value.id}
                          currentYear={currentYear}
                          onSelect={() => {
                            setInstructorId(value.id);
                            setSlot(null);
                            setAgreed(false);
                          }}
                        />
                      ))}
                    />
                  )}
                </section>
              </div>
            )}
            {step === 2 && (
              <section className={cn(panel, "p-5 sm:p-7")}>
                {rebooking && nextAvailable && (
                  <NextAvailableStrip
                    state={nextAvailable}
                    coachName={instructor?.name}
                    timezone={timezone}
                    selectedStartAt={slot?.startAt ?? ""}
                    onChoose={chooseNextAvailable}
                  />
                )}
                {missedStartAt && !slotsLoading && (
                  <div role="status" className="!mb-5 flex items-start gap-2.5 rounded-xl border border-[#eadfca] bg-[#fff9ec] p-3.5 text-xs leading-relaxed text-[#5f4b1f]">
                    <Info size={15} aria-hidden="true" className="!mt-0.5 shrink-0" />
                    <span>
                      {missedSlot && isFullGroupSlot(missedSlot, service?.type)
                        ? waitlistMode
                          ? `${time(missedStartAt, timezone)} is full. You can join its waitlist below, or choose another time.`
                          : `${time(missedStartAt, timezone)} is full. Please choose another time.`
                        : `${shortDate(missedStartAt, timezone)} at ${time(missedStartAt, timezone)} is no longer available. Please choose another time.`}
                    </span>
                  </div>
                )}
                <DateSlots
                  date={date}
                  onDateChange={(value) => {
                    setDate(value);
                    setSlot(null);
                    setAgreed(false);
                    setMissedStartAt("");
                  }}
                  slots={slots}
                  loading={slotsLoading}
                  error={slotsError}
                  onRetry={() => setSlotsVersion((value) => value + 1)}
                  selected={slot?.startAt ?? ""}
                  onSelect={(value) => {
                    setSlot(value);
                    setAgreed(false);
                    setMissedStartAt("");
                  }}
                  timezone={timezone}
                  minimumDate={today}
                  nextOpen={nextAvailable}
                  onChooseNextOpen={chooseNextAvailable}
                  onChangePlace={() => goTo(1)}
                />
                {waitlistMode && (
                  <FullSlotWaitlist
                    slots={fullSlots}
                    timezone={timezone}
                    mode={waitlistMode}
                    signInHrefFor={(value) => signInHref(bookingReturnPath(slug, {
                      serviceId,
                      instructorId,
                      locationId,
                      date: dateKey(value.startAt, timezone),
                      startAt: value.startAt,
                      source: bookingSource,
                    }))}
                    joinedEntryFor={(value) => waitlistEntries[waitlistKey(value.startAt)]}
                    onJoin={setWaitlistSlot}
                  />
                )}
                <div className="!mt-6 flex items-start gap-2 border-t border-[#edf0e8] pt-4 text-[11px] leading-relaxed text-[#59675c]">
                  <Info size={14} className="!mt-0.5 shrink-0" />
                  <span>
                    {duration}-minute session
                    {service?.bufferMinutes
                      ? `, with ${service.bufferMinutes} minutes of breathing room between lessons`
                      : ""}
                    . Times are shown in the coach’s timezone.
                  </span>
                </div>
              </section>
            )}
            {step === 3 && (
              <div className="space-y-5">
                {account.loading ? (
                  <div className={panel}>
                    <Loading text="Checking your account…" />
                  </div>
                ) : !account.session ? (
                  <>
                    {account.error && <ErrorNotice message={account.error} />}
                    <StudentAccountAccess
                      formId="student-account"
                      onBusyChange={setAuthBusy}
                      onAuthenticated={(session) => {
                        account.setSession(session);
                        setBookingContact({
                          phone: session.user.phone ?? "",
                          parentName: session.user.parentName ?? "",
                        });
                      }}
                    />
                  </>
                ) : account.session.user.accountType === "CLUB" || (!isStudentSession(account.session) && !canManageFamily) ? (
                  <section className={cn(panel, "p-5 sm:p-7")}>
                    <ShieldCheck size={26} className="text-[#59675c]" />
                    <h2 className="!mt-4 !text-base">This account cannot make this booking</h2>
                    <p className="!mt-2 text-xs leading-relaxed text-[#59675c]">
                      Club accounts cannot book a class. Sign out here, then use an eligible personal account.
                    </p>
                    {account.error && <div className="!mt-4"><ErrorNotice message={account.error} /></div>}
                    <button
                      type="button"
                      className={cn(secondary, "!mt-5")}
                      disabled={account.signingOut}
                      onClick={() => void account.signOut()}
                    >
                      {account.signingOut && <LoaderCircle size={15} className="animate-spin" />}
                      Sign out and switch account
                    </button>
                  </section>
                ) : (
                  <form
                    id="booking-details"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!canBookSelectedPlayer) return;
                      if (location?.type === "HOME" && !address.trim()) return;
                      goTo(4);
                    }}
                    className="space-y-5"
                  >
                    <section className={cn(panel, "p-5 sm:p-7")}>
                      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                        <div className="flex items-center gap-3">
                          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#e8eee9] text-[#59675c]">
                            <UserRound size={20} />
                          </span>
                          <div>
                            <h2 className="!text-base">{account.session.user.name}</h2>
                            <p className="!mt-1 break-all text-xs text-[#59675c]">{account.session.user.email ?? "No independent sign-in email"}</p>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {isStudentSession(account.session) && <Link
                            href={`/manage?slug=${encodeURIComponent(slug)}`}
                            className={cn(secondary, "!min-h-9 !px-3 !py-1.5 !text-xs")}
                          >
                            My bookings
                          </Link>}
                          <button
                            type="button"
                            className={cn(secondary, "!min-h-9 !px-3 !py-1.5 !text-xs")}
                            disabled={account.signingOut}
                            onClick={() => void account.signOut()}
                          >
                            Sign out
                          </button>
                        </div>
                      </div>
                      {canManageFamily && (
                        <fieldset className="!mt-6 border-t border-[#edf0e8] pt-5" aria-describedby="booking-player-help">
                          <legend className="text-sm font-semibold text-[#304b39]">Who is playing?</legend>
                          <p id="booking-player-help" className="!mt-1.5 text-xs leading-relaxed text-[#59675c]">
                            Choose one player for this booking. To book siblings, complete a separate booking for each child so every child has their own place. Child bookings do not use packages or collect payment here.
                          </p>
                          {bookingChildrenLoading ? (
                            <p role="status" className="!mt-4 flex items-center gap-2 text-xs text-[#59675c]"><LoaderCircle size={14} className="animate-spin" />Loading eligible children…</p>
                          ) : (
                            <div className="!mt-4 grid gap-2 sm:grid-cols-2">
                              {canBookSelf && (
                                <label className={cn("!mb-0 flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border p-3.5 !text-sm transition", playerId === "self" ? "border-[#65885c] bg-[#f1f6eb] ring-1 ring-[#65885c]" : "border-[#e5e9e0] hover:border-[#b2c2a7]")}>
                                  <input type="radio" name="booking-player" value="self" checked={playerId === "self"} onChange={() => selectPlayer("self")} />
                                  <span><span className="block font-semibold">{account.session.user.name}</span><span className="mt-0.5 block text-[11px] font-normal text-[#59675c]">Myself</span></span>
                                </label>
                              )}
                              {bookingChildren.map((child) => (
                                <label key={child.id} className={cn("!mb-0 flex min-h-16 cursor-pointer items-center gap-3 rounded-xl border p-3.5 !text-sm transition", playerId === child.id ? "border-[#65885c] bg-[#f1f6eb] ring-1 ring-[#65885c]" : "border-[#e5e9e0] hover:border-[#b2c2a7]")}>
                                  <input type="radio" name="booking-player" value={child.id} checked={playerId === child.id} onChange={() => selectPlayer(child.id)} />
                                  <span className="min-w-0"><span className="block break-words font-semibold">{child.displayName}</span><span className="mt-0.5 block break-all text-[11px] font-normal text-[#59675c]">@{child.username}</span></span>
                                </label>
                              ))}
                            </div>
                          )}
                          {!bookingChildrenLoading && bookingChildren.length === 0 && !canBookSelf && (
                            <div className="!mt-4 rounded-xl border border-[#eadfca] bg-[#fff9ec] p-4 text-xs leading-relaxed text-[#7c6636]">
                              No child is currently eligible for guardian booking. <Link href="/family" className="font-semibold underline underline-offset-2">Review Family</Link>.
                            </div>
                          )}
                          {!bookingChildrenLoading && bookingChildren.length === 0 && canBookSelf && !bookingChildrenError && (
                            <p className="!mt-4 text-xs leading-relaxed text-[#59675c]">No managed child is currently eligible for guardian booking. You can continue for yourself or <Link href="/family" className="font-semibold text-[#4f7048] underline underline-offset-2">review Family</Link>.</p>
                          )}
                          {bookingChildrenError && <div className="!mt-4"><ErrorNotice message={bookingChildrenError} /></div>}
                        </fieldset>
                      )}
                      <div className="!mt-6 grid gap-5 sm:grid-cols-2">
                        {!bookingForChild && <div>
                          <label htmlFor="booking-phone">Phone <span className="font-normal text-[#59675c]">optional</span></label>
                          <input
                            id="booking-phone"
                            className={field}
                            type="tel"
                            maxLength={40}
                            autoComplete="tel"
                            placeholder="e.g. +65 9123 4567"
                            value={bookingContact.phone}
                            onChange={(event) => setBookingContact({ ...bookingContact, phone: event.target.value })}
                          />
                        </div>}
                        {guardianApplies && <div>
                          <label htmlFor="booking-parent">Parent or guardian <span className="font-normal text-[#59675c]">optional</span></label>
                          <input
                            id="booking-parent"
                            className={field}
                            maxLength={120}
                            value={bookingContact.parentName}
                            onChange={(event) => setBookingContact({ ...bookingContact, parentName: event.target.value })}
                          />
                        </div>}
                        {!bookingForChild && <p className="sm:col-span-2 text-xs leading-relaxed text-[#59675c]">
                          {guardianApplies ? "These details are" : "Your phone number is"} saved to your profile for future bookings.
                        </p>}
                        {bookingForChild && <div role="status" className="sm:col-span-2 rounded-xl border border-[#dce5d4] bg-[#f2f6ee] p-4 text-xs leading-relaxed text-[#59675c]">
                          This booking is for <strong>{selectedChild.displayName}</strong> only. Your own phone number isn’t added to their profile. To book for another child, finish this booking first.
                        </div>}
                        {location?.type === "HOME" && (
                          <div className="sm:col-span-2">
                            <label htmlFor="student-address">Session address <span className="text-[#59675c]">*</span></label>
                            <textarea
                              id="student-address"
                              className={field}
                              required
                              maxLength={500}
                              autoComplete="street-address"
                              rows={3}
                              placeholder="Street address, unit number, postal code, and court access details"
                              value={address}
                              onChange={(event) => setAddress(event.target.value)}
                            />
                          </div>
                        )}
                        <div className="sm:col-span-2">
                          <label htmlFor="booking-notes">Anything your coach should know? <span className="font-normal text-[#59675c]">optional</span></label>
                          <textarea
                            id="booking-notes"
                            className={field}
                            rows={3}
                            maxLength={2000}
                            placeholder="Your experience, goals, or anything that helps us prepare…"
                            value={notes}
                            onChange={(event) => setNotes(event.target.value)}
                          />
                        </div>
                      </div>
                    </section>
                    <section className={cn(panel, "p-5 sm:p-7")}>
                  <h2 className="!text-base">
                    Make a good thing a regular thing
                  </h2>
                  <p className="!mb-5 mt-2 text-xs leading-relaxed text-[#59675c]">
                    Book the same time each week. Every date is checked before
                    your booking is confirmed.
                  </p>
                  <div className="grid grid-cols-3 gap-2.5">
                    {repeatWeekChoices.map((count) => (
                      <button
                        key={count}
                        type="button"
                        onClick={() => {
                          setRepeatWeeks(count);
                          setAgreed(false);
                        }}
                        aria-pressed={repeatWeeks === count}
                        className={cn(
                          "rounded-xl border px-2 py-4 text-center transition",
                          repeatWeeks === count
                            ? "border-[#65885c] bg-[#f1f6eb] ring-1 ring-[#65885c]"
                            : "border-[#e5e9e0] hover:border-[#b2c2a7]",
                        )}
                      >
                        <span className="block text-sm font-semibold">
                          {count === 1 ? "Just this once" : `${count} weeks`}
                        </span>
                        <span className="!mt-1.5 block text-[10px] text-[#59675c]">
                          {count === 1
                            ? "One great session"
                            : `${count} weekly sessions`}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="!mt-4 flex justify-between gap-4 text-xs text-[#59675c]">
                    <span>
                      {bookingForChild
                        ? `Guardian booking for ${selectedChild.displayName}`
                        : selectedPackage
                        ? `${packageCreditLabel(packageCreditsNeeded)} from ${selectedPackage.name}`
                        : `${repeatWeeks} session${repeatWeeks > 1 ? "s" : ""} × ${money(price, data.business.currency)}`}
                    </span>
                    <span className="text-right font-semibold text-[#3b5f3a]">
                      {bookingForChild
                        ? "Pay club separately"
                        : selectedPackage
                        ? packageCreditsEnough
                          ? "Package applied"
                          : `${packageCreditLabel(packageCreditsAvailable)} left`
                        : money(price * repeatWeeks, data.business.currency)}
                    </span>
                  </div>
                    {!bookingForChild && packageSummaryNote && (
                    <div className="!mt-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs leading-relaxed text-[#59675c]">{packageSummaryNote}</p>
                      {!packageCreditsEnough && <button type="button" className="text-xs font-semibold text-[#4f7048] underline underline-offset-2" onClick={useStandardPrice}>Use standard price instead</button>}
                    </div>
                  )}
                    </section>
                  </form>
                )}
              </div>
            )}
            {step === 4 && (
              <div className="space-y-5">
                {canManageFamily && <fieldset className={cn(panel, "p-5 sm:p-6")} aria-describedby="review-player-help">
                  <legend className="px-1 text-sm font-semibold text-[#304b39]">Who is playing?</legend>
                  <p id="review-player-help" className="!mt-1 text-xs leading-relaxed text-[#59675c]">Confirm the player before placing this booking.</p>
                  <div className="!mt-4 grid gap-2 sm:grid-cols-2">
                    {canBookSelf && <label className={cn("!mb-0 flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-3 !text-sm transition", playerId === "self" ? "border-[#65885c] bg-[#f1f6eb] ring-1 ring-[#65885c]" : "border-[#e5e9e0] hover:border-[#b2c2a7]")}>
                      <input type="radio" name="review-booking-player" value="self" checked={playerId === "self"} onChange={() => selectPlayer("self")} />
                      <span><span className="block font-semibold">{account.session?.user.name}</span><span className="block text-[11px] font-normal text-[#59675c]">Myself</span></span>
                    </label>}
                    {bookingChildren.map((child) => <label key={child.id} className={cn("!mb-0 flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-3 !text-sm transition", playerId === child.id ? "border-[#65885c] bg-[#f1f6eb] ring-1 ring-[#65885c]" : "border-[#e5e9e0] hover:border-[#b2c2a7]")}>
                      <input type="radio" name="review-booking-player" value={child.id} checked={playerId === child.id} onChange={() => selectPlayer(child.id)} />
                      <span className="min-w-0"><span className="block break-words font-semibold">{child.displayName}</span><span className="block break-all text-[11px] font-normal text-[#59675c]">@{child.username}</span></span>
                    </label>)}
                  </div>
                </fieldset>}
                <section className={cn(panel, "overflow-hidden")}>
                  <div className="flex items-center justify-between border-b border-[#edf0e8] bg-[#fafbf7] px-5 py-4 sm:px-7">
                    <h2 className="!text-base">Your session, at a glance</h2>
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-[#59675c]">
                      <CheckCheck size={14} />
                      Nearly there
                    </span>
                  </div>
                  <div className="grid gap-6 p-5 sm:grid-cols-2 sm:p-7">
                    <DetailRow
                      icon={<CircleDot size={18} />}
                      title="Your class"
                    >
                      {service?.name}
                      <p className="text-xs text-[#59675c]">
                        {duration} minutes ·{" "}
                        {service?.type === "GROUP"
                          ? "Group class"
                          : "Private class"}
                      </p>
                    </DetailRow>
                    <DetailRow
                      icon={<UserRound size={18} />}
                      title="Your coach"
                    >
                      {instructor?.name}
                    </DetailRow>
                    <DetailRow
                      icon={<CalendarDays size={18} />}
                      title={repeatWeeks > 1 ? "First session" : "Your session"}
                    >
                      {slot && shortDate(slot.startAt, timezone)}
                      <p className="text-xs text-[#59675c]">
                        {slot &&
                          `${time(slot.startAt, timezone)} – ${time(slot.endAt, timezone)}`}{" "}
                        · {timezone}
                      </p>
                    </DetailRow>
                    <DetailRow
                      icon={<LocationIcon location={location} size={18} />}
                      title="The place"
                    >
                      {location?.name}
                      <p className="break-words text-xs text-[#59675c]">
                        {location?.type === "HOME"
                          ? address
                          : location?.address}
                      </p>
                    </DetailRow>
                    <DetailRow icon={<UserRound size={18} />} title="Who is playing?">
                      {selectedChild?.displayName ?? account.session?.user.name}
                      {selectedChild ? (
                        <p className="break-all text-xs text-[#59675c]">@{selectedChild.username} · booked by {account.session?.user.name}</p>
                      ) : <p className="break-all text-xs text-[#59675c]">
                        {account.session?.user.email ?? "No independent sign-in email"}
                      </p>}
                      {!selectedChild && bookingContact.phone && (
                        <p className="text-xs text-[#59675c]">{bookingContact.phone}</p>
                      )}
                      {guardianApplies && bookingContact.parentName && (
                        <p className="!mt-1 text-xs text-[#59675c]">
                          Parent / guardian: {bookingContact.parentName}
                        </p>
                      )}
                    </DetailRow>
                    <DetailRow
                      icon={<RefreshCw size={18} />}
                      title="A little consistency"
                    >
                      {repeatWeeks === 1
                        ? "One session"
                        : `${repeatWeeks} weekly sessions`}
                      <p className="text-xs text-[#59675c]">
                        {repeatWeeks > 1
                          ? "Same day, same time, every week"
                          : "One step toward your next best game"}
                      </p>
                    </DetailRow>
                    {notes && (
                      <div className="sm:col-span-2">
                        <DetailRow
                          icon={<MessageCircle size={18} />}
                          title="A note for your coach"
                        >
                          <p className="whitespace-pre-wrap break-words">
                            {notes}
                          </p>
                        </DetailRow>
                      </div>
                    )}
                  </div>
                  {repeatWeeks > 1 && (
                    <div className="border-t border-[#edf0e8] px-5 py-4 sm:px-7">
                      <p className="!mb-2 text-[10px] font-medium uppercase tracking-wider text-[#59675c]">
                        Your weekly dates
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {Array.from({ length: repeatWeeks }, (_, i) => (
                          <span
                            key={i}
                            className="rounded-lg bg-[#f1f5ea] px-2.5 py-1.5 text-[11px] text-[#59675c]"
                          >
                            {dayLabel(plusDays(date, i * 7), {
                              day: "numeric",
                              month: "short",
                            })}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-[#edf0e8] px-5 py-5 sm:px-7">
                    <span className="text-sm text-[#59675c]">
                      {bookingForChild ? `Total · ${classCountLabel(repeatWeeks)}` : packageSummaryTitle}
                    </span>
                    <span className="text-xl font-semibold tracking-tight text-[#315633]">
                      {bookingForChild ? money(price * repeatWeeks, data.business.currency) : packageSummaryValue}
                    </span>
                  </div>
                  {!bookingForChild && packageSummaryNote && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#edf0e8] px-5 py-4 text-xs leading-relaxed text-[#59675c] sm:px-7">
                      <span>{packageSummaryNote}</span>
                      {!packageCreditsEnough && <button type="button" className="font-semibold text-[#4f7048] underline underline-offset-2" onClick={useStandardPrice}>Use standard price instead</button>}
                    </div>
                  )}
                </section>
                <VenueNotice location={location} />
                <section className={cn(panel, "p-5 sm:p-6")}>
                  <div className="!mb-4 flex gap-3">
                    <ShieldCheck
                      size={20}
                      className="!mt-0.5 shrink-0 text-[#59675c]"
                    />
                    <div>
                      <h3 className="!text-sm">
                        Simple, clear, and good to know
                      </h3>
                      <p className="!mt-1.5 text-xs leading-relaxed text-[#59675c]">
                        {payment} Please cancel or
                        reschedule at least {data.business.cancellationHours}{" "}
                        hours before your session.
                      </p>
                    </div>
                  </div>
                  <label className="!mb-0 !flex cursor-pointer items-start gap-3 !text-xs !font-normal !leading-relaxed !text-[#59675c]">
                    <input
                      type="checkbox"
                      checked={agreed}
                      onChange={(event) => setAgreed(event.target.checked)}
                      className="!mt-0.5 !h-4 !w-4 shrink-0"
                    />
                    <span>
                      I’ve checked my details and understand the cancellation
                      policy.{isPendingVenue(location) && ` ${venueMessage}.`}
                    </span>
                  </label>
                </section>
                {submitError && (
                  <div className="space-y-3">
                    <ErrorNotice message={submitError} conflicts={conflicts} />
                    <div className="flex flex-wrap gap-3">
                      {familyBookingActionRequired && <Link href="/family" className="inline-flex min-h-10 items-center gap-1.5 text-xs font-semibold text-[#174c3c] underline underline-offset-2">
                        <UsersRound size={14} />Review Family
                      </Link>}
                      <button
                        type="button"
                        className="inline-flex min-h-10 items-center gap-1.5 text-xs font-semibold text-[#174c3c]"
                        onClick={() => {
                          setSlot(null);
                          setSlotsVersion((value) => value + 1);
                          goTo(2);
                        }}
                      >
                        <CalendarDays size={14} />
                        Choose a different time
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="!mt-6 hidden items-center justify-between gap-4 sm:flex">
              <button
                type="button"
                className={cn(secondary, step === 0 && "invisible")}
                disabled={step === 0 || saving}
                onClick={() => goTo(step - 1)}
              >
                <ArrowLeft size={15} />
                Back
              </button>
              {step === 3 ? (
                <button
                  type="submit"
                  form={account.session && account.session.user.accountType !== "CLUB" ? "booking-details" : "student-account"}
                  className={button}
                  disabled={!!authBusyLabel || account.loading || (!!account.session && !canBookSelectedPlayer) || bookingChildrenLoading}
                >
                  {authBusyLabel
                    ? <><LoaderCircle size={16} className="animate-spin" /> {authBusyLabel}</>
                    : <>{account.session ? "Review booking" : "Continue with account"} <ArrowRight size={15} /></>}
                </button>
              ) : step === 4 ? (
                <button
                  type="button"
                  className={button}
                  disabled={!agreed || saving || !canBookSelectedPlayer || (!!selectedPackage && !packageCreditsEnough)}
                  onClick={() => void submit()}
                >
                  {saving ? (
                    <>
                      <LoaderCircle size={16} className="animate-spin" />
                      Booking your session…
                    </>
                  ) : (
                    <>
                      {actionLabel} <ArrowRight size={15} />
                    </>
                  )}
                </button>
              ) : (
                <div className="text-right">
                  <button type="button" className={button} disabled={!canContinue} aria-describedby={!canContinue ? "booking-continue-hint" : undefined} onClick={() => goTo(step + 1)}>
                    Continue <ArrowRight size={15} />
                  </button>
                  {!canContinue && continueHint && <p id="booking-continue-hint" className="mt-2 text-[11px] text-[#59675c]">{continueHint}</p>}
                </div>
              )}
            </div>
            <p className="!mt-4 text-right text-[10px] text-[#59675c]">
              {step === 4
                ? "Nothing is charged on this page."
                : step === 3
                  ? "Your class, place, coach and time are kept if you refresh or sign in. Details you type here are not."
                  : "Your class, place, coach and time are kept if you refresh this page."}
            </p>
          </div>
          <aside className="hidden space-y-4 lg:sticky lg:top-28 lg:block">
            <div className={cn(panel, "overflow-hidden")}>
              <div className="border-b border-[#edf0e8] px-6 py-5">
                <div className="!mb-1 flex items-center gap-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#98af7e]" />
                  <p className="text-[10px] font-medium uppercase tracking-[1.5px] text-[#59675c]">
                    Booking summary
                  </p>
                </div>
                <h2 className="!text-lg !font-medium">
                  Your selections
                </h2>
              </div>
              <div className="space-y-5 px-6 py-6">
                <DetailRow icon={<CircleDot size={17} />} title="Class">
                  {service?.name || (
                    <span className="text-[#59675c]">
                      Not selected
                    </span>
                  )}
                  {service && (
                    <p className="text-[11px] text-[#59675c]">
                      {duration} minutes ·{" "}
                      {service.type === "GROUP" ? "Group" : "Private"}
                    </p>
                  )}
                </DetailRow>
                <DetailRow icon={<UserRound size={17} />} title="Coach">
                  {instructor?.name || (
                    <span className="text-[#59675c]">
                      Not selected
                    </span>
                  )}
                </DetailRow>
                <DetailRow icon={<MapPin size={17} />} title="Place">
                  {location?.name || (
                    <span className="text-[#59675c]">
                      Not selected
                    </span>
                  )}
                </DetailRow>
                <DetailRow icon={<CalendarDays size={17} />} title="When">
                  {slot ? (
                    <>
                      {shortDate(slot.startAt, timezone)}
                      <p className="text-[11px] text-[#59675c]">
                        {time(slot.startAt, timezone)} · {timezone}
                      </p>
                      {repeatWeeks > 1 && (
                        <p className="!mt-1 text-[11px] text-[#59675c]">
                          Repeats weekly · {repeatWeeks} sessions
                        </p>
                      )}
                    </>
                  ) : (
                    <span className="text-[#59675c]">
                      Not selected
                    </span>
                  )}
                </DetailRow>
              </div>
              <div className="border-t border-[#edf0e8] bg-[#fafbf7] px-6 py-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[#59675c]">
                  {bookingForChild
                    ? `Guardian booking for ${selectedChild.displayName}`
                    : selectedPackage
                      ? packageSummaryTitle
                      : repeatWeeks > 1
                        ? `Total for ${repeatWeeks} sessions`
                        : "Session total"}
                  </span>
                  <span className="text-2xl font-semibold tracking-tight text-[#385838]">
                    {service ? bookingForChild ? money(price * repeatWeeks, data.business.currency) : packageSummaryValue : "—"}
                  </span>
                </div>
                <p className="!mt-2 text-[10px] leading-relaxed text-[#59675c]">
                  {!bookingForChild && selectedPackage && !packageCreditsEnough
                    ? packageSummaryNote
                    : service && !mapping && !selectedPackage
                      ? "The price depends on the place you choose."
                      : payment}
                </p>
              </div>
            </div>
          </aside>
        </div>
        <WaitlistDialog
          open={!!waitlistSlot}
          onOpenChange={(open) => {
            if (!open) setWaitlistSlot(null);
          }}
          summary={waitlistSlot
            ? `${service?.name ?? "This Class"}${instructor ? ` with ${instructor.name}` : ""} · ${shortDate(waitlistSlot.startAt, timezone)}, ${time(waitlistSlot.startAt, timezone)}${location ? ` at ${location.name}` : ""}.`
            : ""}
          onConfirm={confirmWaitlist}
        />
        <div
          className="fixed inset-x-0 bottom-0 z-50 border-t border-[#dfe5dc] bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 shadow-[0_-12px_30px_rgba(28,48,41,0.09)] backdrop-blur-xl sm:hidden"
          role="region"
          aria-label="Booking actions"
        >
          <div className="!mx-auto max-w-lg">
            {service && (
              <div className="!mb-2 flex min-w-0 items-center justify-between gap-3 px-0.5">
                <p className="min-w-0 truncate text-[11px] font-medium text-[#59675c]">
                  {mobileSummary}
                </p>
                <p className="shrink-0 text-xs font-semibold text-[#253c31]">{mobilePrice}</p>
              </div>
            )}
            <div className="flex min-w-0 gap-2.5">
              {step > 0 && (
                <button
                  type="button"
                  aria-label="Back"
                  className={cn(secondary, "!h-12 !w-12 !shrink-0 !px-0")}
                  disabled={saving}
                  onClick={() => goTo(step - 1)}
                >
                  <ArrowLeft size={18} />
                </button>
              )}
              {step === 3 ? (
                <button
                  type="submit"
                  form={account.session && account.session.user.accountType !== "CLUB" ? "booking-details" : "student-account"}
                  className={cn(button, "!min-h-12 !min-w-0 !flex-1 !px-4")}
                  disabled={!!authBusyLabel || account.loading || (!!account.session && !canBookSelectedPlayer) || bookingChildrenLoading}
                >
                  {authBusyLabel
                    ? <><LoaderCircle size={16} className="animate-spin" /> {authBusyLabel}</>
                    : <>{account.session ? "Review booking" : "Continue with account"} <ArrowRight size={15} /></>}
                </button>
              ) : step === 4 ? (
                <button
                  type="button"
                  className={cn(button, "!min-h-12 !min-w-0 !flex-1 !px-4")}
                  disabled={!agreed || saving || !canBookSelectedPlayer || (!!selectedPackage && !packageCreditsEnough)}
                  onClick={() => void submit()}
                >
                  {saving ? (
                    <LoaderCircle size={16} className="animate-spin" />
                  ) : null}
                  <span className="truncate">
                    {saving ? "Booking…" : actionLabel}
                  </span>
                  {!saving && <ArrowRight size={15} className="shrink-0" />}
                </button>
              ) : (
                <div className="min-w-0 flex-1">
                  <button type="button" className={cn(button, "!min-h-12 !w-full !min-w-0 !px-4")} disabled={!canContinue} aria-describedby={!canContinue ? "booking-mobile-continue-hint" : undefined} onClick={() => goTo(step + 1)}>
                    Continue <ArrowRight size={15} />
                  </button>
                  {!canContinue && continueHint && <p id="booking-mobile-continue-hint" className="mt-1.5 text-center text-[10px] text-[#59675c]">{continueHint}</p>}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </PublicShell>
  );
}

function BookingReceipt({
  data,
  result,
  studentName,
  guardianBooking,
  coveredByPackage,
  location,
  onBookAgain,
}: {
  data: PublicBusiness;
  result: BookingResult;
  studentName: string;
  guardianBooking: boolean;
  coveredByPackage: boolean;
  location?: PublicLocation;
  onBookAgain: () => void;
}) {
  const first = result.bookings[0];
  const pending = result.bookings.some(
    (booking) => booking.status === "PENDING",
  );
  const shareText = `${pending ? "My lesson request" : "My next lesson"} with ${data.business.name}: ${first.serviceName}, ${shortDate(first.startAt, data.business.timezone)} at ${time(first.startAt, data.business.timezone)} (${data.business.timezone}), with ${first.instructorName}. ${first.locationName}.${isPendingVenue(location) ? ` ${venueMessage}.` : ""}`;
  return (
    <main className="!mx-auto max-w-2xl px-5 py-12 sm:px-8 sm:py-16">
      <div className="!mb-8 text-center">
        <span className="!mx-auto mb-5 grid h-16 w-16 place-items-center rounded-full border border-[#d9e5cd] bg-[#eaf2df] text-[#59675c]">
          {pending ? (
            <Clock3 size={30} strokeWidth={1.5} />
          ) : (
            <Check size={32} strokeWidth={1.7} />
          )}
        </span>
        <p className="!mb-2 text-[10px] font-semibold uppercase tracking-[2px] text-[#59675c]">
          A little progress starts here
        </p>
        <h1 className="!text-3xl !font-medium !tracking-tight sm:!text-4xl">
          {pending ? "Your request is in." : "You’re on the calendar."}
        </h1>
        <p className="!mx-auto mt-3 max-w-md text-sm leading-relaxed text-[#59675c]">
          {pending
            ? guardianBooking
              ? `${studentName}’s booking request is in. The coach will review it.`
              : `Thanks, ${studentName.split(" ")[0]}. Your coach will review your request. Check this page for the latest status.`
            : guardianBooking
              ? `${studentName} is on the calendar. Here’s to finding their rhythm, one session at a time.`
              : `Looking forward to seeing you, ${studentName.split(" ")[0]}. Here’s to finding your rhythm, one session at a time.`}
        </p>
      </div>
      <div className={cn(panel, "overflow-hidden")}>
        <div className="flex items-center justify-between border-b border-[#edf0e7] bg-[#fafbf7] px-6 py-5">
          <h2 className="!text-base">Your booking receipt</h2>
          <span
            className={cn(
              "rounded-full px-2.5 py-1 text-[10px] font-medium",
              pending
                ? "bg-[#f8eed3] text-[#6b5320]"
                : "bg-[#eaf2e1] text-[#59675c]",
            )}
          >
            {pending ? "Awaiting confirmation" : "Confirmed"}
          </span>
        </div>
        <div className="space-y-6 p-6 sm:p-8">
          <DetailRow icon={<CircleDot size={19} />} title="The lesson">
            {first.serviceName} with {first.instructorName}
            <p className="text-xs text-[#59675c]">
              {result.bookings.length} session
              {result.bookings.length > 1 ? "s" : ""} · {first.locationName}
            </p>
          </DetailRow>
          {guardianBooking && <DetailRow icon={<UserRound size={19} />} title="Who is playing?">
            {studentName}
            <p className="text-xs text-[#59675c]">Booked by a parent or guardian</p>
          </DetailRow>}
          <div className="space-y-3">
            {result.bookings.map((booking, i) => (
              <div
                key={booking.id}
                className="flex items-center gap-3 rounded-xl border border-[#e7ecdf] bg-[#f8faf4] p-3.5"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#eaf0df] text-[11px] font-medium text-[#59675c]">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div className="flex-1">
                  <p className="text-sm font-medium">
                    {shortDate(booking.startAt, data.business.timezone)}
                  </p>
                  <p className="!mt-1 text-[11px] text-[#59675c]">
                    {time(booking.startAt, data.business.timezone)} –{" "}
                    {time(booking.endAt, data.business.timezone)} ·{" "}
                    {data.business.timezone}
                  </p>
                </div>
                <Check size={15} className="shrink-0 text-[#59675c]" />
              </div>
            ))}
          </div>
          <VenueNotice location={location} />
          <div className="flex justify-between border-t border-[#edf0e7] pt-5">
            <span className="text-sm text-[#59675c]">
              Booking total · {data.business.name}
            </span>
            <span className="text-xl font-semibold text-[#375833]">
              {money(
                result.bookings.reduce(
                  (total, booking) =>
                    total + (booking.participants[0]?.price ?? booking.price),
                  0,
                ),
                data.business.currency,
              )}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-[#59675c]">
            {coveredByPackage
              ? "Nothing was charged. This booking uses your package credits."
              : guardianBooking
                ? `Nothing was charged here. Contact ${data.business.name} to arrange payment for ${studentName}.`
                : `Nothing was charged here. Payment is arranged with ${data.business.name}; any payment options appear in My bookings.`}
          </p>
          {guardianBooking && <p className="text-[11px] leading-relaxed text-[#59675c]">Booking for another child? Use <strong>Book for another child</strong> below and select them when you reach “Who is playing?”.</p>}
        </div>
      </div>
      {result.conflicts?.length ? (
        <div className="!mt-5">
          <ErrorNotice
            message="Some requested dates were not booked. The confirmed sessions are listed above."
            conflicts={result.conflicts}
          />
        </div>
      ) : null}
      {!guardianBooking && <div className="!mt-5 rounded-2xl border border-[#dfe7d4] bg-[#eef4e5] p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex gap-3">
            <ShieldCheck size={19} className="shrink-0 text-[#59675c]" />
            <div>
              <h3 className="!text-sm text-[#59675c]">Your bookings stay with your account</h3>
              <p className="!mt-1.5 text-xs leading-relaxed text-[#59675c]">
                View your history or make an eligible change any time after signing in.
              </p>
            </div>
          </div>
          <Link
            href={`/manage?slug=${encodeURIComponent(data.business.slug)}`}
            className={cn(button, "shrink-0")}
          >
            My bookings <ArrowRight size={14} />
          </Link>
        </div>
      </div>}
      <div className="!mt-6 flex flex-col justify-center gap-3 sm:flex-row">
        <a
          className={secondary}
          href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
          target="_blank"
          rel="noreferrer"
        >
          <MessageCircle size={16} />
          Share session on WhatsApp <ExternalLink size={12} />
        </a>
        <button type="button" className={secondary} onClick={onBookAgain}>
          {guardianBooking ? "Book for another child" : "Book another session"} <ArrowRight size={15} />
        </button>
      </div>
      <p className="!mt-5 text-center text-[10px] text-[#59675c]">
        A good game is always worth making time for.
      </p>
    </main>
  );
}
