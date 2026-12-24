// A member's personal filter on top of the org's own alert rules (routes/alertRules.ts) --
// those decide whether an alert fires for the org at all; NotificationPreference decides
// whether a given member sees it in-app or gets the email. No row = no customization = sees
// and gets everything the org's rules allow, exactly like every member before this existed.
import type { Prisma } from "@prisma/client";
import { NOTIFICATION_KINDS } from "./notificationKinds";

export interface NotificationPreferenceLike {
  brandIds: string[];
  mutedKinds: string[];
}

// Up to this many brands/kinds a member can pick -- generous for any real org, just a sanity
// cap against a malformed request.
const MAX_BRAND_IDS = 50;
const MAX_MUTED_KINDS = NOTIFICATION_KINDS.length;

// Keeps only brand ids that are actually this org's brands, and kinds this app actually knows
// about -- a client can send anything, so this is the single place that decides what's stored.
export function normalizeBrandIds(input: readonly string[], orgBrandIds: ReadonlySet<string>): string[] {
  return [...new Set(input.filter((id) => orgBrandIds.has(id)))].slice(0, MAX_BRAND_IDS);
}

export function normalizeMutedKinds(input: readonly string[]): string[] {
  const known = new Set(NOTIFICATION_KINDS);
  return [...new Set(input.filter((k) => known.has(k)))].slice(0, MAX_MUTED_KINDS);
}

// The extra `where` clause a member's preference adds to the org-wide notification list.
// Empty/missing preference adds nothing. A notification with no brandId/kind (an org-wide
// notice) always passes through regardless of the member's brand filter.
export function notificationPreferenceWhere(pref: NotificationPreferenceLike | null): Prisma.NotificationWhereInput {
  if (!pref) return {};
  const and: Prisma.NotificationWhereInput[] = [];
  if (pref.mutedKinds.length > 0) and.push({ OR: [{ kind: null }, { kind: { notIn: pref.mutedKinds } }] });
  if (pref.brandIds.length > 0) and.push({ OR: [{ brandId: null }, { brandId: { in: pref.brandIds } }] });
  return and.length > 0 ? { AND: and } : {};
}

export interface NotificationPolicyLike {
  defaultBrandIds: string[];
  defaultMutedKinds: string[];
  lockedKinds: string[];
}

export interface EffectivePreference extends NotificationPreferenceLike {
  // False once a member has any NotificationPreference row of their own, even an empty one --
  // from then on their own choice fully replaces the org default, forever (no org default
  // ever overrides a row that exists). True only for a member with no row at all.
  customized: boolean;
  lockedKinds: string[];
}

// What a member actually sees/gets, combining their own preference (if any) with the org's
// policy: an org default only applies when the member has never customized; locked kinds are
// always muted for everyone, unioned in on top of whatever else is muted, with no way to
// override them (not even by the member's own preference or the org default).
export function effectivePreference(
  pref: NotificationPreferenceLike | null,
  policy: NotificationPolicyLike | null,
): EffectivePreference {
  const customized = pref !== null;
  const base: NotificationPreferenceLike = customized
    ? pref
    : { brandIds: policy?.defaultBrandIds ?? [], mutedKinds: policy?.defaultMutedKinds ?? [] };
  const lockedKinds = policy?.lockedKinds ?? [];
  const mutedKinds = [...new Set([...base.mutedKinds, ...lockedKinds])];
  return { brandIds: base.brandIds, mutedKinds, customized, lockedKinds };
}

export interface RecipientCandidate {
  userId: string;
  email: string;
}

export interface PreferenceRow extends NotificationPreferenceLike {
  userId: string;
}

// Which of an alert's would-be email recipients actually want this one, given each member's
// own preference (if they have one) and the event's brand/kind. Used by queue/alertDispatch.ts
// and lib/takedownNotify.ts so the same alert email can go to a different subset of the org
// depending on what each member chose.
export function filterRecipients(members: RecipientCandidate[], prefs: PreferenceRow[], event: { brandId: string | null; kind: string }): string[] {
  const byUser = new Map(prefs.map((p) => [p.userId, p]));
  return members
    .filter((m) => {
      const pref = byUser.get(m.userId);
      if (!pref) return true;
      if (pref.mutedKinds.includes(event.kind)) return false;
      if (pref.brandIds.length > 0 && event.brandId && !pref.brandIds.includes(event.brandId)) return false;
      return true;
    })
    .map((m) => m.email);
}
