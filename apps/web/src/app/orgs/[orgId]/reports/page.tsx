"use client";

import { useParams, useSearchParams } from "next/navigation";
import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusBadge } from "@/components/StatusBadge";
import { loadDemoState, resetDemoState } from "@/lib/demo-store";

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

export default function ReportsPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const searchParams = useSearchParams();
  const isDemo = searchParams.get("demo") === "1";

  const [rows, setRows] = useState<FulfillmentRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isDemo) {
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) return;
        const state = loadDemoState();
        setRows(
          state.events.map((e) => {
            const req = e.packing_guide.reduce((s, g) => s + g.households_requested, 0);
            const planned = e.packing_guide.reduce((s, g) => s + g.packages_planned, 0);
            const actual = e.actual_packages_distributed ?? null;
            return {
              event_id: e.id,
              event_type: e.event_type,
              event_status: e.status,
              demand_source: e.demand_source,
              data_label: e.status === "completed" ? "actual" : "planned",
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
      .then((d) => setRows(d.eventFulfillment ?? []))
      .catch((err) => setError(err instanceof Error ? err.message : "Error"));
  }, [orgId, isDemo]);

  return (
    <AppShell
      orgId={orgId}
      isSyntheticDemo={isDemo}
      onDemoReset={() => {
        resetDemoState();
        window.location.reload();
      }}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold text-slate-900">Reports & Safe CSV Exports</h1>
          <div className="flex gap-2">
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
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
            {error}
          </div>
        )}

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
