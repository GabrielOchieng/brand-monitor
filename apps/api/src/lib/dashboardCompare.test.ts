import { describe, it, expect } from "vitest";
import { buildBrandCompareStats, type CompareBrandInput, type CompareFindingInput, type CompareMentionInput, type CompareTakedownInput } from "./dashboardCompare";

const now = new Date("2026-12-24T00:00:00Z");

const brands: CompareBrandInput[] = [
  { id: "b1", name: "jambojet", primaryDomain: "jambojet.com", monitoringPausedAt: null },
  { id: "b2", name: "kenya-airways", primaryDomain: "kenya-airways.com", monitoringPausedAt: new Date("2026-12-01T00:00:00Z") },
];

describe("buildBrandCompareStats", () => {
  it("groups findings and takedowns per brand, in brand order", () => {
    const findings: CompareFindingInput[] = [
      { brandId: "b1", severity: "critical", status: "new", riskScore: 90, firstDetectedAt: new Date("2026-12-23T00:00:00Z") },
      { brandId: "b1", severity: "low", status: "resolved", riskScore: 10, firstDetectedAt: new Date("2026-12-01T00:00:00Z") },
      { brandId: "b2", severity: "high", status: "investigating", riskScore: 70, firstDetectedAt: new Date("2026-12-20T00:00:00Z") },
    ];
    const takedowns: CompareTakedownInput[] = [
      { brandId: "b1", status: "completed", requestedAt: new Date("2026-12-10T00:00:00Z"), resolvedAt: new Date("2026-12-12T00:00:00Z") },
      { brandId: "b2", status: "requested", requestedAt: new Date("2026-12-22T00:00:00Z"), resolvedAt: null },
    ];

    const result = buildBrandCompareStats(brands, findings, takedowns, [], now);

    expect(result.map((r) => r.brand.id)).toEqual(["b1", "b2"]);

    const b1 = result[0];
    expect(b1.openTotal).toBe(1); // the resolved finding is excluded
    expect(b1.openBySeverity).toEqual({ low: 0, medium: 0, high: 0, critical: 1 });
    expect(b1.needsDecision).toBe(1);
    expect(b1.newThisWeek).toBe(1);
    expect(b1.avgOpenScore).toBe(90);
    expect(b1.takedownsLast30Days).toBe(1);
    expect(b1.openTakedownCount).toBe(0);

    const b2 = result[1];
    expect(b2.brand.monitoringPausedAt).toBe("2026-12-01T00:00:00.000Z");
    expect(b2.openTotal).toBe(1);
    expect(b2.needsDecision).toBe(1);
    expect(b2.takedownsLast30Days).toBe(0);
    expect(b2.openTakedownCount).toBe(1);
  });

  it("returns zeroed stats for a brand with no findings, takedowns or mentions", () => {
    const [stats] = buildBrandCompareStats([brands[0]], [], [], [], now);
    expect(stats.openTotal).toBe(0);
    expect(stats.openBySeverity).toEqual({ low: 0, medium: 0, high: 0, critical: 0 });
    expect(stats.avgOpenScore).toBe(0);
    expect(stats.newPerDay).toHaveLength(14);
    expect(stats.newPerDay.every((n) => n === 0)).toBe(true);
    expect(stats.mentions30Days).toBe(0);
  });

  it("excludes a brand's own completed takedowns past the 30-day window", () => {
    const takedowns: CompareTakedownInput[] = [
      { brandId: "b1", status: "completed", requestedAt: new Date("2026-10-01T00:00:00Z"), resolvedAt: new Date("2026-10-05T00:00:00Z") },
    ];
    const [stats] = buildBrandCompareStats([brands[0]], [], takedowns, [], now);
    expect(stats.takedownsLast30Days).toBe(0);
  });

  it("counts each brand's own mentions within the last 30 days, in brand order", () => {
    const mentions: CompareMentionInput[] = [
      { brandId: "b1", firstSeenAt: new Date("2026-12-20T00:00:00Z") },
      { brandId: "b1", firstSeenAt: new Date("2026-12-10T00:00:00Z") },
      { brandId: "b1", firstSeenAt: new Date("2026-10-01T00:00:00Z") }, // outside the window
      { brandId: "b2", firstSeenAt: new Date("2026-12-22T00:00:00Z") },
    ];
    const result = buildBrandCompareStats(brands, [], [], mentions, now);
    expect(result[0].mentions30Days).toBe(2);
    expect(result[1].mentions30Days).toBe(1);
  });
});
