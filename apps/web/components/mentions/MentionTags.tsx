"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { apiFetch } from "../../lib/api";
import { cn } from "../../lib/cn";

// Free-text organizing labels on a mention (MENTIONS_IMPROVEMENT_PLAN.md item 4) -- no
// assignment or status, just tags an analyst can add and remove. Every change replaces the
// full tag set (PUT /api/mentions/:id/tags), which the API normalizes (lib/mentionTags.ts).
export function MentionTags({ mentionId, tags, readOnly = false, onChange }: { mentionId: string; tags: string[]; readOnly?: boolean; onChange: (tags: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  async function save(next: string[]) {
    setSaving(true);
    try {
      const updated = await apiFetch<{ tags: string[] }>(`/api/mentions/${mentionId}/tags`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tags: next }),
      });
      onChange(updated.tags);
    } catch {
      // Lightweight by design -- a failed tag edit isn't worth a page-level error banner.
    } finally {
      setSaving(false);
    }
  }

  function addDraft() {
    const tag = draft.trim();
    setDraft("");
    if (!tag || tags.some((t) => t.toLowerCase() === tag.toLowerCase())) return;
    save([...tags, tag]);
  }

  if (readOnly && tags.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((tag) => (
        <span key={tag} className="inline-flex h-6 items-center gap-1 rounded-md border border-dashed border-border-strong px-2 text-[11.5px] text-muted-foreground">
          {tag}
          {!readOnly && (
            <button
              type="button"
              onClick={() => save(tags.filter((t) => t !== tag))}
              aria-label={`Remove tag ${tag}`}
              className="text-subtle hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
      {!readOnly && (
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addDraft();
            }
          }}
          onBlur={addDraft}
          placeholder="+ tag"
          disabled={saving}
          aria-label="Add tag"
          className={cn(
            "h-6 w-14 min-w-0 rounded-md border border-dashed border-border-strong bg-transparent px-1.5 text-[11.5px] text-foreground placeholder:text-subtle",
            "focus:w-24 focus:border-solid focus:outline-none focus:ring-1 focus:ring-primary/40"
          )}
        />
      )}
    </div>
  );
}
