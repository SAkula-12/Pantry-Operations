"use client";

import { useParams } from "next/navigation";
import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusBadge } from "@/components/StatusBadge";

interface EventRow {
  id: string;
  event_type: string;
  starts_at: string;
  ends_at: string;
  status: string;
  demand_source: string;
  revision: number;
  approved_run_id: string | null;
}

export default function EventsPlannerPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [events, setEvents] = useState<EventRow[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<EventRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [ackShortage, setAckShortage] = useState(false);
  const [actualPackages, setActualPackages] = useState(0);

  const loadEvents = useCallback(async () => {
    try {
      const resp = await fetch(`/api/v1/orgs/${orgId}/events`);
      if (!resp.ok) throw new Error("Unable to load events.");
      const data = await resp.json();
      setEvents(data.events ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error loading events");
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/v1/orgs/${orgId}/events`)
      .then((resp) => {
        if (!resp.ok) throw new Error("Unable to load events.");
        return resp.json();
      })
      .then((data) => {
        if (!cancelled) setEvents(data.events ?? []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Error loading events");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  async function handleApprove(evt: EventRow) {
    const runId = window.prompt("Enter generated allocation run UUID to approve:");
    if (!runId) return;
    setError(null);
    setStatusMsg(null);
    const resp = await fetch(`/api/v1/orgs/${orgId}/events/${evt.id}/approve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `approve-${evt.id}-${runId}-rev-${evt.revision}`,
      },
      body: JSON.stringify({
        runId,
        expectedEventRevision: evt.revision,
        acknowledgeShortage: ackShortage,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      setError(data.message ?? "Approval failed");
      return;
    }
    setStatusMsg(`Approved run ${data.approvedRunId} and reserved exact lots.`);
    await loadEvents();
  }

  async function handleWithdrawOrCancel(evt: EventRow, action: "withdraw" | "cancel") {
    const reason = window.prompt(`Reason to ${action} event:`);
    if (!reason) return;
    setError(null);
    const resp = await fetch(`/api/v1/orgs/${orgId}/events/${evt.id}/${action}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `${action}-${evt.id}-rev-${evt.revision}`,
      },
      body: JSON.stringify({ reason }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      setError(data.message ?? `Failed to ${action} event`);
      return;
    }
    setStatusMsg(`Event ${evt.id} transitioned to ${data.status}.`);
    await loadEvents();
  }

  async function handleReconcile(evt: EventRow) {
    setError(null);
    const resp = await fetch(`/api/v1/orgs/${orgId}/events/${evt.id}/reconcile`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `reconcile-${evt.id}-rev-${evt.revision}`,
      },
      body: JSON.stringify({
        actualPackages,
        actualLines: [],
        discrepancyReason: "Staff finalized actual distribution counts",
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      setError(data.message ?? "Reconciliation failed");
      return;
    }
    setStatusMsg(`Finalized reconciliation ${data.reconciliationId}.`);
    await loadEvents();
  }

  return (
    <AppShell orgId={orgId}>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold text-slate-900">
            Events, Allocation Planner & Reconciliation
          </h1>
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
          >
            Print PII-Free Pick List
          </button>
        </div>

        {error && (
          <div role="alert" className="rounded border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
            {error}
          </div>
        )}
        {statusMsg && (
          <div role="status" className="rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
            {statusMsg}
          </div>
        )}

        <section aria-labelledby="events-list-heading" className="rounded border border-slate-200 bg-white p-4">
          <h2 id="events-list-heading" className="text-base font-semibold text-slate-900">
            Distribution Events
          </h2>
          {loading ? (
            <p className="mt-2 text-sm text-slate-600">Loading events...</p>
          ) : events.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">No distribution events found.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-600">
                    <th scope="col" className="py-2 pr-4">Event</th>
                    <th scope="col" className="py-2 pr-4">Window (UTC)</th>
                    <th scope="col" className="py-2 pr-4">Demand Source</th>
                    <th scope="col" className="py-2 pr-4">Status</th>
                    <th scope="col" className="py-2 pr-4">Rev</th>
                    <th scope="col" className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((evt) => (
                    <tr key={evt.id} className="border-b border-slate-100">
                      <td className="py-2 pr-4 font-medium">{evt.event_type}</td>
                      <td className="py-2 pr-4 text-xs text-slate-600">
                        {evt.starts_at} → {evt.ends_at}
                      </td>
                      <td className="py-2 pr-4">{evt.demand_source}</td>
                      <td className="py-2 pr-4"><StatusBadge status={evt.status} /></td>
                      <td className="py-2 pr-4">{evt.revision}</td>
                      <td className="py-2">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedEvent(evt)}
                            className="rounded border border-slate-300 px-2 py-1 text-xs font-medium hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                          >
                            Review / Reconcile
                          </button>
                          {evt.status === "draft" && (
                            <button
                              type="button"
                              onClick={() => handleApprove(evt)}
                              className="rounded bg-emerald-700 px-2 py-1 text-xs font-medium text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
                            >
                              Approve Plan
                            </button>
                          )}
                          {evt.status === "approved" && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleWithdrawOrCancel(evt, "withdraw")}
                                className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900"
                              >
                                Withdraw
                              </button>
                              <button
                                type="button"
                                onClick={() => handleWithdrawOrCancel(evt, "cancel")}
                                className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-xs font-medium text-rose-900"
                              >
                                Cancel
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {selectedEvent && (
          <section aria-labelledby="reconcile-heading" className="rounded border border-slate-200 bg-white p-4">
            <h2 id="reconcile-heading" className="text-base font-semibold text-slate-900">
              Plan Review & Reconciliation: {selectedEvent.event_type}
            </h2>
            <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
              <label className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={ackShortage}
                  onChange={(e) => setAckShortage(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300"
                />
                Acknowledge partial coverage / unmet demand before approval
              </label>

              {selectedEvent.status === "approved" && (
                <div className="flex items-center gap-2">
                  <label htmlFor="actual-pkgs" className="text-xs font-medium text-slate-700">
                    Actual Complete Packages Distributed:
                  </label>
                  <input
                    id="actual-pkgs"
                    type="number"
                    min={0}
                    value={actualPackages}
                    onChange={(e) => setActualPackages(Number(e.target.value))}
                    className="w-24 rounded border border-slate-300 px-2 py-1 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => handleReconcile(selectedEvent)}
                    className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                  >
                    Finalize Reconciliation
                  </button>
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </AppShell>
  );
}
