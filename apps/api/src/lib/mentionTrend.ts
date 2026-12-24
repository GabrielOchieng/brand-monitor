// Daily mention volume for the Mentions page's trend chart (MENTIONS_IMPROVEMENT_PLAN.md item
// 2). Bucketed by the mention's best-known actual date -- its real publish date when Tavily
// found one, our own discovery time otherwise (lib/tavily.ts, brandMentions.ts) -- not purely
// by discovery time, so the chart doesn't just recreate the stale-timestamp problem item 1 fixed.

export interface MentionTrendInput {
  sentiment: string | null;
  firstSeenAt: Date;
  publishedAt: Date | null;
}

export interface MentionTrendPoint {
  day: string; // "Today", "-1d", ... "-(days-1)d"
  total: number;
  positive: number;
  neutral: number;
  negative: number;
}

export function buildMentionTrend(mentions: MentionTrendInput[], now: Date, days = 14): MentionTrendPoint[] {
  const points: MentionTrendPoint[] = Array.from({ length: days }, (_, i) => ({
    day: i === days - 1 ? "Today" : `-${days - 1 - i}d`,
    total: 0,
    positive: 0,
    neutral: 0,
    negative: 0,
  }));

  const startOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const DAY = 86_400_000;
  for (const m of mentions) {
    const at = m.publishedAt ?? m.firstSeenAt;
    const ago = Math.floor((startOfToday - Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())) / DAY);
    if (ago < 0 || ago >= days) continue;
    const point = points[days - 1 - ago];
    point.total++;
    if (m.sentiment === "positive" || m.sentiment === "neutral" || m.sentiment === "negative") point[m.sentiment]++;
  }
  return points;
}
