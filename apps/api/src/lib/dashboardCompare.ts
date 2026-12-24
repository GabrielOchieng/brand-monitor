// Aggregation behind GET /api/dashboard/compare -- pure so it's testable without a database;
// the route (routes/findings.ts) does the two queries and hands the rows here. Mirrors the
// per-brand computation in the single-brand /api/dashboard/summary (same open/severity/
// newThisWeek/newPerDay definitions), just grouped over every brand from one query each
// instead of one query pair per brand.
import type { BrandCompareStats, Severity } from "@brand-monitor/shared";
import { perDay } from "./findingView";

export interface CompareBrandInput {
  id: string;
  name: string;
  primaryDomain: string;
  monitoringPausedAt: Date | null;
}

export interface CompareFindingInput {
  brandId: string;
  severity: string;
  status: string;
  riskScore: number;
  firstDetectedAt: Date;
}

export interface CompareTakedownInput {
  brandId: string;
  status: string;
  requestedAt: Date;
  resolvedAt: Date | null;
}

export interface CompareMentionInput {
  brandId: string;
  firstSeenAt: Date;
}

const CLOSED = new Set(["false_positive", "resolved"]);

export function buildBrandCompareStats(
  brands: CompareBrandInput[],
  findings: CompareFindingInput[],
  takedowns: CompareTakedownInput[],
  mentions: CompareMentionInput[],
  now: Date
): BrandCompareStats[] {
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  return brands.map((brand) => {
    const brandFindings = findings.filter((f) => f.brandId === brand.id);
    const open = brandFindings.filter((f) => !CLOSED.has(f.status));
    const openBySeverity = { low: 0, medium: 0, high: 0, critical: 0 } as Record<Severity, number>;
    for (const f of open) openBySeverity[f.severity as Severity] = (openBySeverity[f.severity as Severity] ?? 0) + 1;
    const needsDecision = open.filter((f) => f.severity === "critical" || f.severity === "high").length;
    const newThisWeek = brandFindings.filter((f) => f.firstDetectedAt >= weekAgo).length;
    const avgOpenScore = open.length ? Math.round(open.reduce((sum, f) => sum + f.riskScore, 0) / open.length) : 0;

    const brandTakedowns = takedowns.filter((t) => t.brandId === brand.id);
    const takedownsLast30Days = brandTakedowns.filter((t) => t.status === "completed" && t.resolvedAt && t.resolvedAt >= monthAgo).length;
    const openTakedownCount = brandTakedowns.filter((t) => t.status === "requested" || t.status === "acknowledged").length;

    const mentions30Days = mentions.filter((m) => m.brandId === brand.id && m.firstSeenAt >= monthAgo).length;

    return {
      brand: {
        id: brand.id,
        name: brand.name,
        primaryDomain: brand.primaryDomain,
        monitoringPausedAt: brand.monitoringPausedAt ? brand.monitoringPausedAt.toISOString() : null,
      },
      openTotal: open.length,
      openBySeverity,
      needsDecision,
      newThisWeek,
      newPerDay: perDay(brandFindings.map((f) => f.firstDetectedAt), now, 14),
      avgOpenScore,
      takedownsLast30Days,
      openTakedownCount,
      mentions30Days,
    };
  });
}
