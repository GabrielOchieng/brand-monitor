# Mentions: gaps vs. enterprise social listening tools

Written 2026-12-24. Status: **items 1–5 shipped 2026-12-24** (approved and built in one pass,
each as its own PR); item 6 remains explicitly "not now". Scope is the `/mentions` feed
specifically (non-threat social posts),
not the threat-detection pipeline (`/threats`), which `ROADMAP.md` already benchmarks against
brand-protection competitors (ZeroFox, BrandShield, Bolster, Netcraft), and not new social data
sources, which `SOCIAL_LISTENING_PLAN.md` already covers (Meta comments, YouTube, LinkedIn/
Threads, with Telegram and logged-out scraping already ruled out on ToS grounds — not
re-litigated here).

## What we have today (read from the code, not assumed)

- One feed per brand, built from the **same daily Tavily searches** the threat pipeline already
  runs (`pipeline/socialSearchMonitorJob.ts`) — a result becomes a mention only when it's not a
  threat but still names the brand (`pipeline/brandMentions.ts: mentionFromResult`). No extra
  search credits, but the queries are threat-shaped (`"<brand> tickets booking offer whatsapp"`,
  brand name on social domains, number pivots), not listening-shaped — there's no query aimed at
  general sentiment/news chatter.
- Dedup by **exact URL only** (`BrandMention @@unique([brandId, url])`); a re-seen URL just bumps
  `lastSeenAt` (`recordMention`). No story/near-duplicate clustering.
- An LLM batch-classifies each post into one of 4 categories and one of 3 sentiments
  (`labelPendingMentions`, Gemini Flash, 25 posts/batch).
- The feed is **explicitly read-only** ("For reading, not triage" — `app/mentions/page.tsx`):
  platform/category/sentiment filters, paging, a 7-day summary (total, sentiment split, top
  category, unlabelled count). No tags, no assignment, no trend chart, no alerting.
- **Confirmed bug — the screenshot that started this**: the list timestamp is
  `m.firstSeenAt` (`app/mentions/page.tsx:197`), set to `now()` the moment **we** discover the
  post (`brandMentions.ts: recordMention`), never the post's actual publish date — because we
  never capture one. A months-old article surfacing in today's search shows "11m ago."
  - **Root cause, verified against Tavily's own API docs**: Tavily *does* return a
    `published_date` per result, but only when the request sets `include_published_date: true`
    (an `openapi.json`-documented, currently-beta parameter) — our `lib/tavily.ts` call never
    sets it, and `TavilyResult`/`MentionCandidate` has no field for it at all. No extra credit
    cost (1 credit either way; confirmed against Tavily's pricing docs), works on the `basic`
    search depth we already use.
  - **Fix**: add `include_published_date: true` to the Tavily request, add
    `published_date: string | null` to `TavilyResult`, thread it through `mentionFromResult` into
    a new `BrandMention.publishedAt` column, and show that in the UI when present (falling back
    to "found `firstSeenAt`" when Tavily returns null, worded differently so the two are never
    confused). **Needs a schema migration — flagging per CLAUDE.md, not touching it without your
    OK.**

## Verified competitor capabilities (product-researcher agent, sources in each bullet)

1. **Freshness**: no vendor publishes a hard SLA. Meltwater advertises keyword alerts active
   "within ~5 minutes" ([source](https://community.meltwater.com/alerts-205/getting-started-with-alerts-8058));
   Brandwatch's own status-page history shows real hours-scale ingestion delays even with
   "real-time" marketing ([source](https://isdown.app/status/brandwatch/incidents/516723-delay-in-x-twitter-data)).
2. **Dedup/clustering**: Brand24 groups mentions into AI "topics" scored on reach/sentiment/share
   of voice ([source](https://brand24.com/topic-analysis/)) — theme-level grouping, not confirmed
   as near-duplicate/syndication merging for any named vendor.
3. **Sentiment**: Mention.com claims 82% accuracy ([source](https://mention.com/sentiment-analysis));
   Sprinklr claims >80% across 100+ languages with per-language models
   ([source](https://www.sprinklr.com/help/articles/ai-enrichments/detect-the-sentiment-present-in-customer-messages-accurately/645b5278e66f2e36b45187ac)),
   though an independent reviewer found it drops to 60–80% for lower-resource languages
   ([source](https://www.ltimindtree.com/?p=141673)).
4. **Trend/volume & share of voice**: Brand24 ships competitor **share of voice** as a named,
   documented feature ([source](https://brand24.com/?p=47663)) plus a volume-over-time graph.
5. **Alerting**: Meltwater's "Spike Detection" and YouScan's "Smart Alerts" are
   baseline-deviation alerts with a sensitivity setting, not a user-set numeric threshold
   ([source](https://community.meltwater.com/alerts-205/understanding-alert-types-8057),
   [source](https://help.youscan.io/articles/881485-smart-alerts)); Emplifi documents an explicit
   numeric "mentions per hour exceeding N" option
   ([source](https://docs.emplifi.io/platform/latest/home/crisis-management-and-spike-alerts-in-listening)).
6. **Workflow**: Brandwatch Engage has assign-to-user with an email notification
   ([source](https://social-media-management-help.brandwatch.com/hc/en-us/articles/4508468814621));
   YouScan documents the same ([source](https://help.youscan.io/en/articles/3008637-assigning-mentions));
   Brand24 has tagging/bulk-tag, not assignment ([source](https://help.brand24.com/en/articles/9790753-tags)).
7. **Influence/reach**: Talkwalker exposes per-author reach/engagement via its API but explicitly
   **not** follower count, arguing engagement is the better signal
   ([source](https://developer.talkwalker.com/guides/use-histogram-api/influencers)). No vendor
   publishes raw follower-count-per-mention as a listening-feed field.
8. **Historical backfill**: Meltwater's own help center says a new saved search does **not**
   retroactively pull matching posts from before it was created, even within its ~15-month social
   retention window ([source](https://help.meltwater.com/en/articles/4064643-how-much-content-data-do-we-store)).

## Gaps (direct comparison: sourced competitor capability vs. our confirmed current behaviour)

- **Publish-date accuracy** — not just cosmetic: Meltwater's own alert logic depends on it (it
  suppresses re-alerting on content published >1 day ago, which requires knowing the real date).
  Ours is simply wrong today.
- **Mention volume trend over time** — Brand24/Talkwalker ship this; we show only a static 7-day
  total.
- **Share of voice vs. competitor brands** — a named Brand24 feature; we have none. (Distinct from
  the Compare page just shipped, which compares our *own* monitored brands to each other, not
  against external competitors' social mentions.)
- **Spike/threshold alerting** on mention volume or negative sentiment — shipped in some form by
  Meltwater, YouScan, Emplifi, Mention.com; we have no alerting on this feed at all.
- **Tagging** — Brand24 ships it; we have none.
- **Per-mention assignment/triage workflow** — Brandwatch Engage and YouScan ship it; ours is
  read-only by design (a deliberate choice worth keeping, not necessarily a gap to close).

## Opportunities, not confirmed competitor gaps (labelled as such)

- **Near-duplicate/syndication clustering** beyond exact-URL dedup: no named vendor had a public
  doc confirming this specific mechanism (Brand24's "topics" are theme-level, not dedup). Worth
  doing eventually, but not something we're demonstrably behind on.
- **Engagement/reach/influence scoring**: structurally blocked by our data source — Tavily search
  results carry no likes/shares/follower counts, and the real-time platform APIs that would
  provide them (Meta beyond the brand's own Page, X streaming, TikTok) are already ruled out in
  `SOCIAL_LISTENING_PLAN.md` on ToS/cost grounds. Not a near-term item.

## Prioritized roadmap

| # | What | Why this order | Effort |
|---|------|-----------------|--------|
| 1 | ~~**Fix the publish-date bug**~~ **Shipped 2026-12-24** (`include_published_date`, new `BrandMention.publishedAt` column, UI label fix) | Directly fixes the reported problem; every later trend/alert feature below would silently compute on the wrong timestamp otherwise, so it has to go first | Small, but needs a migration — your approval first |
| 2 | ~~**Mention volume-over-time chart**~~ **Shipped 2026-12-24** (daily counts, sentiment-split, reusing the page's existing sentiment colours rather than Compare's `--series` tokens since this chart has only one brand, not several to tell apart) | Table-stakes per Brand24/Talkwalker; cheap once #1 ships | Small–medium |
| 3 | ~~**Baseline-relative volume/negative-sentiment alert**~~ **Shipped 2026-12-24** (today vs. the trailing-14-day average mentions/day, not a fixed threshold — needs 5+ active baseline days and an absolute floor before it fires, so a brand's first week of mentions or a 0→1 blip never "spikes"; in-app notification only, deduped per brand per day) | Closes the biggest workflow gap (we currently alert on nothing in this feed) without over-building a numeric-threshold UI we don't have volume to justify | Medium |
| 4 | ~~**Lightweight tagging**~~ **Shipped 2026-12-24** (free-text labels only, no assignment/workflow — keeps the feature's deliberate "read-only" design; new `BrandMention.tags`, normalized/deduped/capped server-side in `lib/mentionTags.ts`) | Some of Brand24's organizational value without committing to a triage system that contradicts the page's own stated purpose | Small–medium |
| 5 | ~~**Share of voice across our own monitored brands**~~ **Shipped 2026-12-24** (not external competitors; new `BrandCompareStats.mentions30Days`, a "Share of voice" 100%-stacked bar plus a table column on `/compare`) | Cheapest way to approximate Brand24's headline differentiator — the data (mentions per brand) already exists, just needs cross-brand aggregation like Compare's | Small |
| 6 | **Not now**: engagement/reach/influence scoring, real near-duplicate/story clustering | Both need either premium real-time data (already ruled out) or a dedicated ML pipeline disproportionate to a secondary, non-threat feed | — |

## Decisions needed from you

1. Approve the `BrandMention.publishedAt` migration + the `include_published_date` Tavily change
   (item 1)? This is the one item that's a confirmed bug fix rather than a judgment call.
2. Agree with the order above, or re-prioritize (e.g. trend chart before the alert)?
3. Item 4 (tagging) nudges the feed slightly away from pure "read-only" — fine with that, or
   keep it strictly reading-only for now?
