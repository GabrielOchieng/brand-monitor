"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { BrandCompareStats } from "@brand-monitor/shared";
import { useSession } from "../../lib/session";
import { apiFetch } from "../../lib/api";
import { cn } from "../../lib/cn";
import { PageHeader } from "../../components/ui/PageHeader";
import { Panel, PanelHeader, PanelBody } from "../../components/ui/Panel";
import { Banner } from "../../components/ui/Banner";
import { ListPageSkeleton } from "../../components/PageSkeletons";
import { SeverityCompareChart, ShareOfVoiceChart, TrendCompareChart } from "../../components/compare/CompareCharts";

export default function ComparePage() {
  const { orgId, isLoaded } = useSession();
  const [brands, setBrands] = useState<BrandCompareStats[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoaded || !orgId) return;
    apiFetch<{ brands: BrandCompareStats[] }>("/api/dashboard/compare")
      .then((d) => setBrands(d.brands))
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [isLoaded, orgId]);

  if (!isLoaded) return <ListPageSkeleton label="Loading compare" />;

  if (!orgId) {
    return (
      <Panel className="mx-auto max-w-lg p-8 text-center">
        <h1 className="text-lg font-semibold">No organization selected</h1>
        <p className="mt-2 text-[13px] text-muted-foreground">Pick one from the account menu in the top bar.</p>
      </Panel>
    );
  }

  if (error) return <Banner tone="error">{error}</Banner>;
  if (!brands) return <ListPageSkeleton label="Loading compare" />;

  if (brands.length === 0) {
    return (
      <Panel className="mx-auto max-w-lg p-8 text-center">
        <h1 className="text-lg font-semibold">No brands yet</h1>
        <p className="mt-2 text-[13px] text-muted-foreground">Add a brand under Configure → Brands to start comparing.</p>
      </Panel>
    );
  }

  return (
    <div>
      <PageHeader title="Compare" description="How every brand you monitor stacks up against the others." />

      {brands.length === 1 && (
        <Banner tone="info" className="mb-4">
          Only one brand is monitored so far. Add another under Configure → Brands to compare.
        </Banner>
      )}

      {brands.length > 6 && (
        <Banner tone="info" className="mb-4">
          Showing the first 6 brands in the charts below; every brand is listed in the table.
        </Banner>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Open threats by severity" />
          <PanelBody>
            <SeverityCompareChart data={brands} />
          </PanelBody>
        </Panel>
        <Panel>
          <PanelHeader title="New findings, last 14 days" />
          <PanelBody>
            <TrendCompareChart data={brands} />
          </PanelBody>
        </Panel>
      </div>

      {brands.some((b) => b.mentions30Days > 0) && (
        <Panel className="mt-4">
          <PanelHeader title="Share of voice" />
          <PanelBody>
            <p className="mb-2 text-xs text-muted-foreground">Each brand's slice of the org's mentions feed, last 30 days.</p>
            <ShareOfVoiceChart data={brands} />
          </PanelBody>
        </Panel>
      )}

      <Panel className="mt-4">
        <PanelHeader title="All brands" count={brands.length} />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-border text-xs text-subtle">
                <th className="px-3.5 py-2 font-medium">Brand</th>
                <th className="px-3.5 py-2 font-medium">Open</th>
                <th className="px-3.5 py-2 font-medium">Needs a decision</th>
                <th className="px-3.5 py-2 font-medium">New this week</th>
                <th className="px-3.5 py-2 font-medium">Avg. open score</th>
                <th className="px-3.5 py-2 font-medium">Taken down (30d)</th>
                <th className="px-3.5 py-2 font-medium">Open takedowns</th>
                <th className="px-3.5 py-2 font-medium">Mentions (30d)</th>
              </tr>
            </thead>
            <tbody>
              {brands.map((b) => (
                <tr key={b.brand.id} className="border-b border-border last:border-0">
                  <td className="px-3.5 py-2.5">
                    <Link href={`/threats?brandId=${b.brand.id}`} className="font-medium hover:text-primary">
                      {b.brand.name}
                    </Link>
                    <div className="font-mono text-xs text-subtle">{b.brand.primaryDomain}</div>
                    {b.brand.monitoringPausedAt && <div className="mt-0.5 text-xs text-sev-medium">Paused</div>}
                  </td>
                  <td className={cn("px-3.5 py-2.5 tabular", b.openTotal > 0 && "font-semibold")}>{b.openTotal}</td>
                  <td className="px-3.5 py-2.5 tabular">{b.needsDecision}</td>
                  <td className="px-3.5 py-2.5 tabular">{b.newThisWeek}</td>
                  <td className="px-3.5 py-2.5 tabular">{b.avgOpenScore}</td>
                  <td className="px-3.5 py-2.5 tabular">{b.takedownsLast30Days}</td>
                  <td className="px-3.5 py-2.5 tabular">{b.openTakedownCount}</td>
                  <td className="px-3.5 py-2.5 tabular">{b.mentions30Days}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
