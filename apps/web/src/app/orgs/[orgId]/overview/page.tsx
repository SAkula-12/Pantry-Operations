"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusBadge } from "@/components/StatusBadge";
import { ToastBanner, createToast, type ToastMessage } from "@/components/Toast";
import {
  applyDemoLotSafetyChange,
  createInitialDemoState,
  isExpiringWithinDays,
  isoDaysFromNow,
  loadDemoState,
  resetDemoState,
  saveDemoState,
  type DemoLot,
} from "@/lib/demo-store";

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
  product_name?: string;
  unit?: string;
  eligibility_status: string;
  approved_cutoff_at: string | null;
  on_hand: number;
  reserved: number;
  allocatable: number;
  prioritized?: boolean;
}

interface EventRow {
  id: string;
  event_type: string;
  starts_at: string;
  status: string;
  demand_source: string;
}

function summarizeDemoUnits(lots: DemoLot[]): UnitSummaryRow[] {
  const map = new Map<string, UnitSummaryRow>();
  for (const l of lots) {
    if (l.eligibility_status === "discarded") continue;
    const dim = ["lb", "kg", "gram", "oz"].includes(l.unit) ? "weight" : "discrete";
    const key = `${dim}:${l.unit}`;
    const cur = map.get(key) ?? {
      canonical_unit: l.unit,
      dimension: dim,
      on_hand_total: 0,
      reserved_total: 0,
      eligible_available_total: 0,
      held_total: 0,
    };
    cur.on_hand_total += l.on_hand;
    cur.reserved_total += l.reserved;
    if (l.eligibility_status === "eligible") {
      cur.eligible_available_total += l.allocatable;
    } else if (l.eligibility_status === "hold" || l.eligibility_status === "pending_review") {
      cur.held_total += Math.max(0, l.on_hand - l.reserved);
    }
    map.set(key, cur);
  }
  return Array.from(map.values());
}

export default function OverviewPage() {
  const params = useParams<{ orgId: string }>();
  const searchParams = useSearchParams();
  const orgId = params.orgId;
  const isDemo = searchParams.get("demo") === "1";
  const suffix = isDemo ? "?demo=1" : "";

  const initialDemo = isDemo ? createInitialDemoState() : null;
  const [units, setUnits] = useState<UnitSummaryRow[]>(
    initialDemo ? summarizeDemoUnits(initialDemo.lots) : []
  );
  const [lots, setLots] = useState<LotRow[]>(initialDemo ? initialDemo.lots : []);
  const [events, setEvents] = useState<EventRow[]>(initialDemo ? initialDemo.events : []);
  const [loading, setLoading] = useState(!isDemo);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (isDemo) {
      queueMicrotask(() => {
        if (cancelled) return;
        const demo = loadDemoState();
        setUnits(summarizeDemoUnits(demo.lots));
        setLots(demo.lots);
        setEvents(demo.events);
        setLoading(false);
      });
      return () => {
        cancelled = true;
      };
    }

    async function load() {
      try {
        const [repResp, lotResp, evtResp] = await Promise.all([
          fetch(`/api/v1/orgs/${orgId}/reports`),
          fetch(`/api/v1/orgs/${orgId}/lots`),
          fetch(`/api/v1/orgs/${orgId}/events`),
        ]);
        if (!repResp.ok || !lotResp.ok || !evtResp.ok) {
          throw new Error("Sign in or verify workspace membership to load live data.");
        }
        const repData = await repResp.json();
        const lotData = await lotResp.json();
        const evtData = await evtResp.json();
        if (!cancelled) {
          setUnits(repData.inventoryByUnit ?? []);
          setLots(lotData.lots ?? []);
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

  function handleDemoReset() {
    const fresh = resetDemoState();
    setUnits(summarizeDemoUnits(fresh.lots));
    setLots(fresh.lots);
    setEvents(fresh.events);
    setToast(createToast("info", "Demo sandbox reset to initial state."));
  }

  async function handleReleaseHold(lot: LotRow) {
    if (isDemo) {
      const next = applyDemoLotSafetyChange(
        loadDemoState(),
        lot.lot_id,
        "eligible",
        "Reviewed and approved from Overview triage"
      );
      saveDemoState(next);
      setLots(next.lots);
      setEvents(next.events);
      setUnits(summarizeDemoUnits(next.lots));
      setToast(
        createToast(
          "success",
          `${lot.lot_code} released from Safety HOLD with 14-day approved cutoff.`
        )
      );
      return;
    }

    try {
      const resp = await fetch(`/api/v1/orgs/${orgId}/lots/${lot.lot_id}/eligibility`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eligibilityStatus: "eligible",
          reason: "Cleared from Overview triage panel",
          approvedCutoffAt: isoDaysFromNow(7),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setToast(createToast("error", data.message ?? "Admin role required to release hold."));
        return;
      }
      const [repResp, lotResp] = await Promise.all([
        fetch(`/api/v1/orgs/${orgId}/reports`),
        fetch(`/api/v1/orgs/${orgId}/lots`),
      ]);
      if (repResp.ok) {
        const repData = await repResp.json();
        setUnits(repData.inventoryByUnit ?? []);
      }
      if (lotResp.ok) {
        const lotData = await lotResp.json();
        setLots(lotData.lots ?? []);
      }
      setToast(createToast("success", `${lot.lot_code} released from Safety HOLD.`));
    } catch {
      setToast(createToast("error", "Network error while releasing safety hold."));
    }
  }

  function handlePrioritizeExpiring(lotId: string) {
    if (isDemo) {
      const demo = loadDemoState();
      const target = demo.lots.find((l) => l.lot_id === lotId);
      const nextPrioritized = !target?.prioritized;
      const updatedLots = demo.lots.map((l) =>
        l.lot_id === lotId ? { ...l, prioritized: nextPrioritized } : l
      );
      saveDemoState({ ...demo, lots: updatedLots });
      setLots(updatedLots);
      setToast(
        createToast(
          "info",
          nextPrioritized
            ? `${target?.lot_code ?? "Lot"} prioritized for earliest FEFO pick.`
            : `Removed FEFO priority flag on ${target?.lot_code ?? "lot"}.`
        )
      );
      return;
    }
    setToast(createToast("info", "FEFO automatically prioritizes earliest cutoff lots during planning."));
  }

  const heldLots = lots.filter(
    (l) => l.eligibility_status === "hold" || l.eligibility_status === "pending_review"
  );
  const expiringLots = lots.filter(
    (l) => l.eligibility_status === "eligible" && isExpiringWithinDays(l.approved_cutoff_at, 7)
  );

  const hasStock = lots.some((l) => l.eligibility_status === "eligible" && l.on_hand > 0);
  const hasEvent = events.some((e) => e.status !== "canceled");
  const hasApproved = events.some((e) => e.status === "approved" || e.status === "completed");
  const hasCompleted = events.some((e) => e.status === "completed");

  const workflowSteps = [
    { num: 1, title: "Receive & Triage Stock", href: `/orgs/${orgId}/inventory${suffix}`, done: hasStock },
    { num: 2, title: "Plan Event", href: `/orgs/${orgId}/events${suffix}`, done: hasEvent },
    { num: 3, title: "Approve & Print Pick List", href: `/orgs/${orgId}/events${suffix}`, done: hasApproved },
    { num: 4, title: "Reconcile Leftovers", href: `/orgs/${orgId}/events${suffix}`, done: hasCompleted },
  ];

  return (
    <AppShell orgId={orgId} isSyntheticDemo={isDemo} onDemoReset={handleDemoReset}>
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold text-slate-900">Operations Overview</h1>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/orgs/${orgId}/inventory${suffix}`}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
            >
              Quick Receive & Inventory
            </Link>
            <Link
              href={`/orgs/${orgId}/events${suffix}`}
              className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
            >
              Open Event Planner
            </Link>
          </div>
        </div>

        {/* 4-Step Distribution Workflow Progress Bar */}
        <section aria-labelledby="workflow-heading" className="rounded-lg border border-slate-200 bg-white p-4">
          <h2 id="workflow-heading" className="text-sm font-semibold uppercase tracking-wide text-slate-600">
            Distribution Workflow
          </h2>
          <ol className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {workflowSteps.map((step) => (
              <li key={step.num}>
                <Link
                  href={step.href}
                  className={`flex items-center justify-between rounded-md border p-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 ${
                    step.done
                      ? "border-emerald-300 bg-emerald-50 text-emerald-950 hover:bg-emerald-100"
                      : "border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100"
                  }`}
                >
                  <span>
                    <span className="mr-1.5 font-bold">{step.num}.</span>
                    {step.title}
                  </span>
                  <span className="shrink-0 text-xs font-semibold">{step.done ? "Done" : "Next →"}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>

        {loading && <p className="text-sm text-slate-600">Loading pantry overview...</p>}
        {error && (
          <div role="alert" className="rounded border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900">
            {error}
          </div>
        )}

        {!loading && !error && (
          <>
            {/* Needs Attention Triage Panel */}
            <section aria-labelledby="triage-heading" className="rounded-lg border border-amber-300 bg-amber-50/50 p-4">
              <h2 id="triage-heading" className="text-base font-semibold text-slate-900">
                Needs Attention ({heldLots.length} on Safety HOLD • {expiringLots.length} Expiring Within 7 Days)
              </h2>
              {heldLots.length === 0 && expiringLots.length === 0 ? (
                <p className="mt-2 text-sm text-slate-600">
                  All clear! No items are on Safety HOLD or expiring within 7 days.
                </p>
              ) : (
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  {heldLots.map((lot) => (
                    <div
                      key={lot.lot_id}
                      className="flex items-center justify-between gap-3 rounded border border-amber-200 bg-white p-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-slate-900">
                          {lot.product_name ?? lot.lot_code}
                        </div>
                        <div className="text-xs text-slate-600">
                          {lot.lot_code} • {lot.on_hand} {lot.unit ?? ""} on hand • Safety HOLD
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleReleaseHold(lot)}
                        className="min-h-[36px] shrink-0 rounded bg-amber-700 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
                      >
                        Approve & Release
                      </button>
                    </div>
                  ))}
                  {expiringLots.map((lot) => (
                    <div
                      key={`exp-${lot.lot_id}`}
                      className="flex items-center justify-between gap-3 rounded border border-orange-200 bg-white p-3 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                          <span>{lot.product_name ?? lot.lot_code}</span>
                          <StatusBadge status="expiring_soon" />
                        </div>
                        <div className="text-xs text-slate-600">
                          {lot.lot_code} • {lot.allocatable} {lot.unit ?? ""} available • Cutoff{" "}
                          {lot.approved_cutoff_at?.slice(0, 10)}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-pressed={Boolean(lot.prioritized)}
                        onClick={() => handlePrioritizeExpiring(lot.lot_id)}
                        className="min-h-[36px] shrink-0 rounded border border-orange-400 bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-950 hover:bg-orange-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700"
                      >
                        {lot.prioritized ? "Prioritized ✓" : "Prioritize FEFO"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Stock by Canonical Unit */}
            <section aria-labelledby="stock-unit-heading" className="rounded border border-slate-200 bg-white p-4">
              <h2 id="stock-unit-heading" className="text-base font-semibold text-slate-900">
                Stock by Canonical Unit (Incompatible Units Never Combined)
              </h2>
              {units.length === 0 ? (
                <p className="mt-2 text-sm text-slate-600">
                  No inventory recorded yet. Use Quick Receive or Upload CSV in Inventory.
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
                        <th scope="col" className="py-2">Hold / Review</th>
                      </tr>
                    </thead>
                    <tbody>
                      {units.map((u) => (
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
          </>
        )}
      </div>
    </AppShell>
  );
}
