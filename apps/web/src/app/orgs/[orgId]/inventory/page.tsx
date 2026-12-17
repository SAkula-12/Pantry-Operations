"use client";

import { useParams, useSearchParams } from "next/navigation";
import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusBadge } from "@/components/StatusBadge";
import {
  analyzeMessyInventoryCsv,
  type PantryOptField,
  type SmartCsvPreviewResult,
  type SmartImportAnswers,
} from "@/lib/csv-smart-mapper";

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

const SYNTHETIC_DEMO_LOTS: LotRow[] = [
  {
    lot_id: "40000000-0000-4000-8000-000000000001",
    lot_code: "RICE-EARLY-01",
    eligibility_status: "eligible",
    approved_cutoff_at: "2026-12-25T23:59:59Z",
    on_hand: 12,
    reserved: 0,
    allocatable: 12,
    revision: 1,
  },
  {
    lot_id: "40000000-0000-4000-8000-000000000021",
    lot_code: "PROT-HOLD-10",
    eligibility_status: "hold",
    approved_cutoff_at: null,
    on_hand: 10,
    reserved: 0,
    allocatable: 0,
    revision: 1,
  },
];

const SAMPLE_MESSY_CSV = [
  "SKU,Item,Cat,Qty,UOM,Best By,Storage,Notes",
  "SKU-101,Canned Black Beans,protein,24,cans,2027-03-15,ambient,Pallet A",
  "SKU-102,Brown Rice 2lb,grains,12,,01/30/2027,ambient,Missing unit",
  "SKU-103,Mixed Soup,canned_goods,8,cans,,ambient,No printed date",
].join("\n");

const FIELD_OPTIONS: Array<{ value: PantryOptField | ""; label: string }> = [
  { value: "", label: "(Ignore column)" },
  { value: "external_id", label: "Lot / External ID" },
  { value: "product_name", label: "Product Name" },
  { value: "category", label: "Category" },
  { value: "quantity", label: "Quantity" },
  { value: "unit", label: "Unit" },
  { value: "label_date", label: "Printed / Expiration Date" },
  { value: "date_type", label: "Date Type" },
  { value: "received_date", label: "Received Date" },
  { value: "storage_class", label: "Storage Class" },
  { value: "notes", label: "Notes" },
];

function defaultCutoffIso(): string {
  return new Date(Date.now() + 7 * 86400_000).toISOString();
}

export default function InventoryPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const searchParams = useSearchParams();
  const isDemo = searchParams.get("demo") === "1";

  const [lots, setLots] = useState<LotRow[]>(isDemo ? SYNTHETIC_DEMO_LOTS : []);
  const [loading, setLoading] = useState(!isDemo);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [answers, setAnswers] = useState<SmartImportAnswers>({});
  const [previewResult, setPreviewResult] = useState<SmartCsvPreviewResult | null>(null);
  const [contentHash, setContentHash] = useState<string>("demo-hash");

  const refreshLots = useCallback(async () => {
    if (isDemo) return;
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
  }, [orgId, isDemo]);

  useEffect(() => {
    if (isDemo) return;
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
  }, [orgId, isDemo]);

  const runPreview = useCallback(
    async (text: string, nextAnswers: SmartImportAnswers) => {
      setError(null);
      setActionMsg(null);
      try {
        if (isDemo) {
          const res = analyzeMessyInventoryCsv(text, nextAnswers);
          setPreviewResult(res);
          setContentHash(`demo-${text.length}`);
          return;
        }
        const resp = await fetch(`/api/v1/orgs/${orgId}/imports/preview`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ csvText: text, answers: nextAnswers, useAi: true }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          setError(data.message ?? "CSV preview failed");
          return;
        }
        setPreviewResult(data);
        if (data.contentHash) setContentHash(data.contentHash);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to parse CSV");
      }
    },
    [orgId, isDemo]
  );

  async function handleFileSelected(file: File) {
    setFileName(file.name);
    const text = await file.text();
    const initialAnswers: SmartImportAnswers = {};
    setCsvText(text);
    setAnswers(initialAnswers);
    await runPreview(text, initialAnswers);
  }

  async function handleAnswerChange(updated: SmartImportAnswers) {
    setAnswers(updated);
    if (csvText.trim()) {
      await runPreview(csvText, updated);
    }
  }

  async function handleCommitImport() {
    if (!previewResult || !previewResult.canCommit) return;
    setError(null);
    setActionMsg(null);

    if (isDemo) {
      const addedLots: LotRow[] = previewResult.parsedRows.map((row, idx) => ({
        lot_id: `demo-import-${lots.length + idx + 1}`,
        lot_code: row.external_id,
        eligibility_status: row.eligibility_status,
        approved_cutoff_at: row.label_date ? `${row.label_date}T23:59:59Z` : null,
        on_hand: row.quantity,
        reserved: 0,
        allocatable: 0,
        revision: 1,
      }));
      setLots((prev) => [...addedLots, ...prev]);
      setActionMsg(
        `SYNTHETIC DEMO: Imported ${addedLots.length} lot(s) (${previewResult.holdCount} placed on safety HOLD).`
      );
      setPreviewResult(null);
      setCsvText("");
      setFileName(null);
      return;
    }

    const resp = await fetch(`/api/v1/orgs/${orgId}/imports/${contentHash}/commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: fileName ?? "csv_upload",
        contentHash,
        rows: previewResult.parsedRows,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      setError(data.message ?? "Import commit failed");
      return;
    }
    setActionMsg(
      `Committed import batch (${data.receipt?.inserted_rows ?? previewResult.parsedRows.length} inserted).`
    );
    setPreviewResult(null);
    setCsvText("");
    setFileName(null);
    await refreshLots();
  }

  async function handleEligibilityChange(lotId: string, newStatus: "hold" | "eligible") {
    const reason = window.prompt(`Reason for setting lot to ${newStatus}:`);
    if (!reason) return;
    setActionMsg(null);
    if (isDemo) {
      setLots((prev) =>
        prev.map((l) =>
          l.lot_id === lotId
            ? {
                ...l,
                eligibility_status: newStatus,
                allocatable: newStatus === "eligible" ? Math.max(0, l.on_hand - l.reserved) : 0,
              }
            : l
        )
      );
      setActionMsg(`SYNTHETIC DEMO: Updated lot ${lotId} to ${newStatus}.`);
      return;
    }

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

  return (
    <AppShell orgId={orgId} isSyntheticDemo={isDemo}>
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

        <section aria-labelledby="csv-import-heading" className="rounded border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="csv-import-heading" className="text-base font-semibold text-slate-900">
                Upload CSV (Interactive 3-Step Import)
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Upload messy spreadsheets; PantryOpt auto-maps headers, asks clarifying questions, and flags missing dates for safety HOLD before commit. No beneficiary PII.
              </p>
            </div>
            {isDemo && (
              <button
                type="button"
                onClick={() => {
                  setFileName("sample_messy_pantry.csv");
                  setCsvText(SAMPLE_MESSY_CSV);
                  setAnswers({});
                  void runPreview(SAMPLE_MESSY_CSV, {});
                }}
                className="rounded border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
              >
                Load Sample Messy CSV
              </button>
            )}
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const dropped = e.dataTransfer.files?.[0];
              if (dropped) void handleFileSelected(dropped);
            }}
            className="mt-3 flex flex-col items-center justify-center rounded border-2 border-dashed border-slate-300 bg-slate-50 p-6 text-center"
          >
            <label
              htmlFor="csv-file-upload"
              className="cursor-pointer rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 focus-within:ring-2 focus-within:ring-slate-700"
            >
              Upload CSV File
              <input
                id="csv-file-upload"
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileSelected(file);
                }}
              />
            </label>
            <p className="mt-2 text-xs text-slate-600">
              {fileName ? `Selected: ${fileName}` : "Drag and drop a .csv file here, or click Upload CSV File"}
            </p>
          </div>

          {previewResult && (
            <div className="mt-5 space-y-5 border-t border-slate-200 pt-4">
              {/* Step A: Auto-Mapped Columns & Confidence */}
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Step 1: Auto-Mapped Columns & Confidence
                </h3>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-600">
                        <th scope="col" className="py-1.5 pr-3">CSV Column</th>
                        <th scope="col" className="py-1.5 pr-3">Mapped PantryOpt Field</th>
                        <th scope="col" className="py-1.5 pr-3">Confidence</th>
                        <th scope="col" className="py-1.5">Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewResult.mappings.map((m) => (
                        <tr key={m.csvHeader} className="border-b border-slate-100">
                          <td className="py-1.5 pr-3 font-mono font-medium">{m.csvHeader}</td>
                          <td className="py-1.5 pr-3">
                            <select
                              aria-label={`Map ${m.csvHeader}`}
                              value={m.targetField ?? ""}
                              onChange={(e) => {
                                const nextOverrides = {
                                  ...(answers.columnOverrides ?? {}),
                                  [m.csvHeader]: e.target.value as PantryOptField | "",
                                };
                                void handleAnswerChange({ ...answers, columnOverrides: nextOverrides });
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                            >
                              {FIELD_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-1.5 pr-3">{Math.round(m.confidence * 100)}%</td>
                          <td className="py-1.5 text-slate-600">{m.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Step B: Clarifying Questions */}
              {previewResult.clarifyingQuestions.length > 0 && (
                <div className="rounded border border-amber-300 bg-amber-50 p-3">
                  <h3 className="text-sm font-semibold text-amber-950">
                    Step 2: Clarifying Questions ({previewResult.clarifyingQuestions.length} remaining)
                  </h3>
                  <div className="mt-2 space-y-3 text-xs">
                    {previewResult.clarifyingQuestions.map((q) => (
                      <div key={q.id} className="rounded border border-amber-200 bg-white p-2.5">
                        <p className="font-medium text-slate-900">{q.prompt}</p>
                        {q.kind === "unit_default" && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {q.options.map((u) => (
                              <button
                                key={u}
                                type="button"
                                onClick={() => void handleAnswerChange({ ...answers, defaultUnit: u })}
                                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                              >
                                {u}
                              </button>
                            ))}
                          </div>
                        )}
                        {q.kind === "category_default" && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {q.options.map((c) => (
                              <button
                                key={c}
                                type="button"
                                onClick={() => void handleAnswerChange({ ...answers, defaultCategory: c })}
                                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                              >
                                {c}
                              </button>
                            ))}
                          </div>
                        )}
                        {q.kind === "missing_date_hold" && (
                          <label className="mt-2 inline-flex items-center gap-2 font-medium text-amber-950">
                            <input
                              type="checkbox"
                              checked={Boolean(answers.confirmMissingDatesOnHold)}
                              onChange={(e) =>
                                void handleAnswerChange({
                                  ...answers,
                                  confirmMissingDatesOnHold: e.target.checked,
                                })
                              }
                              className="h-4 w-4 rounded border-slate-300"
                            />
                            Confirm placing {q.affectedRows.length} row(s) without valid dates on safety HOLD
                          </label>
                        )}
                        {q.kind === "column_select" && q.targetField && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {q.options.map((col) => (
                              <button
                                key={col}
                                type="button"
                                onClick={() => {
                                  const nextOverrides = { ...(answers.columnOverrides ?? {}) };
                                  for (const opt of q.options) {
                                    if (opt !== col) nextOverrides[opt] = "";
                                  }
                                  nextOverrides[col] = q.targetField!;
                                  void handleAnswerChange({ ...answers, columnOverrides: nextOverrides });
                                }}
                                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-100"
                              >
                                Use &ldquo;{col}&rdquo;
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Step C: Final Preview & Commit */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Step 3: Final Preview ({previewResult.parsedRows.length} rows •{" "}
                    <span className="text-amber-800">{previewResult.holdCount} on safety HOLD</span>)
                  </h3>
                  <button
                    type="button"
                    disabled={!previewResult.canCommit}
                    onClick={() => void handleCommitImport()}
                    className="rounded bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
                  >
                    Confirm & Commit Import
                  </button>
                </div>

                {previewResult.errors.length > 0 && (
                  <ul className="mt-2 list-disc pl-5 text-xs text-rose-800">
                    {previewResult.errors.map((err, i) => (
                      <li key={i}>
                        Row {err.rowNumber} ({err.field}): {err.reason}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-2 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-600">
                        <th scope="col" className="py-1.5 pr-3">ID / SKU</th>
                        <th scope="col" className="py-1.5 pr-3">Product</th>
                        <th scope="col" className="py-1.5 pr-3">Qty</th>
                        <th scope="col" className="py-1.5 pr-3">Unit</th>
                        <th scope="col" className="py-1.5 pr-3">Label Date</th>
                        <th scope="col" className="py-1.5">Default Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewResult.parsedRows.map((r) => (
                        <tr
                          key={r.rowNumber}
                          className={`border-b border-slate-100 ${
                            r.eligibility_status === "hold" ? "bg-amber-50/70" : ""
                          }`}
                        >
                          <td className="py-1.5 pr-3 font-mono">{r.external_id}</td>
                          <td className="py-1.5 pr-3 font-medium">{r.product_name}</td>
                          <td className="py-1.5 pr-3">{r.quantity}</td>
                          <td className="py-1.5 pr-3">{r.unit}</td>
                          <td className="py-1.5 pr-3">{r.label_date ?? "Missing"}</td>
                          <td className="py-1.5">
                            <StatusBadge status={r.eligibility_status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </section>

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
                            onClick={() => void handleEligibilityChange(lot.lot_id, "hold")}
                            className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
                          >
                            Place Hold
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleEligibilityChange(lot.lot_id, "eligible")}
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
      </div>
    </AppShell>
  );
}
