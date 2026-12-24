import { describe, expect, it } from "vitest";
import { effectivePreference, filterRecipients, normalizeBrandIds, normalizeMutedKinds, notificationPreferenceWhere } from "./notificationPreference";

describe("normalizeBrandIds", () => {
  it("keeps only ids that belong to the org", () => {
    const orgBrandIds = new Set(["b1", "b2"]);
    expect(normalizeBrandIds(["b1", "unknown", "b2"], orgBrandIds)).toEqual(["b1", "b2"]);
  });

  it("dedupes", () => {
    const orgBrandIds = new Set(["b1"]);
    expect(normalizeBrandIds(["b1", "b1"], orgBrandIds)).toEqual(["b1"]);
  });
});

describe("normalizeMutedKinds", () => {
  it("keeps only known kinds", () => {
    expect(normalizeMutedKinds(["new_finding", "not_a_real_kind"])).toEqual(["new_finding"]);
  });

  it("dedupes", () => {
    expect(normalizeMutedKinds(["mention_spike", "mention_spike"])).toEqual(["mention_spike"]);
  });
});

describe("notificationPreferenceWhere", () => {
  it("adds nothing for a missing preference", () => {
    expect(notificationPreferenceWhere(null)).toEqual({});
  });

  it("adds nothing for an empty preference (no customization)", () => {
    expect(notificationPreferenceWhere({ brandIds: [], mutedKinds: [] })).toEqual({});
  });

  it("excludes muted kinds but lets a kindless notice through", () => {
    const where = notificationPreferenceWhere({ brandIds: [], mutedKinds: ["mention_spike"] });
    expect(where).toEqual({ AND: [{ OR: [{ kind: null }, { kind: { notIn: ["mention_spike"] } }] }] });
  });

  it("restricts to chosen brands but lets a brandless notice through", () => {
    const where = notificationPreferenceWhere({ brandIds: ["b1"], mutedKinds: [] });
    expect(where).toEqual({ AND: [{ OR: [{ brandId: null }, { brandId: { in: ["b1"] } }] }] });
  });
});

describe("effectivePreference", () => {
  it("defaults to all-brands, nothing muted with no preference and no policy", () => {
    expect(effectivePreference(null, null)).toEqual({ brandIds: [], mutedKinds: [], customized: false, lockedKinds: [] });
  });

  it("uses the member's own preference as-is when they've customized, ignoring org defaults", () => {
    const pref = { brandIds: ["b1"], mutedKinds: ["new_finding"] };
    const policy = { defaultBrandIds: ["b2"], defaultMutedKinds: ["takedown_activity"], lockedKinds: [] };
    expect(effectivePreference(pref, policy)).toEqual({ brandIds: ["b1"], mutedKinds: ["new_finding"], customized: true, lockedKinds: [] });
  });

  it("falls back to the org's defaults when the member has no preference of their own", () => {
    const policy = { defaultBrandIds: ["b2"], defaultMutedKinds: ["takedown_activity"], lockedKinds: [] };
    expect(effectivePreference(null, policy)).toEqual({ brandIds: ["b2"], mutedKinds: ["takedown_activity"], customized: false, lockedKinds: [] });
  });

  it("unions locked kinds into a customized member's muted kinds -- no override possible", () => {
    const pref = { brandIds: [], mutedKinds: ["new_finding"] };
    const policy = { defaultBrandIds: [], defaultMutedKinds: [], lockedKinds: ["mention_spike"] };
    expect(effectivePreference(pref, policy)).toEqual({
      brandIds: [],
      mutedKinds: ["new_finding", "mention_spike"],
      customized: true,
      lockedKinds: ["mention_spike"],
    });
  });

  it("keeps the member's own brand choice even when the org sets a default (already customized)", () => {
    const pref = { brandIds: ["b1"], mutedKinds: [] };
    const policy = { defaultBrandIds: ["b2"], defaultMutedKinds: [], lockedKinds: [] };
    expect(effectivePreference(pref, policy).brandIds).toEqual(["b1"]);
  });
});

describe("filterRecipients", () => {
  const members = [
    { userId: "u1", email: "u1@example.com" },
    { userId: "u2", email: "u2@example.com" },
  ];

  it("includes everyone when nobody has a preference", () => {
    expect(filterRecipients(members, [], { brandId: "b1", kind: "new_finding" })).toEqual(["u1@example.com", "u2@example.com"]);
  });

  it("drops a member who muted this kind", () => {
    const prefs = [{ userId: "u1", brandIds: [], mutedKinds: ["new_finding"] }];
    expect(filterRecipients(members, prefs, { brandId: "b1", kind: "new_finding" })).toEqual(["u2@example.com"]);
  });

  it("drops a member whose brand list doesn't include this brand", () => {
    const prefs = [{ userId: "u1", brandIds: ["other-brand"], mutedKinds: [] }];
    expect(filterRecipients(members, prefs, { brandId: "b1", kind: "new_finding" })).toEqual(["u2@example.com"]);
  });

  it("never excludes anyone from a brandless (org-wide) event based on brand", () => {
    const prefs = [{ userId: "u1", brandIds: ["other-brand"], mutedKinds: [] }];
    expect(filterRecipients(members, prefs, { brandId: null, kind: "takedown_activity" })).toEqual(["u1@example.com", "u2@example.com"]);
  });
});
