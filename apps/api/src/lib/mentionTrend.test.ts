import { describe, expect, it } from "vitest";
import { buildMentionTrend } from "./mentionTrend";

const now = new Date("2026-12-24T12:00:00Z");

describe("buildMentionTrend", () => {
  it("buckets by day, oldest first, today last", () => {
    const points = buildMentionTrend(
      [
        { sentiment: "positive", firstSeenAt: new Date("2026-12-24T01:00:00Z"), publishedAt: null },
        { sentiment: "negative", firstSeenAt: new Date("2026-12-23T01:00:00Z"), publishedAt: null },
      ],
      now,
      3
    );
    expect(points.map((p) => p.day)).toEqual(["-2d", "-1d", "Today"]);
    expect(points[2]).toMatchObject({ total: 1, positive: 1, negative: 0 });
    expect(points[1]).toMatchObject({ total: 1, negative: 1 });
    expect(points[0]).toMatchObject({ total: 0 });
  });

  it("prefers the real publish date over discovery time", () => {
    const points = buildMentionTrend(
      [{ sentiment: "neutral", firstSeenAt: new Date("2026-12-24T01:00:00Z"), publishedAt: new Date("2026-09-10T00:00:00Z") }],
      now,
      14
    );
    // Outside the 14-day window by publish date, even though discovered today.
    expect(points.every((p) => p.total === 0)).toBe(true);
  });

  it("drops mentions outside the window and counts unlabelled sentiment in total only", () => {
    const points = buildMentionTrend(
      [
        { sentiment: null, firstSeenAt: new Date("2026-12-24T01:00:00Z"), publishedAt: null },
        { sentiment: "positive", firstSeenAt: new Date("2026-01-01T00:00:00Z"), publishedAt: null },
      ],
      now,
      14
    );
    const today = points[points.length - 1];
    expect(today.total).toBe(1);
    expect(today.positive + today.neutral + today.negative).toBe(0);
  });
});
