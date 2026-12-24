"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../lib/api";
import { useBrands } from "../../lib/brand";
import { LoadingRegion, Skeleton } from "../Skeleton";
import { Section } from "./Section";
import { KIND_LABELS, KIND_ORDER } from "./NotificationPreferences";

interface Policy {
  defaultBrandIds: string[];
  defaultMutedKinds: string[];
  lockedKinds: string[];
}

// Owner/admin-only: the org-wide notification policy -- a default for members who haven't
// customized their own filter (Settings -> My notifications), plus kinds muted for everyone
// with no override possible. Shown above "My notifications" when the signed-in member can
// manage org settings.
export function NotificationPolicySettings({ editable }: { editable: boolean }) {
  const { brands } = useBrands();
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<Policy>("/api/notification-policy")
      .then(setPolicy)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  async function save(next: Policy) {
    const previous = policy;
    setPolicy(next);
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const result = await apiFetch<Policy>("/api/notification-policy", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      setPolicy(result);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPolicy(previous);
    } finally {
      setSaving(false);
    }
  }

  function toggleDefaultBrand(id: string) {
    if (!policy) return;
    const defaultBrandIds = policy.defaultBrandIds.includes(id) ? policy.defaultBrandIds.filter((b) => b !== id) : [...policy.defaultBrandIds, id];
    save({ ...policy, defaultBrandIds });
  }

  function toggleDefaultMuted(kind: string) {
    if (!policy) return;
    const defaultMutedKinds = policy.defaultMutedKinds.includes(kind) ? policy.defaultMutedKinds.filter((k) => k !== kind) : [...policy.defaultMutedKinds, kind];
    save({ ...policy, defaultMutedKinds });
  }

  function toggleLocked(kind: string) {
    if (!policy) return;
    const lockedKinds = policy.lockedKinds.includes(kind) ? policy.lockedKinds.filter((k) => k !== kind) : [...policy.lockedKinds, kind];
    save({ ...policy, lockedKinds });
  }

  return (
    <div className="space-y-8">
      <Section
        title="Organization defaults"
        description="Applies only to a member who hasn't customized their own notification filter yet. Once they do (or you edit it for them from Team), their own choice takes over completely."
      >
        {policy === null || !brands ? (
          <LoadingRegion label="Loading organization defaults">
            <div className="space-y-3">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          </LoadingRegion>
        ) : (
          <div className="space-y-5">
            <div>
              <p className="mb-2 text-[12.5px] font-medium text-muted-foreground">Default brands</p>
              <div className="flex flex-wrap gap-2">
                {brands.length === 0 ? (
                  <p className="text-[13px] text-muted-foreground">No brands yet.</p>
                ) : (
                  brands.map((b) => {
                    const on = policy.defaultBrandIds.includes(b.id);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        aria-pressed={on}
                        disabled={!editable || saving}
                        onClick={() => toggleDefaultBrand(b.id)}
                        className={`inline-flex h-8 items-center rounded-md border px-3 text-[12.5px] ${on ? "border-primary/50 bg-primary-soft text-foreground" : "border-dashed border-border-strong text-muted-foreground hover:border-solid hover:text-foreground"}`}
                      >
                        {b.name}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div>
              <p className="mb-2 text-[12.5px] font-medium text-muted-foreground">Default muted alert kinds</p>
              <ul className="grid gap-2 sm:grid-cols-2">
                {KIND_ORDER.map((kind) => {
                  const muted = policy.defaultMutedKinds.includes(kind);
                  return (
                    <li key={kind}>
                      <label className="flex items-center gap-2 text-[13px] text-foreground">
                        <input type="checkbox" className="size-3.5 accent-[var(--primary)]" checked={muted} disabled={!editable || saving} onChange={() => toggleDefaultMuted(kind)} />
                        <span className={muted ? "text-muted-foreground line-through" : ""}>{KIND_LABELS[kind]}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </Section>

      <Section
        title="Locked alert kinds"
        description="Always muted for every member, even one who has customized their own filter -- nobody can un-mute these."
      >
        {policy === null ? (
          <LoadingRegion label="Loading locked kinds">
            <Skeleton className="h-16 w-full" />
          </LoadingRegion>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {KIND_ORDER.map((kind) => {
              const locked = policy.lockedKinds.includes(kind);
              return (
                <li key={kind}>
                  <label className="flex items-center gap-2 text-[13px] text-foreground">
                    <input type="checkbox" className="size-3.5 accent-[var(--primary)]" checked={locked} disabled={!editable || saving} onChange={() => toggleLocked(kind)} />
                    <span className={locked ? "text-muted-foreground line-through" : ""}>{KIND_LABELS[kind]}</span>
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
