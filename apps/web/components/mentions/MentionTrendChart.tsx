"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "../../lib/cn";

export interface MentionTrendPoint {
  day: string;
  total: number;
  positive: number;
  neutral: number;
  negative: number;
}

// Same sentiment colours as the dot/pill elsewhere on this page (app/mentions/page.tsx's
// SENTIMENT_DOT) -- never a different palette for the same meaning on the same page.
const SENTIMENT_ORDER = ["negative", "neutral", "positive"] as const;
const SENTIMENT_COLOR: Record<(typeof SENTIMENT_ORDER)[number], string> = {
  negative: "var(--sev-critical)",
  neutral: "var(--sev-low)",
  positive: "var(--ok)",
};
const SENTIMENT_LABEL: Record<(typeof SENTIMENT_ORDER)[number], string> = { negative: "Negative", neutral: "Neutral", positive: "Positive" };

function ChartTooltip({ active, label, payload }: { active?: boolean; label?: string; payload?: Array<{ name?: string; value?: number; color?: string }> }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-popover">
      <div className="mb-1 font-semibold text-foreground">{label}</div>
      <div className="flex flex-col gap-0.5">
        {payload
          .filter((p) => (p.value ?? 0) > 0)
          .map((p, i) => (
            <div key={i} className="flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-[1px]" style={{ background: p.color }} aria-hidden="true" />
              <span>{p.name}</span>
              <span className="ml-auto font-mono tabular text-foreground">{p.value}</span>
            </div>
          ))}
      </div>
    </div>
  );
}

// Daily mention volume, stacked by sentiment, bucketed by each mention's best-known actual
// date (its real publish date when we have one, our own discovery time otherwise --
// lib/mentionTrend.ts), so this doesn't recreate the stale-timestamp problem the publish-date
// fix closed.
export function MentionTrendChart({ data, className }: { data: MentionTrendPoint[]; className?: string }) {
  return (
    <div className={cn("h-[220px] w-full", className)}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 4, right: 8, left: -20, bottom: 4 }} barCategoryGap="20%">
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="day" tick={{ fill: "var(--subtle)", fontSize: 11 }} axisLine={{ stroke: "var(--border)" }} tickLine={false} interval={2} />
          <YAxis allowDecimals={false} tick={{ fill: "var(--subtle)", fontSize: 11 }} axisLine={{ stroke: "var(--border)" }} tickLine={false} width={28} />
          <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--hover)" }} />
          <Legend formatter={(value) => <span className="text-xs text-muted-foreground">{SENTIMENT_LABEL[value as (typeof SENTIMENT_ORDER)[number]] ?? value}</span>} iconType="square" iconSize={9} />
          {SENTIMENT_ORDER.map((s, i) => (
            <Bar
              key={s}
              dataKey={s}
              name={s}
              stackId="sentiment"
              fill={SENTIMENT_COLOR[s]}
              stroke="var(--card)"
              strokeWidth={2}
              barSize={24}
              radius={i === SENTIMENT_ORDER.length - 1 ? [4, 4, 0, 0] : 0}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
