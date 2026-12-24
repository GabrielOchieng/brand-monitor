"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/api";
import { useBrands } from "../../lib/brand";
import { LoadingRegion, Skeleton } from "../Skeleton";
import { Section } from "./Section";

interface Preference {
  brandIds: string[];
  mutedKinds: string[];
  // Present only on GET: false when this member has no NotificationPreference row of their
  // own yet, meaning brandIds/mutedKinds above are the org's default, not a personal choice.
  customized?: boolean;
  // Always muted for everyone org-wide (Settings -> Organization defaults); shown
  // checked+disabled here, never actually sent back on save.
  lockedKinds?: string[];
}

// Keep in sync with apps/api/src/lib/notificationKinds.ts.
export const KIND_LABELS: Record<string, string> = {
  severity_threshold: "Severity threshold reached",
  new_finding: "New finding",
  score_increase: "Score increase",
  website_activated: "Site went live",
  site_reactivated: "Live again after takedown",
  registration_changed: "Registration changed",
  public_report: "Public scam report",
  takedown_activity: "Takedown activity",
  mention_spike: "Mention volume/sentiment spike",
  fact_check: "Fact-check published",
  manual_search: "Manual search finished",
};
export const KIND_ORDER = Object.keys(KIND_LABELS);

// Personal filter on top of the org's own alert rules (Settings -> Alerts): which brands to be
// notified about, and which alert kinds to mute, for this one member's in-app list and emails.
// `endpoint` lets an admin point this at another member's preference instead of their own
// (components/TeamMembers.tsx -> /team/[userId]/notifications).
export function NotificationPreferences({ editable, endpoint = "/api/notification-preferences" }: { editable: boolean; endpoint?: string }) {
  const { brands } = useBrands();
  const [pref, setPref] = useState<Preference | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<Preference>(endpoint)
      .then(setPref)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [endpoint]);

  async function save(next: Preference) {
    const previous = pref;
    setPref({ ...next, customized: true });
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const saved = await apiFetch<Preference>(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandIds: next.brandIds, mutedKinds: next.mutedKinds }),
      });
      setPref(saved);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPref(previous);
    } finally {
      setSaving(false);
    }
  }

  function toggleBrand(id: string) {
    if (!pref) return;
    const brandIds = pref.brandIds.includes(id) ? pref.brandIds.filter((b) => b !== id) : [...pref.brandIds, id];
    save({ ...pref, brandIds });
  }

  function toggleKind(kind: string) {
    if (!pref) return;
    const mutedKinds = pref.mutedKinds.includes(kind) ? pref.mutedKinds.filter((k) => k !== kind) : [...pref.mutedKinds, kind];
    save({ ...pref, mutedKinds });
  }

  return (
    <div className="space-y-8">
      {pref && pref.customized === false && (
        <p className="text-[12.5px] text-muted-foreground">Using the organization's default -- changing anything below makes this your own personal choice from now on.</p>
      )}
      <Section
        title="Brands"
        description="Which brands' in-app notifications and alert emails you get. Pick none to get every brand the org monitors -- the default for everyone until they customize this."
      >
        {pref === null || !brands ? (
          <LoadingRegion label="Loading brands">
            <div className="flex flex-wrap gap-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-8 w-28 rounded-md" />
              ))}
            </div>
          </LoadingRegion>
        ) : brands.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">No brands yet.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {brands.map((b) => {
              const on = pref.brandIds.includes(b.id);
              return (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={on}
                  disabled={!editable || saving}
                  onClick={() => toggleBrand(b.id)}
                  className={`inline-flex h-8 items-center rounded-md border px-3 text-[12.5px] ${on ? "border-primary/50 bg-primary-soft text-foreground" : "border-dashed border-border-strong text-muted-foreground hover:border-solid hover:text-foreground"}`}
                >
                  {b.name}
                </button>
              );
            })}
          </div>
        )}
      </Section>

      <Section title="Muted alert kinds" description="Alert kinds you personally don't want to see or be emailed about, even when the org's own alert rules (Settings → Alerts) send them.">
        {pref === null ? (
          <LoadingRegion label="Loading alert kinds">
            <div className="space-y-2">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-5 w-56" />
              ))}
            </div>
          </LoadingRegion>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {KIND_ORDER.map((kind) => {
              const muted = pref.mutedKinds.includes(kind);
              const locked = (pref.lockedKinds ?? []).includes(kind);
              return (
                <li key={kind}>
                  <label className="flex items-center gap-2 text-[13px] text-foreground">
                    <input type="checkbox" className="size-3.5 accent-[var(--primary)]" checked={muted} disabled={!editable || saving || locked} onChange={() => toggleKind(kind)} />
                    <span className={muted ? "text-muted-foreground line-through" : ""}>{KIND_LABELS[kind]}</span>
                    {locked && <span className="text-[11px] text-muted-foreground">(muted org-wide)</span>}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {saved && <p className="text-xs text-ok">Saved</p>}
      {error && <p className="text-xs text-sev-critical">{error}</p>}
    </div>
  );
}
