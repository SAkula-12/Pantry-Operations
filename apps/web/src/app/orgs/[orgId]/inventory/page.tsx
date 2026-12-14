"use client";

import { useParams } from "next/navigation";
import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusBadge } from "@/components/StatusBadge";

interface LotRow {
  lot_id: string;
  lot_code: string;
  eligibility_status: string;
  approved_cutoff_at: string | null;
  on_hand: number;
  reserved: number;
  allocatable: number;
  revision: number;
}

function defaultCutoffIso(): string {
  return new Date(Date.now() + 7 * 86400_000).toISOString();
}

export default function InventoryPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const [lots, setLots] = useState<LotRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const [csvText, setCsvText] = useState("");
  const [previewResult, setPreviewResult] = useState<{
    valid: boolean;
    totalRows: number;
    validRows: unknown[];
    errors: Array<{ rowNumber: number; field: string; reason: string }>;
    contentHash: string;
  } | null>(null);

  const refreshLots = useCallback(async () => {
    try {
      const resp = await fetch(`/api/v1/orgs/${orgId}/lots`);
      if (!resp.ok) throw new Error("Unable to load lots (verify authentication and membership).");
      const data = await resp.json();
      setLots(data.lots ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error loading inventory");
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/v1/orgs/${orgId}/lots`)
      .then((resp) => {
        if (!resp.ok) throw new Error("Unable to load lots (verify authentication and membership).");
        return resp.json();
      })
      .then((data) => {
        if (!cancelled) setLots(data.lots ?? []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Error loading inventory");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  async function handleEligibilityChange(lotId: string, newStatus: "hold" | "eligible") {
    const reason = window.prompt(`Reason for setting lot to ${newStatus}:`);
    if (!reason) return;
    setActionMsg(null);
    const resp = await fetch(`/api/v1/orgs/${orgId}/lots/${lotId}/eligibility`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eligibilityStatus: newStatus,
        reason,
        approvedCutoffAt: newStatus === "eligible" ? defaultCutoffIso() : null,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      setError(data.message ?? "Eligibility update failed");
      return;
    }
    setActionMsg(`Updated lot ${lotId} to ${newStatus}.`);
    await refreshLots();
  }

  async function handleCsvPreview(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setActionMsg(null);
    const resp = await fetch(`/api/v1/orgs/${orgId}/imports/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csvText }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      setError(data.message ?? "CSV preview failed");
      return;
    }
    setPreviewResult(data);
  }

  return (
    <AppShell orgId={orgId}>
      <div className="space-y-6">
        <h1 className="text-xl font-bold text-slate-900">Inventory & Safety Holds</h1>

        {error && (
          <div role="alert" className="rounded border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
            {error}
          </div>
        )}
        {actionMsg && (
          <div role="status" className="rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
            {actionMsg}
          </div>
        )}

        <section aria-labelledby="lots-table-heading" className="rounded border border-slate-200 bg-white p-4">
          <h2 id="lots-table-heading" className="text-base font-semibold text-slate-900">
            Traceable Inventory Lots
          </h2>
          {loading ? (
            <p className="mt-2 text-sm text-slate-600">Loading lots...</p>
          ) : lots.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">No inventory lots recorded.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-600">
                    <th scope="col" className="py-2 pr-4">Lot Code</th>
                    <th scope="col" className="py-2 pr-4">Status</th>
                    <th scope="col" className="py-2 pr-4">On-Hand</th>
                    <th scope="col" className="py-2 pr-4">Reserved</th>
                    <th scope="col" className="py-2 pr-4">Allocatable</th>
                    <th scope="col" className="py-2 pr-4">Approved Cutoff</th>
                    <th scope="col" className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {lots.map((lot) => (
                    <tr key={lot.lot_id} className="border-b border-slate-100">
                      <td className="py-2 pr-4 font-medium">{lot.lot_code}</td>
                      <td className="py-2 pr-4"><StatusBadge status={lot.eligibility_status} /></td>
                      <td className="py-2 pr-4">{lot.on_hand}</td>
                      <td className="py-2 pr-4">{lot.reserved}</td>
                      <td className="py-2 pr-4 font-semibold">{lot.allocatable}</td>
                      <td className="py-2 pr-4 text-xs text-slate-600">{lot.approved_cutoff_at ?? "Not approved"}</td>
                      <td className="py-2">
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => handleEligibilityChange(lot.lot_id, "hold")}
                            className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
                          >
                            Place Hold
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEligibilityChange(lot.lot_id, "eligible")}
                            className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
                          >
                            Admin Release
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section aria-labelledby="csv-import-heading" className="rounded border border-slate-200 bg-white p-4">
          <h2 id="csv-import-heading" className="text-base font-semibold text-slate-900">
            CSV Inventory Import Preview (Read-Only Validation)
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Required headers: external_id, product_name, category, quantity, unit, received_date, date_type. No beneficiary PII.
          </p>
          <form onSubmit={handleCsvPreview} className="mt-3 space-y-3">
            <label htmlFor="csv-input" className="sr-only">CSV Content</label>
            <textarea
              id="csv-input"
              rows={5}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="w-full rounded border border-slate-300 p-2 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
              placeholder="external_id,product_name,category,quantity,unit,received_date,date_type,label_date"
            />
            <button
              type="submit"
              className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
            >
              Preview & Validate CSV
            </button>
          </form>

          {previewResult && (
            <div className="mt-4 rounded border border-slate-200 bg-slate-50 p-3 text-xs">
              <div>
                Valid: <strong>{String(previewResult.valid)}</strong> • Total rows: {previewResult.totalRows} • Valid rows: {previewResult.validRows.length} • Errors: {previewResult.errors.length}
              </div>
              {previewResult.errors.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-rose-800">
                  {previewResult.errors.map((err, i) => (
                    <li key={i}>
                      Row {err.rowNumber} ({err.field}): {err.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
