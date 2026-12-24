// Baseline-relative spike detection for the mentions feed (MENTIONS_IMPROVEMENT_PLAN.md item
// 3). Compares today's bucket from buildMentionTrend (lib/mentionTrend.ts) against the average
// of the preceding days, rather than a fixed threshold -- a brand that normally gets 20
// mentions/day needs a much bigger jump to be newsworthy than one that normally gets 1.

import type { MentionTrendPoint } from "./mentionTrend";

// A brand needs this many days with at least one mention before "today" can be judged against
// a baseline -- otherwise a brand's first few days of mentions (baseline near zero) would look
// like an infinite spike.
const MIN_BASELINE_ACTIVE_DAYS = 5;

export interface MentionSpike {
  volumeSpike: boolean;
  negativeSpike: boolean;
  todayTotal: number;
  todayNegative: number;
  baselineTotal: number;
  baselineNegative: number;
}

// `trend` must be `buildMentionTrend`'s output with at least MIN_BASELINE_ACTIVE_DAYS+1 days,
// most-recent-last (as buildMentionTrend returns it): the last point is "today", the rest is
// the baseline window.
export function detectMentionSpike(trend: MentionTrendPoint[]): MentionSpike | null {
  if (trend.length < MIN_BASELINE_ACTIVE_DAYS + 1) return null;
  const today = trend[trend.length - 1];
  const baselineDays = trend.slice(0, -1);
  const activeDays = baselineDays.filter((d) => d.total > 0).length;
  if (activeDays < MIN_BASELINE_ACTIVE_DAYS) return null;

  const baselineTotal = baselineDays.reduce((sum, d) => sum + d.total, 0) / baselineDays.length;
  const baselineNegative = baselineDays.reduce((sum, d) => sum + d.negative, 0) / baselineDays.length;

  // Double the baseline AND a minimum absolute floor, so a brand's baseline of 0.2/day doesn't
  // "spike" at a single ordinary mention, and a baseline of 50/day doesn't spike at 51.
  const volumeSpike = today.total >= Math.max(baselineTotal * 2, baselineTotal + 3, 4);
  const negativeSpike = today.negative >= Math.max(baselineNegative * 2, baselineNegative + 2, 3);

  return { volumeSpike, negativeSpike, todayTotal: today.total, todayNegative: today.negative, baselineTotal, baselineNegative };
}
