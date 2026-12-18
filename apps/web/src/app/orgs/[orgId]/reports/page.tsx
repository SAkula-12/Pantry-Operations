"use client";

import { useParams, useSearchParams } from "next/navigation";
import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusBadge } from "@/components/StatusBadge";
import { ToastBanner, createToast, type ToastMessage } from "@/components/Toast";
import { buildSafeCsv } from "@/lib/csv";
import { createInitialDemoState, loadDemoState, resetDemoState, type DemoLot } from "@/lib/demo-store";

interface FulfillmentRow {
  event_id: string;
  event_type: string;
  event_status: string;
  demand_source: string;
  data_label: string;
  households_requested: number;
  complete_packages_planned: number;
  completed_packages_actual: number | null;
  package_fulfillment_pct: number | null;
}

interface UnitSummaryRow {
  canonical_unit: string;
  dimension: string;
  on_hand_total: number;
  reserved_total: number;
  eligible_available_total: number;
  held_total: number;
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
    if (l.eligibility_status === "eligible") cur.eligible_available_total += l.allocatable;
    else if (l.eligibility_status === "hold" || l.eligibility_status === "pending_review") {
      cur.held_total += Math.max(0, l.on_hand - l.reserved);
    }
    map.set(key, cur);
  }
  return Array.from(map.values());
}

function triggerClientCsvDownload(filename: string, csvContent: string) {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function ReportsPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const searchParams = useSearchParams();
  const isDemo = searchParams.get("demo") === "1";

  const initialDemo = isDemo ? createInitialDemoState() : null;
  const [unitRows, setUnitRows] = useState<UnitSummaryRow[]>(
    initialDemo ? summarizeDemoUnits(initialDemo.lots) : []
  );
  const [rows, setRows] = useState<FulfillmentRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (isDemo) {
      queueMicrotask(() => {
        if (cancelled) return;
        const state = loadDemoState();
        setUnitRows(summarizeDemoUnits(state.lots));
        setRows(
          state.events.map((e) => {
            const req = e.packing_guide.reduce((s, g) => s + g.households_requested, 0);
            const planned =
              e.status === "canceled"
                ? 0
                : e.packing_guide.reduce((s, g) => s + g.packages_planned, 0);
            const actual = e.actual_packages_distributed ?? null;
            const label =
              e.status === "completed"
                ? "actual"
                : e.status === "approved"
                  ? "planned"
                  : e.status;
            return {
              event_id: e.id,
              event_type: e.event_type,
              event_status: e.status,
              demand_source: e.demand_source,
              data_label: label,
              households_requested: req,
              complete_packages_planned: planned,
              completed_packages_actual: actual,
              package_fulfillment_pct:
                actual !== null && req > 0 ? Math.round((actual / req) * 100) : null,
            };
          })
        );
      });
      return () => {
        cancelled = true;
      };
    }

    fetch(`/api/v1/orgs/${orgId}/reports`)
      .then((r) => {
        if (!r.ok) throw new Error("Unable to load reports.");
        return r.json();
      })
      .then((d) => {
        if (!cancelled) {
          setUnitRows(d.inventoryByUnit ?? []);
          setRows(d.eventFulfillment ?? []);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Error");
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, isDemo]);

  function handleDemoCsvExport(kind: "inventory" | "fulfillment") {
    if (kind === "inventory") {
      const csv = buildSafeCsv(
        [
          "data_label",
          "canonical_unit",
          "dimension",
          "on_hand_total",
          "reserved_total",
          "eligible_available_total",
          "held_total",
        ],
        unitRows.map((u) => ({ data_label: "synthetic_demo", ...u }))
      );
      triggerClientCsvDownload("pantryopt-demo-inventory-by-unit.csv", csv);
      setToast(createToast("success", "Downloaded formula-safe synthetic demo inventory CSV."));
      return;
    }

    const csv = buildSafeCsv(
      [
        "event_id",
        "event_type",
        "event_status",
        "demand_source",
        "data_label",
        "households_requested",
        "complete_packages_planned",
        "completed_packages_actual",
        "package_fulfillment_pct",
      ],
      rows.map((r) => ({ ...r, data_label: `synthetic_demo:${r.data_label}` }))
    );
    triggerClientCsvDownload("pantryopt-demo-event-fulfillment.csv", csv);
    setToast(createToast("success", "Downloaded formula-safe synthetic demo fulfillment CSV."));
  }

  return (
    <AppShell
      orgId={orgId}
      isSyntheticDemo={isDemo}
      onDemoReset={() => {
        resetDemoState();
        window.location.reload();
      }}
    >
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold text-slate-900">Reports & Safe CSV Exports</h1>
          <div className="flex flex-wrap gap-2">
            {isDemo ? (
              <>
                <button
                  type="button"
                  onClick={() => handleDemoCsvExport("inventory")}
                  className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                >
                  Export Inventory CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleDemoCsvExport("fulfillment")}
                  className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                >
                  Export Fulfillment CSV
                </button>
              </>
            ) : (
              <>
                <a
                  href={`/api/v1/orgs/${orgId}/exports/inventory`}
                  className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                >
                  Export Inventory CSV
                </a>
                <a
                  href={`/api/v1/orgs/${orgId}/exports/fulfillment`}
                  className="rounded bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                >
                  Export Fulfillment CSV
                </a>
              </>
            )}
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
            {error}
          </div>
        )}

        <section aria-labelledby="unit-summary-heading" className="rounded border border-slate-200 bg-white p-4">
          <h2 id="unit-summary-heading" className="text-base font-semibold text-slate-900">
            Inventory Summary by Canonical Unit
          </h2>
          {unitRows.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">No unit balances recorded.</p>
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
                  {unitRows.map((u) => (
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

        <section aria-labelledby="fulfillment-table-heading" className="rounded border border-slate-200 bg-white p-4">
          <h2 id="fulfillment-table-heading" className="text-base font-semibold text-slate-900">
            Event Fulfillment (Actuals vs Planned)
          </h2>
          {rows.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">No event fulfillment metrics recorded yet.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-600">
                    <th scope="col" className="py-2 pr-4">Event</th>
                    <th scope="col" className="py-2 pr-4">Data Label</th>
                    <th scope="col" className="py-2 pr-4">Status</th>
                    <th scope="col" className="py-2 pr-4">Requested</th>
                    <th scope="col" className="py-2 pr-4">Planned</th>
                    <th scope="col" className="py-2 pr-4">Actual</th>
                    <th scope="col" className="py-2">Fulfillment %</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.event_id} className="border-b border-slate-100">
                      <td className="py-2 pr-4 font-medium">{r.event_type}</td>
                      <td className="py-2 pr-4 text-xs font-semibold uppercase text-slate-700">{r.data_label}</td>
                      <td className="py-2 pr-4"><StatusBadge status={r.event_status} /></td>
                      <td className="py-2 pr-4">{r.households_requested}</td>
                      <td className="py-2 pr-4">{r.complete_packages_planned}</td>
                      <td className="py-2 pr-4">{r.completed_packages_actual ?? "—"}</td>
                      <td className="py-2">
                        {r.package_fulfillment_pct !== null ? `${r.package_fulfillment_pct}%` : "N/A"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
