import { describe, expect, it } from "vitest";
import { detectMentionSpike } from "./mentionSpike";
import type { MentionTrendPoint } from "./mentionTrend";

function point(total: number, negative = 0): MentionTrendPoint {
  return { day: "x", total, positive: 0, neutral: total - negative, negative };
}

describe("detectMentionSpike", () => {
  it("returns null without enough baseline history", () => {
    const trend = [point(0), point(1), point(0), point(1), point(0), point(1)];
    expect(detectMentionSpike(trend)).toBeNull();
  });

  it("flags a volume spike well above a steady baseline", () => {
    const baseline = Array.from({ length: 10 }, () => point(2));
    const trend = [...baseline, point(12)];
    const result = detectMentionSpike(trend);
    expect(result?.volumeSpike).toBe(true);
    expect(result?.todayTotal).toBe(12);
    expect(result?.baselineTotal).toBe(2);
  });

  it("does not flag ordinary day-to-day fluctuation", () => {
    const baseline = [point(2), point(3), point(1), point(2), point(3), point(2), point(1), point(2), point(3), point(2)];
    const trend = [...baseline, point(4)];
    expect(detectMentionSpike(trend)?.volumeSpike).toBe(false);
  });

  it("does not flag a tiny baseline hitting its absolute floor", () => {
    // baseline averages 0.5/day -- doubling that is 1, so without the floor a single
    // ordinary mention today would "spike".
    const baseline = [point(1), point(0), point(1), point(0), point(1), point(0), point(1), point(0), point(1), point(0)];
    const trend = [...baseline, point(1)];
    expect(detectMentionSpike(trend)?.volumeSpike).toBe(false);
  });

  it("flags a negative-sentiment spike even when total volume is normal", () => {
    const baseline = Array.from({ length: 10 }, () => point(5, 0));
    const trend = [...baseline, point(5, 4)];
    const result = detectMentionSpike(trend);
    expect(result?.negativeSpike).toBe(true);
    expect(result?.volumeSpike).toBe(false);
  });
});
