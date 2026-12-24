-- Adds the mention's real publish date (when Tavily can detect one), distinct from
-- first_seen_at (when we discovered it). Nullable, additive -- no backfill of existing rows.
ALTER TABLE "brand_mentions" ADD COLUMN "published_at" TIMESTAMP(3);
