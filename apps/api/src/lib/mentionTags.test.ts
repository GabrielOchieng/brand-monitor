import { describe, expect, it } from "vitest";
import { MAX_TAGS, MAX_TAG_LENGTH, normalizeTags } from "./mentionTags";

describe("normalizeTags", () => {
  it("trims and lowercases", () => {
    expect(normalizeTags(["  Scam ", "Whatsapp"])).toEqual(["scam", "whatsapp"]);
  });

  it("collapses internal whitespace", () => {
    expect(normalizeTags(["too   many   spaces"])).toEqual(["too many spaces"]);
  });

  it("treats differently-cased duplicates as one tag", () => {
    expect(normalizeTags(["Scam", "scam", "SCAM"])).toEqual(["scam"]);
  });

  it("drops empty and whitespace-only entries", () => {
    expect(normalizeTags(["", "   ", "real"])).toEqual(["real"]);
  });

  it("truncates an overlong tag instead of rejecting it", () => {
    const long = "x".repeat(MAX_TAG_LENGTH + 10);
    expect(normalizeTags([long])).toEqual([long.slice(0, MAX_TAG_LENGTH)]);
  });

  it("caps the number of tags", () => {
    const many = Array.from({ length: MAX_TAGS + 5 }, (_, i) => `tag${i}`);
    expect(normalizeTags(many)).toHaveLength(MAX_TAGS);
  });

  it("returns an empty array for no tags", () => {
    expect(normalizeTags([])).toEqual([]);
  });
});
