"use client";

import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { BrandCompareStats, Severity } from "@brand-monitor/shared";
import { cn } from "../../lib/cn";

// Fixed categorical order (dataviz skill: "assign categorical hues in fixed order, never
// cycled") -- brand N always gets slot N, as long as the API's brand order (by createdAt)
// stays stable, which it does. Capped at 6 validated slots (theme.css); past that, the
// chart shows only the first 6 and the table below lists every brand regardless.
const SERIES_COLORS = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-6)"];
const MAX_CHART_SERIES = SERIES_COLORS.length;

const SEVERITY_ORDER: Severity[] = ["low", "medium", "high", "critical"];
const SEVERITY_COLOR: Record<Severity, string> = {
  low: "var(--sev-low)",
  medium: "var(--sev-medium)",
  high: "var(--sev-high)",
  critical: "var(--sev-critical)",
};
const SEVERITY_LABEL: Record<Severity, string> = { low: "Low", medium: "Medium", high: "High", critical: "Critical" };

function ChartTooltip({ active, label, payload, formatLabel }: { active?: boolean; label?: string; payload?: Array<{ name?: string; value?: number; color?: string }>; formatLabel?: (name: string) => string }) {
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
              <span>{formatLabel ? formatLabel(p.name ?? "") : p.name}</span>
              <span className="ml-auto font-mono tabular text-foreground">{p.value}</span>
            </div>
          ))}
      </div>
    </div>
  );
}

// Open threats per brand, stacked by severity. Severity keeps its reserved status colour
// (never a categorical one) since that's exactly what this segment means here.
export function SeverityCompareChart({ data, className }: { data: BrandCompareStats[]; className?: string }) {
  const rows = data.slice(0, MAX_CHART_SERIES).map((d) => ({ name: d.brand.name, ...d.openBySeverity }));
  return (
    <div className={cn("h-[260px] w-full", className)}>
      <ResponsiveContainer>
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 24, left: 4, bottom: 4 }} barSize={24}>
          <CartesianGrid stroke="var(--border)" horizontal={false} />
          <XAxis type="number" allowDecimals={false} tick={{ fill: "var(--subtle)", fontSize: 11 }} axisLine={{ stroke: "var(--border)" }} tickLine={false} />
          <YAxis type="category" dataKey="name" width={110} tick={{ fill: "var(--muted-foreground)", fontSize: 12 }} axisLine={{ stroke: "var(--border)" }} tickLine={false} />
          <Tooltip content={<ChartTooltip formatLabel={(s) => SEVERITY_LABEL[s as Severity] ?? s} />} cursor={{ fill: "var(--hover)" }} />
          <Legend
            formatter={(value) => <span className="text-xs text-muted-foreground">{SEVERITY_LABEL[value as Severity] ?? value}</span>}
            iconType="square"
            iconSize={9}
          />
          {SEVERITY_ORDER.map((sev, i) => (
            <Bar
              key={sev}
              dataKey={sev}
              name={sev}
              stackId="severity"
              fill={SEVERITY_COLOR[sev]}
              stroke="var(--card)"
              strokeWidth={2}
              radius={i === SEVERITY_ORDER.length - 1 ? [0, 4, 4, 0] : 0}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// New findings per day, last 14 days, one line per brand -- brand identity, so a categorical
// colour (never severity's). Ends are direct-labeled via the legend (names stay well apart
// in the legend row rather than crowding the plot) plus the tooltip for exact values.
export function TrendCompareChart({ data, className }: { data: BrandCompareStats[]; className?: string }) {
  const chartBrands = data.slice(0, MAX_CHART_SERIES);
  const days = chartBrands[0]?.newPerDay.length ?? 14;
  const rows = Array.from({ length: days }, (_, i) => {
    const row: Record<string, number | string> = { day: `${days - i - 1 === 0 ? "Today" : `-${days - i - 1}d`}` };
    for (const b of chartBrands) row[b.brand.name] = b.newPerDay[i] ?? 0;
    return row;
  });
  return (
    <div className={cn("h-[260px] w-full", className)}>
      <ResponsiveContainer>
        <LineChart data={rows} margin={{ top: 4, right: 16, left: -16, bottom: 4 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="day" tick={{ fill: "var(--subtle)", fontSize: 11 }} axisLine={{ stroke: "var(--border)" }} tickLine={false} interval={2} />
          <YAxis allowDecimals={false} tick={{ fill: "var(--subtle)", fontSize: 11 }} axisLine={{ stroke: "var(--border)" }} tickLine={false} width={28} />
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: "var(--border-strong)", strokeWidth: 1 }} />
          <Legend iconType="plainline" formatter={(value) => <span className="text-xs text-muted-foreground">{value}</span>} />
          {chartBrands.map((b, i) => (
            <Line
              key={b.brand.id}
              type="monotone"
              dataKey={b.brand.name}
              stroke={SERIES_COLORS[i]}
              strokeWidth={2}
              dot={{ r: 2.5, strokeWidth: 2, stroke: "var(--card)", fill: SERIES_COLORS[i] }}
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// Share of voice: each brand's slice of the org's total mentions feed volume, last 30 days
// (MENTIONS_IMPROVEMENT_PLAN.md item 5). One 100%-stacked horizontal bar rather than a pie --
// easier to compare adjacent segment widths than wedge areas, and it reuses the same
// categorical palette and stacked-bar shape as the severity chart above.
export function ShareOfVoiceChart({ data, className }: { data: BrandCompareStats[]; className?: string }) {
  const chartBrands = data.slice(0, MAX_CHART_SERIES);
  const total = chartBrands.reduce((sum, b) => sum + b.mentions30Days, 0);
  const row: Record<string, number | string> = { name: "Mentions, last 30 days" };
  for (const b of chartBrands) row[b.brand.name] = b.mentions30Days;

  return (
    <div className={cn("h-[88px] w-full", className)}>
      <ResponsiveContainer>
        <BarChart data={[row]} layout="vertical" margin={{ top: 4, right: 24, left: 4, bottom: 4 }} barSize={28}>
          <XAxis type="number" hide />
          <YAxis type="category" dataKey="name" hide />
          <Tooltip
            content={
              <ChartTooltip
                formatLabel={(name) => {
                  const brand = chartBrands.find((b) => b.brand.name === name);
                  const pct = total > 0 && brand ? Math.round((brand.mentions30Days / total) * 100) : 0;
                  return `${name} (${pct}%)`;
                }}
              />
            }
            cursor={{ fill: "var(--hover)" }}
          />
          <Legend iconType="square" iconSize={9} formatter={(value) => <span className="text-xs text-muted-foreground">{value}</span>} />
          {chartBrands.map((b, i) => (
            <Bar key={b.brand.id} dataKey={b.brand.name} name={b.brand.name} stackId="sov" fill={SERIES_COLORS[i]} stroke="var(--card)" strokeWidth={2} radius={i === chartBrands.length - 1 ? [0, 4, 4, 0] : 0} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export { SERIES_COLORS, MAX_CHART_SERIES };
