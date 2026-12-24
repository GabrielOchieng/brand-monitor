import { describe, expect, it } from "vitest";
import { parseTavilyResults } from "./tavily";

describe("parseTavilyResults", () => {
  it("maps published_date through, when present", () => {
    const results = parseTavilyResults({
      results: [
        { url: "https://example.com/a", title: "A", content: "a", published_date: "2026-09-10T12:00:00Z" },
        { url: "https://example.com/b", title: "B", content: "b" },
      ],
    });
    expect(results).toEqual([
      { url: "https://example.com/a", title: "A", content: "a", publishedDate: "2026-09-10T12:00:00Z" },
      { url: "https://example.com/b", title: "B", content: "b", publishedDate: null },
    ]);
  });

  it("drops results with no url and tolerates a missing results array", () => {
    expect(parseTavilyResults({ results: [{ title: "no url" } as any] })).toEqual([]);
    expect(parseTavilyResults({})).toEqual([]);
  });
});
