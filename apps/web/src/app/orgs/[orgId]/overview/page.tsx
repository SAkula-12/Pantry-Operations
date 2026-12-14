"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusBadge } from "@/components/StatusBadge";

interface UnitSummaryRow {
  canonical_unit: string;
  dimension: string;
  on_hand_total: number;
  reserved_total: number;
  eligible_available_total: number;
  held_total: number;
}

interface LotRow {
  lot_id: string;
  lot_code: string;
  eligibility_status: string;
  on_hand: number;
  reserved: number;
  allocatable: number;
}

interface EventRow {
  id: string;
  event_type: string;
  starts_at: string;
  status: string;
  demand_source: string;
}

const SYNTHETIC_DEMO_OVERVIEW = {
  units: [
    { canonical_unit: "pack", dimension: "discrete", on_hand_total: 66, reserved_total: 0, eligible_available_total: 36, held_total: 10 },
  ],
  heldLots: [
    { lot_id: "40000000-0000-4000-8000-000000000021", lot_code: "PROT-HOLD-10", eligibility_status: "hold", on_hand: 10, reserved: 0, allocatable: 0 },
  ],
  events: [
    { id: "30000000-0000-4000-8000-000000000001", event_type: "weekly_distribution (Fixture A)", starts_at: "2026-12-20T14:00:00Z", status: "draft", demand_source: "confirmed" },
  ],
};

export default function OverviewPage() {
  const params = useParams<{ orgId: string }>();
  const searchParams = useSearchParams();
  const orgId = params.orgId;
  const isDemo = searchParams.get("demo") === "1";

  const [units, setUnits] = useState<UnitSummaryRow[]>([]);
  const [heldLots, setHeldLots] = useState<LotRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [loading, setLoading] = useState(!isDemo);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isDemo) {
      return;
    }

    let cancelled = false;
    async function load() {
      try {
        const [repResp, lotResp, evtResp] = await Promise.all([
          fetch(`/api/v1/orgs/${orgId}/reports`),
          fetch(`/api/v1/orgs/${orgId}/lots`),
          fetch(`/api/v1/orgs/${orgId}/events`),
        ]);
        if (!repResp.ok || !lotResp.ok || !evtResp.ok) {
          throw new Error("Sign in or verify organization membership to load live data.");
        }
        const repData = await repResp.json();
        const lotData = await lotResp.json();
        const evtData = await evtResp.json();
        if (!cancelled) {
          setUnits(repData.inventoryByUnit ?? []);
          setHeldLots(
            (lotData.lots ?? []).filter((l: LotRow) => l.eligibility_status !== "eligible")
          );
          setEvents(evtData.events ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load overview");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [orgId, isDemo]);

  const activeUnits = isDemo ? SYNTHETIC_DEMO_OVERVIEW.units : units;
  const activeHeldLots = isDemo ? SYNTHETIC_DEMO_OVERVIEW.heldLots : heldLots;
  const activeEvents = isDemo ? SYNTHETIC_DEMO_OVERVIEW.events : events;

  return (
    <AppShell orgId={orgId} isSyntheticDemo={isDemo}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold text-slate-900">Operations Overview</h1>
          <div className="flex gap-2">
            <Link
              href={`/orgs/${orgId}/inventory`}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
            >
              Manage Inventory
            </Link>
            <Link
              href={`/orgs/${orgId}/events`}
              className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
            >
              Open Event Planner
            </Link>
          </div>
        </div>

        {loading && <p className="text-sm text-slate-600">Loading organization overview...</p>}
        {error && (
          <div role="alert" className="rounded border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900">
            {error}
          </div>
        )}

        {!loading && !error && (
          <>
            <section aria-labelledby="stock-unit-heading" className="rounded border border-slate-200 bg-white p-4">
              <h2 id="stock-unit-heading" className="text-base font-semibold text-slate-900">
                Stock by Canonical Unit (Incompatible Units Never Combined)
              </h2>
              {activeUnits.length === 0 ? (
                <p className="mt-2 text-sm text-slate-600">
                  No inventory recorded yet. Receive stock or import a CSV in Inventory.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase text-slate-600">
                        <th scope="col" className="py-2 pr-4">Unit</th>
                        <th scope="col" className="py-2 pr-4">Dimension</th>
                        <th scope="col" className="py-2 pr-4">On-Hand</th>
                        <th scope="col" className="py-2 pr-4">Reserved</th>
                        <th scope="col" className="py-2 pr-4">Eligible Available</th>
                        <th scope="col" className="py-2">On Hold</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeUnits.map((u) => (
                        <tr key={`${u.dimension}-${u.canonical_unit}`} className="border-b border-slate-100">
                          <td className="py-2 pr-4 font-medium">{u.canonical_unit}</td>
                          <td className="py-2 pr-4 text-slate-600">{u.dimension}</td>
                          <td className="py-2 pr-4">{u.on_hand_total}</td>
                          <td className="py-2 pr-4">{u.reserved_total}</td>
                          <td className="py-2 pr-4 font-semibold text-emerald-800">{u.eligible_available_total}</td>
                          <td className="py-2 text-amber-800">{u.held_total}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="grid gap-6 md:grid-cols-2">
              <section aria-labelledby="review-queue-heading" className="rounded border border-slate-200 bg-white p-4">
                <h2 id="review-queue-heading" className="text-base font-semibold text-slate-900">
                  Safety & Eligibility Review Queue
                </h2>
                {activeHeldLots.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-600">No lots currently on hold or pending review.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-slate-100 text-sm">
                    {activeHeldLots.map((lot) => (
                      <li key={lot.lot_id} className="flex items-center justify-between py-2">
                        <span className="font-medium">{lot.lot_code} ({lot.on_hand} on hand)</span>
                        <StatusBadge status={lot.eligibility_status} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-labelledby="events-heading" className="rounded border border-slate-200 bg-white p-4">
                <h2 id="events-heading" className="text-base font-semibold text-slate-900">
                  Distribution Events
                </h2>
                {activeEvents.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-600">No distribution events scheduled yet.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-slate-100 text-sm">
                    {activeEvents.map((evt) => (
                      <li key={evt.id} className="flex items-center justify-between py-2">
                        <div>
                          <div className="font-medium">{evt.event_type}</div>
                          <div className="text-xs text-slate-500">
                            {evt.starts_at} • Source: {evt.demand_source}
                          </div>
                        </div>
                        <StatusBadge status={evt.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
