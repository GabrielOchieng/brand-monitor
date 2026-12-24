// Lightweight tagging for the mentions feed (MENTIONS_IMPROVEMENT_PLAN.md item 4): free-text
// organizing labels an analyst adds by hand, deliberately not an assignment/status workflow, so
// the feed stays read-only by design.

export const MAX_TAGS = 8;
export const MAX_TAG_LENGTH = 24;

// Trims, lowercases and collapses whitespace so "Scam " and "scam" are the same tag, drops
// empty/duplicate/oversized entries, and caps the count -- a client can send anything, so this
// is the single place that decides what actually gets stored.
export function normalizeTags(input: readonly string[]): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of input) {
    const tag = raw.trim().toLowerCase().replace(/\s+/g, " ").slice(0, MAX_TAG_LENGTH);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= MAX_TAGS) break;
  }
  return tags;
}
