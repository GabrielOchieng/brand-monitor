import { env } from "../env";
import { adminPrisma } from "../adminDb";

// Tavily web search (https://docs.tavily.com) -- the discovery source for social accounts,
// web pages (pipeline/webSearchFindings.ts) and fact-checks (pipeline/socialSearchMonitorJob.ts).
// Picked 2026-10-19 because it's the only search API checked that is still free with no
// card: 1,000 credits a month, a basic search costs 1. Google's Custom Search JSON API is closed to new customers, Bing's
// was retired, Brave's free tier now needs a card. Each response is a few KB of JSON.
//
// Every call goes through the monthly counter below first, so a bug or a growing brand
// count can't run past the free allowance -- Tavily bills per credit beyond it.

const TAVILY_SEARCH_URL = "https://api.tavily.com/search";
const PROVIDER = "tavily";

export interface TavilyResult {
  url: string;
  title: string | null;
  content: string | null;
  // The source's publish/last-updated date, when Tavily can detect one (null otherwise --
  // common for social posts). Only present because we ask for it (include_published_date);
  // an estimate per Tavily's own docs, so can be later than the true publish date, but still
  // far better than our own discovery time for "when was this actually posted" (mentions feed).
  publishedDate: string | null;
}

export type TavilySearchOutcome =
  | { status: "ok"; results: TavilyResult[] }
  | { status: "budget_exhausted" }
  | { status: "error"; error: string };

export function tavilyPeriod(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

// Last count seen this process, for /health/jobs -- which an uptime monitor hits every 5
// minutes, so it reads this instead of querying the database.
let lastKnownUsage: { period: string; used: number; cap: number } | null = null;

export function tavilyUsageSnapshot() {
  return lastKnownUsage;
}

// Reserves one credit; false when this month's cap is already used up. Counted before the
// call, so a failed request still uses its slot -- erring toward under-spending.
async function reserveCredit(now: Date): Promise<boolean> {
  const rows = await adminPrisma.$queryRaw<Array<{ count: number }>>`
    INSERT INTO "provider_usage" ("provider", "period", "count") VALUES (${PROVIDER}, ${tavilyPeriod(now)}, 1)
    ON CONFLICT ("provider", "period") DO UPDATE SET "count" = "provider_usage"."count" + 1
    RETURNING "count"`;
  lastKnownUsage = { period: tavilyPeriod(now), used: Math.min(rows[0].count, env.tavilyMonthlyCap), cap: env.tavilyMonthlyCap };
  return rows[0].count <= env.tavilyMonthlyCap;
}

// Also counted per brand (brand_usage) for the admin panel's usage view. Best effort: a failed
// per-brand count never blocks the search; the global counter above is what enforces the cap.
async function countForBrand(brandId: string, now: Date): Promise<void> {
  await adminPrisma.$executeRaw`
    INSERT INTO "brand_usage" ("brand_id", "period", "provider", "count") VALUES (${brandId}, ${tavilyPeriod(now)}, ${PROVIDER}, 1)
    ON CONFLICT ("brand_id", "period", "provider") DO UPDATE SET "count" = "brand_usage"."count" + 1`;
}

// Split out so the mapping (including the published-date pass-through) is unit-testable
// against a saved response, without a network call.
export function parseTavilyResults(body: { results?: Array<{ url?: string; title?: string; content?: string; published_date?: string }> }): TavilyResult[] {
  return (body.results ?? [])
    .filter((r): r is { url: string; title?: string; content?: string; published_date?: string } => typeof r.url === "string")
    .map((r) => ({ url: r.url, title: r.title ?? null, content: r.content ?? null, publishedDate: r.published_date ?? null }));
}

export async function tavilySearch(
  query: string,
  options: { brandId: string; includeDomains?: string[]; excludeDomains?: string[]; timeRange: "week" | "month"; maxResults?: number },
  now: Date = new Date()
): Promise<TavilySearchOutcome> {
  if (!(await reserveCredit(now))) return { status: "budget_exhausted" };
  await countForBrand(options.brandId, now).catch((err) => console.warn(`[tavily] per-brand count failed: ${String(err)}`));
  try {
    const res = await fetch(TAVILY_SEARCH_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.tavilyApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        query,
        search_depth: "basic",
        max_results: options.maxResults ?? 20,
        ...(options.includeDomains ? { include_domains: options.includeDomains } : {}),
        ...(options.excludeDomains ? { exclude_domains: options.excludeDomains } : {}),
        time_range: options.timeRange,
        // Beta per Tavily's docs as of 2026-12; no extra credit cost. Without this the
        // field is simply absent, not an error, so this degrades gracefully if it's ever
        // pulled -- every result just goes back to publishedDate: null.
        include_published_date: true,
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) return { status: "error", error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
    const body = (await res.json()) as { results?: Array<{ url?: string; title?: string; content?: string; published_date?: string }> };
    return { status: "ok", results: parseTavilyResults(body) };
  } catch (err: any) {
    return { status: "error", error: String(err?.message ?? err) };
  }
}
