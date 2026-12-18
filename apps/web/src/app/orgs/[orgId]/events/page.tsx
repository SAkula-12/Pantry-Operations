"use client";

import { useParams, useSearchParams } from "next/navigation";
import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { StatusBadge } from "@/components/StatusBadge";
import { ToastBanner, createToast, type ToastMessage } from "@/components/Toast";
import {
  isoDaysFromNow,
  loadDemoState,
  nextDemoId,
  resetDemoState,
  saveDemoState,
  type DemoEvent,
  type DemoPickItem,
  type StorageZone,
} from "@/lib/demo-store";

interface EventRow {
  id: string;
  event_type: string;
  starts_at: string;
  ends_at: string;
  status: string;
  demand_source: string;
  revision: number;
  approved_run_id: string | null;
  shortage_coaching?: string[];
  picks?: DemoPickItem[];
  packing_guide?: DemoEvent["packing_guide"];
  actual_packages_distributed?: number;
}

const ZONE_LABELS: Record<StorageZone, string> = {
  ambient: "Dry Storage (Ambient)",
  refrigerated: "Refrigerated (Cooler)",
  frozen: "Frozen (Freezer)",
};

export default function EventsPlannerPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const searchParams = useSearchParams();
  const isDemo = searchParams.get("demo") === "1";

  const [events, setEvents] = useState<EventRow[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [loading, setLoading] = useState(!isDemo);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const [ackShortage, setAckShortage] = useState(true);
  const [actualPackages, setActualPackages] = useState(12);
  const [actualByLot, setActualByLot] = useState<Record<string, number>>({});
  const [cancelTarget, setCancelTarget] = useState<EventRow | null>(null);
  const [newEventName, setNewEventName] = useState("");

  function notify(kind: ToastMessage["kind"], text: string) {
    setToast(createToast(kind, text));
  }

  const refreshEvents = useCallback(async () => {
    if (isDemo) {
      const state = loadDemoState();
      setEvents(state.events);
      if (!selectedEventId && state.events[0]) {
        setSelectedEventId(state.events[0].id);
      }
      return;
    }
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
  }, [orgId, isDemo, selectedEventId]);

  useEffect(() => {
    let cancelled = false;
    if (isDemo) {
      queueMicrotask(() => {
        if (cancelled) return;
        const state = loadDemoState();
        setEvents(state.events);
        if (state.events[0]) setSelectedEventId(state.events[0].id);
      });
      return () => {
        cancelled = true;
      };
    }
    fetch(`/api/v1/orgs/${orgId}/events`)
      .then((resp) => {
        if (!resp.ok) throw new Error("Unable to load events.");
        return resp.json();
      })
      .then((data) => {
        if (!cancelled) {
          const list = (data.events ?? []) as EventRow[];
          setEvents(list);
          if (list[0]) setSelectedEventId(list[0].id);
        }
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
  }, [orgId, isDemo]);

  const selectedEvent = events.find((e) => e.id === selectedEventId) ?? events[0] ?? null;

  function initReconcileDefaults(evt: EventRow) {
    const map: Record<string, number> = {};
    for (const p of evt.picks ?? []) {
      map[p.lot_id] = p.actual_qty ?? p.reserved_qty;
    }
    setActualByLot(map);
    const totalPlanned = (evt.packing_guide ?? []).reduce((s, g) => s + g.packages_planned, 0);
    setActualPackages(evt.actual_packages_distributed ?? (totalPlanned || 12));
  }

  function handleSelectEvent(evt: EventRow) {
    setSelectedEventId(evt.id);
    initReconcileDefaults(evt);
  }

  function handleCreateDemoEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!newEventName.trim() || !isDemo) return;
    const state = loadDemoState();
    const newEvt: DemoEvent = {
      id: nextDemoId("demo-evt"),
      event_type: newEventName.trim(),
      starts_at: isoDaysFromNow(3),
      ends_at: isoDaysFromNow(3),
      status: "draft",
      demand_source: "confirmed",
      revision: 1,
      approved_run_id: null,
      shortage_coaching: ["Click 'Approve Plan' to lock FEFO stock and generate the Volunteer Pick List."],
      picks: [],
      packing_guide: state.events[0]?.packing_guide ?? [],
    };
    const next = { ...state, events: [newEvt, ...state.events] };
    saveDemoState(next);
    setEvents(next.events);
    setSelectedEventId(newEvt.id);
    setNewEventName("");
    notify("success", `Created distribution event "${newEvt.event_type}".`);
  }

  async function handleApprove(evt: EventRow) {
    setError(null);
    if (isDemo) {
      const state = loadDemoState();
      const eligibleLots = state.lots
        .filter((l) => l.eligibility_status === "eligible" && l.allocatable > 0)
        .sort((a, b) => (a.approved_cutoff_at ?? "").localeCompare(b.approved_cutoff_at ?? ""));

      const picks: DemoPickItem[] = eligibleLots.slice(0, 3).map((l) => {
        const take = Math.min(l.allocatable, 12);
        return {
          lot_id: l.lot_id,
          lot_code: l.lot_code,
          product_name: l.product_name,
          storage_class: l.storage_class,
          approved_cutoff_at: l.approved_cutoff_at ?? isoDaysFromNow(7),
          unit: l.unit,
          reserved_qty: take,
          actual_qty: take,
        };
      });

      const pickMap = new Map(picks.map((p) => [p.lot_id, p.reserved_qty]));
      const updatedLots = state.lots.map((l) => {
        const res = pickMap.get(l.lot_id) ?? 0;
        if (res === 0) return l;
        return {
          ...l,
          reserved: l.reserved + res,
          allocatable: Math.max(0, l.on_hand - (l.reserved + res)),
        };
      });

      const updatedEvents = state.events.map((e) =>
        e.id === evt.id
          ? {
              ...e,
              status: "approved" as const,
              revision: e.revision + 1,
              approved_run_id: nextDemoId("demo-run"),
              picks,
            }
          : e
      );
      saveDemoState({ lots: updatedLots, events: updatedEvents });
      setEvents(updatedEvents);
      const approvedEvt = updatedEvents.find((e) => e.id === evt.id);
      if (approvedEvt) initReconcileDefaults(approvedEvt);
      notify("success", "Plan approved! Stock reserved and Volunteer Pick List is ready to print.");
      return;
    }

    const runId = window.prompt("Enter generated allocation run UUID to approve:");
    if (!runId) return;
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
      notify("error", data.message ?? "Approval failed");
      return;
    }
    notify("success", `Approved run ${data.approvedRunId} and reserved exact lots.`);
    await refreshEvents();
  }

  async function handleConfirmCancel() {
    if (!cancelTarget) return;
    const evt = cancelTarget;
    setCancelTarget(null);

    if (isDemo) {
      const state = loadDemoState();
      const pickMap = new Map((evt.picks ?? []).map((p) => [p.lot_id, p.reserved_qty]));
      const updatedLots = state.lots.map((l) => {
        const rel = pickMap.get(l.lot_id) ?? 0;
        if (rel === 0) return l;
        const nextRes = Math.max(0, l.reserved - rel);
        return { ...l, reserved: nextRes, allocatable: Math.max(0, l.on_hand - nextRes) };
      });
      const updatedEvents = state.events.map((e) =>
        e.id === evt.id ? { ...e, status: "canceled" as const, revision: e.revision + 1 } : e
      );
      saveDemoState({ lots: updatedLots, events: updatedEvents });
      setEvents(updatedEvents);
      notify("info", `Event "${evt.event_type}" canceled and reserved stock released.`);
      return;
    }

    const resp = await fetch(`/api/v1/orgs/${orgId}/events/${evt.id}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `cancel-${evt.id}-rev-${evt.revision}`,
      },
      body: JSON.stringify({ reason: "Coordinator canceled event" }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      notify("error", data.message ?? "Cancel failed");
      return;
    }
    notify("info", `Event canceled and reservations released.`);
    await refreshEvents();
  }

  async function handleReconcile(evt: EventRow) {
    if (isDemo) {
      const state = loadDemoState();
      const updatedLots = state.lots.map((l) => {
        const pick = (evt.picks ?? []).find((p) => p.lot_id === l.lot_id);
        if (!pick) return l;
        const actual = actualByLot[l.lot_id] ?? pick.reserved_qty;
        const nextOnHand = Math.max(0, l.on_hand - actual);
        const nextReserved = Math.max(0, l.reserved - pick.reserved_qty);
        return {
          ...l,
          on_hand: nextOnHand,
          reserved: nextReserved,
          allocatable: Math.max(0, nextOnHand - nextReserved),
        };
      });
      const updatedEvents = state.events.map((e) =>
        e.id === evt.id
          ? {
              ...e,
              status: "completed" as const,
              revision: e.revision + 1,
              actual_packages_distributed: actualPackages,
            }
          : e
      );
      saveDemoState({ lots: updatedLots, events: updatedEvents });
      setEvents(updatedEvents);
      notify("success", `Reconciled ${actualPackages} packages! Unused reserved stock returned to Available.`);
      return;
    }

    const resp = await fetch(`/api/v1/orgs/${orgId}/events/${evt.id}/reconcile`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `reconcile-${evt.id}-rev-${evt.revision}`,
      },
      body: JSON.stringify({
        actualPackages,
        actualLines: Object.entries(actualByLot).map(([lot_id, actual_quantity]) => ({
          lot_id,
          actual_quantity,
        })),
        discrepancyReason: "Staff finalized actual distribution counts",
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      notify("error", data.message ?? "Reconciliation failed");
      return;
    }
    notify("success", `Finalized reconciliation ${data.reconciliationId}.`);
    await refreshEvents();
  }

  const picks = selectedEvent?.picks ?? [];
  const totalReturnedUnits = picks.reduce((sum, p) => {
    const actual = actualByLot[p.lot_id] ?? p.reserved_qty;
    return sum + Math.max(0, p.reserved_qty - actual);
  }, 0);

  return (
    <AppShell
      orgId={orgId}
      isSyntheticDemo={isDemo}
      onDemoReset={() => {
        const fresh = resetDemoState();
        setEvents(fresh.events);
        setSelectedEventId(fresh.events[0]?.id ?? null);
        notify("info", "Demo events reset.");
      }}
    >
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="Cancel Distribution Event?"
        message={`Canceling "${cancelTarget?.event_type}" will immediately release all reserved stock back to available inventory.`}
        confirmLabel="Cancel Event"
        destructive
        onConfirm={() => void handleConfirmCancel()}
        onCancel={() => setCancelTarget(null)}
      />

      <div className="space-y-6">
        <div className="no-print flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold text-slate-900">
            Events, Pick List & Reconciliation
          </h1>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] rounded border border-slate-300 bg-white px-4 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
          >
            Print Volunteer Pick List (PII-Free)
          </button>
        </div>

        {error && (
          <div role="alert" className="no-print rounded border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
            {error}
          </div>
        )}

        {isDemo && (
          <form onSubmit={handleCreateDemoEvent} className="no-print flex flex-wrap gap-2 rounded border border-slate-200 bg-white p-3">
            <label htmlFor="new-evt-name" className="sr-only">New Event Name</label>
            <input
              id="new-evt-name"
              type="text"
              value={newEventName}
              onChange={(e) => setNewEventName(e.target.value)}
              placeholder="New distribution event name (e.g. Thursday Pantry)..."
              className="min-w-[240px] flex-1 rounded border border-slate-300 px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-slate-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-slate-800"
            >
              + Create Event
            </button>
          </form>
        )}

        {/* Events Table */}
        <section aria-labelledby="events-list-heading" className="no-print rounded border border-slate-200 bg-white p-4">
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
                    <th scope="col" className="py-2 pr-4">Date</th>
                    <th scope="col" className="py-2 pr-4">Demand Source</th>
                    <th scope="col" className="py-2 pr-4">Status</th>
                    <th scope="col" className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((evt) => (
                    <tr
                      key={evt.id}
                      className={`border-b border-slate-100 ${selectedEvent?.id === evt.id ? "bg-slate-50" : ""}`}
                    >
                      <td className="py-2 pr-4 font-medium">{evt.event_type}</td>
                      <td className="py-2 pr-4 text-xs text-slate-600">{evt.starts_at.slice(0, 10)}</td>
                      <td className="py-2 pr-4">{evt.demand_source}</td>
                      <td className="py-2 pr-4"><StatusBadge status={evt.status} /></td>
                      <td className="py-2">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => handleSelectEvent(evt)}
                            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100"
                          >
                            Open Plan
                          </button>
                          {evt.status === "draft" && (
                            <button
                              type="button"
                              onClick={() => void handleApprove(evt)}
                              className="rounded bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                            >
                              Approve Plan
                            </button>
                          )}
                          {(evt.status === "draft" || evt.status === "approved") && (
                            <button
                              type="button"
                              onClick={() => setCancelTarget(evt)}
                              className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-900"
                            >
                              Cancel
                            </button>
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
          <div className="space-y-6">
            {/* Shortage Coaching Banner */}
            {(selectedEvent.shortage_coaching?.length ?? 0) > 0 && (
              <section
                aria-labelledby="coaching-heading"
                className="no-print rounded-lg border border-amber-300 bg-amber-50 p-4"
              >
                <h2 id="coaching-heading" className="text-sm font-bold text-amber-950">
                  Shortage Coaching & Next Steps
                </h2>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-950">
                  {selectedEvent.shortage_coaching!.map((tip, idx) => (
                    <li key={idx}>{tip}</li>
                  ))}
                </ul>
                <label className="mt-3 inline-flex items-center gap-2 text-xs font-semibold text-amber-950">
                  <input
                    type="checkbox"
                    checked={ackShortage}
                    onChange={(e) => setAckShortage(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Acknowledge partial coverage before approving plan
                </label>
              </section>
            )}

            {/* Printable Volunteer Pick List & Box Packing Cheat Sheet */}
            <section
              aria-labelledby="picklist-heading"
              className="print-section rounded-lg border border-slate-200 bg-white p-5"
            >
              <div className="border-b border-slate-200 pb-3">
                <h2 id="picklist-heading" className="text-lg font-bold text-slate-900">
                  Volunteer Pick List & Box Packing Guide — {selectedEvent.event_type}
                </h2>
                <p className="text-xs text-slate-600">
                  Aggregate household counts only (zero recipient PII) • Sorted by earliest expiration (FEFO)
                </p>
              </div>

              {/* Section A: Warehouse Pick List grouped by Storage Zone */}
              <div className="mt-4">
                <h3 className="text-sm font-bold uppercase tracking-wide text-slate-700">
                  Section A: Warehouse Pick List (Pull in Order Shown)
                </h3>
                {picks.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-600">
                    Approve the plan above to reserve stock and generate the FEFO warehouse pick list.
                  </p>
                ) : (
                  <div className="mt-3 space-y-4">
                    {(["ambient", "refrigerated", "frozen"] as const).map((zone) => {
                      const zonePicks = picks
                        .filter((p) => p.storage_class === zone)
                        .sort((a, b) => a.approved_cutoff_at.localeCompare(b.approved_cutoff_at));
                      if (zonePicks.length === 0) return null;
                      return (
                        <div key={zone} className="rounded border border-slate-200 p-3">
                          <h4 className="text-xs font-bold uppercase text-slate-700">{ZONE_LABELS[zone]}</h4>
                          <div className="mt-2 overflow-x-auto">
                            <table className="w-full border-collapse text-left text-sm">
                              <thead>
                                <tr className="border-b border-slate-200 text-xs text-slate-600">
                                  <th scope="col" className="py-1.5 pr-3">Pulled</th>
                                  <th scope="col" className="py-1.5 pr-3">Item / Lot</th>
                                  <th scope="col" className="py-1.5 pr-3">Pull Qty</th>
                                  <th scope="col" className="py-1.5">Use / Cutoff Date</th>
                                </tr>
                              </thead>
                              <tbody>
                                {zonePicks.map((p) => (
                                  <tr key={p.lot_id} className="border-b border-slate-100">
                                    <td className="py-2 pr-3 font-mono text-base">☐</td>
                                    <td className="py-2 pr-3">
                                      <span className="font-semibold">{p.product_name}</span>{" "}
                                      <span className="font-mono text-xs text-slate-500">({p.lot_code})</span>
                                    </td>
                                    <td className="py-2 pr-3 font-bold">
                                      {p.reserved_qty} {p.unit}
                                    </td>
                                    <td className="py-2 text-xs text-slate-600">
                                      {p.approved_cutoff_at.slice(0, 10)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Section B: Box Packing Cheat Sheet */}
              {(selectedEvent.packing_guide?.length ?? 0) > 0 && (
                <div className="mt-6 border-t border-slate-200 pt-4">
                  <h3 className="text-sm font-bold uppercase tracking-wide text-slate-700">
                    Section B: Box Packing Cheat Sheet (Per Household Tier)
                  </h3>
                  <div className="mt-3 grid gap-4 md:grid-cols-2">
                    {selectedEvent.packing_guide!.map((tier) => (
                      <div key={tier.cohort_code} className="rounded border border-slate-200 bg-slate-50 p-3">
                        <div className="flex items-center justify-between">
                          <h4 className="font-bold text-slate-900">{tier.label}</h4>
                          <span className="rounded bg-slate-900 px-2 py-0.5 text-xs font-semibold text-white">
                            Pack {tier.packages_planned} boxes
                          </span>
                        </div>
                        <ul className="mt-2 space-y-1 text-sm text-slate-800">
                          {tier.items_per_box.map((item, idx) => (
                            <li key={idx}>
                              • <strong>{item.qty} {item.unit}</strong> — {item.item}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Effortless Reconciliation */}
            {selectedEvent.status === "approved" && (
              <section
                aria-labelledby="reconcile-heading"
                className="no-print rounded-lg border border-slate-200 bg-white p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 id="reconcile-heading" className="text-base font-bold text-slate-900">
                      Post-Event Reconciliation
                    </h2>
                    <p className="text-xs text-slate-600">
                      Pre-filled with reserved quantities. Only adjust items if fewer boxes went out.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => initReconcileDefaults(selectedEvent)}
                    className="rounded border border-emerald-400 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-950 hover:bg-emerald-100"
                  >
                    All Distributed as Planned
                  </button>
                </div>

                {picks.length > 0 && (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs text-slate-600">
                          <th scope="col" className="py-1.5 pr-3">Item / Lot</th>
                          <th scope="col" className="py-1.5 pr-3">Reserved</th>
                          <th scope="col" className="py-1.5 pr-3">Actual Distributed</th>
                          <th scope="col" className="py-1.5">Returning to Available</th>
                        </tr>
                      </thead>
                      <tbody>
                        {picks.map((p) => {
                          const actual = actualByLot[p.lot_id] ?? p.reserved_qty;
                          const returning = Math.max(0, p.reserved_qty - actual);
                          return (
                            <tr key={p.lot_id} className="border-b border-slate-100">
                              <td className="py-2 pr-3 font-medium">
                                {p.product_name} ({p.lot_code})
                              </td>
                              <td className="py-2 pr-3">
                                {p.reserved_qty} {p.unit}
                              </td>
                              <td className="py-2 pr-3">
                                <input
                                  aria-label={`Actual distributed for ${p.lot_code}`}
                                  type="number"
                                  min={0}
                                  max={p.reserved_qty}
                                  value={actual}
                                  onChange={(e) =>
                                    setActualByLot((prev) => ({
                                      ...prev,
                                      [p.lot_id]: Math.min(p.reserved_qty, Math.max(0, Number(e.target.value))),
                                    }))
                                  }
                                  className="w-24 rounded border border-slate-300 px-2 py-1 text-sm"
                                />
                              </td>
                              <td className="py-2 text-xs font-semibold text-emerald-800">
                                +{returning} {p.unit}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4">
                  <div className="flex items-center gap-2">
                    <label htmlFor="actual-pkgs" className="text-xs font-semibold text-slate-700">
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
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-semibold text-emerald-800">
                      {totalReturnedUnits} unit(s) returning to available stock
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleReconcile(selectedEvent)}
                      className="min-h-[40px] rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                    >
                      Finalize Reconciliation
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
