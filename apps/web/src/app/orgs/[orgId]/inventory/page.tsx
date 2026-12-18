"use client";

import { useParams, useSearchParams } from "next/navigation";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { StatusBadge } from "@/components/StatusBadge";
import { ToastBanner, createToast, type ToastMessage } from "@/components/Toast";
import {
  analyzeMessyInventoryCsv,
  type PantryOptField,
  type SmartCsvPreviewResult,
  type SmartImportAnswers,
} from "@/lib/csv-smart-mapper";
import {
  appendDemoAudit,
  applyDemoLotSafetyChange,
  computeDynamicShortageCoaching,
  createInitialDemoState,
  isExpiringWithinDays,
  isoDaysFromNow,
  loadDemoState,
  nextDemoId,
  resetDemoState,
  saveDemoState,
  type DemoLot,
  type StorageZone,
} from "@/lib/demo-store";

interface LotRow {
  lot_id: string;
  lot_code: string;
  product_name?: string;
  category?: string;
  unit?: string;
  storage_class?: StorageZone;
  eligibility_status: string;
  approved_cutoff_at: string | null;
  on_hand: number;
  reserved: number;
  allocatable: number;
  revision: number;
}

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

const UNIT_CHIPS = ["can", "box", "lb", "bag", "bottle", "carton", "pack"];
const CATEGORY_CHIPS = [
  { id: "protein", label: "Protein" },
  { id: "grains", label: "Grains" },
  { id: "canned_goods", label: "Canned Goods" },
  { id: "produce", label: "Produce" },
  { id: "dairy", label: "Dairy" },
];

const ZONE_LABELS: Record<StorageZone, string> = {
  ambient: "Dry (Ambient)",
  refrigerated: "Refrigerated",
  frozen: "Frozen",
};

function defaultCutoffIso(): string {
  return isoDaysFromNow(7);
}

export default function InventoryPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const searchParams = useSearchParams();
  const isDemo = searchParams.get("demo") === "1";

  const [lots, setLots] = useState<LotRow[]>(() =>
    isDemo ? createInitialDemoState().lots : []
  );
  const [loading, setLoading] = useState(!isDemo);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<string>("all");

  // Quick Receive Slide-Over Modal
  const [quickOpen, setQuickOpen] = useState(false);
  const [qrProduct, setQrProduct] = useState("");
  const [qrCategory, setQrCategory] = useState("protein");
  const [qrUnit, setQrUnit] = useState("can");
  const [qrQty, setQrQty] = useState(12);
  const [qrStorage, setQrStorage] = useState<StorageZone>("ambient");
  const [qrNoDate, setQrNoDate] = useState(false);
  const [qrExpDate, setQrExpDate] = useState("2027-03-01");
  const qrInputRef = useRef<HTMLInputElement | null>(null);

  // Discard Confirmation
  const [discardTarget, setDiscardTarget] = useState<LotRow | null>(null);

  // CSV Import State
  const [csvText, setCsvText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [answers, setAnswers] = useState<SmartImportAnswers>({});
  const [previewResult, setPreviewResult] = useState<SmartCsvPreviewResult | null>(null);
  const [contentHash, setContentHash] = useState<string>("demo-hash");

  const refreshLots = useCallback(async () => {
    if (isDemo) {
      setLots(loadDemoState().lots);
      return;
    }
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
    let cancelled = false;
    if (isDemo) {
      queueMicrotask(() => {
        if (!cancelled) setLots(loadDemoState().lots);
      });
      return () => {
        cancelled = true;
      };
    }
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

  useEffect(() => {
    if (!quickOpen) return;
    qrInputRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setQuickOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [quickOpen]);

  function notify(kind: ToastMessage["kind"], text: string) {
    setToast(createToast(kind, text));
  }

  async function handleQuickReceive(e: React.FormEvent) {
    e.preventDefault();
    if (!qrProduct.trim() || qrQty <= 0) return;

    if (isDemo) {
      const demo = loadDemoState();
      const cutoffIso = qrNoDate ? null : `${qrExpDate}T23:59:59Z`;
      const isPast = cutoffIso ? new Date(cutoffIso).getTime() <= Date.now() : false;
      const effectiveStatus = qrNoDate || isPast ? "hold" : "eligible";

      const newLot: DemoLot = {
        lot_id: nextDemoId("demo-qr"),
        lot_code: `${qrProduct.trim().slice(0, 6).toUpperCase().replace(/\s+/g, "")}-${demo.lots.length + 1}`,
        product_name: qrProduct.trim(),
        category: qrCategory,
        unit: qrUnit,
        storage_class: qrStorage,
        eligibility_status: effectiveStatus,
        approved_cutoff_at: effectiveStatus === "eligible" ? cutoffIso : null,
        on_hand: qrQty,
        reserved: 0,
        allocatable: effectiveStatus === "eligible" ? qrQty : 0,
        revision: 1,
      };
      const nextLots = [newLot, ...demo.lots];
      const nextEvents = demo.events.map((ev) =>
        ev.status === "draft"
          ? { ...ev, shortage_coaching: computeDynamicShortageCoaching(ev.packing_guide, nextLots).lines }
          : ev
      );
      const nextAudit = appendDemoAudit(
        demo,
        "lot.received",
        "lot",
        `Quick Receive ${newLot.lot_code} (${qrQty} ${qrUnit} ${newLot.product_name}) → ${effectiveStatus}`
      );
      saveDemoState({ lots: nextLots, events: nextEvents, auditEvents: nextAudit });
      setLots(nextLots);
      setQuickOpen(false);
      setQrProduct("");
      notify(
        effectiveStatus === "hold" ? "info" : "success",
        qrNoDate
          ? `Received ${qrQty} ${qrUnit}(s) of ${newLot.product_name} on Safety HOLD (no printed date).`
          : isPast
            ? `Received ${qrQty} ${qrUnit}(s) of ${newLot.product_name} on Safety HOLD (past date requires review).`
            : `Received ${qrQty} ${qrUnit}(s) of ${newLot.product_name} as Eligible.`
      );
      return;
    }

    try {
      const resp = await fetch(`/api/v1/orgs/${orgId}/lots`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": nextDemoId("qr"),
        },
        body: JSON.stringify({
          productId: qrProduct.trim(),
          lotCode: nextDemoId("QR").slice(0, 16),
          quantity: qrQty,
          receivedAt: isoDaysFromNow(0).slice(0, 10),
          dateType: qrNoDate ? "unknown" : "best_by",
          labelDate: qrNoDate ? null : qrExpDate,
          approvedCutoffAt: qrNoDate ? null : `${qrExpDate}T23:59:59Z`,
          storageClass: qrStorage,
          eligibilityStatus: qrNoDate ? "hold" : "pending_review",
          reason: "Quick Receive floor entry",
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        notify("error", data.message ?? "Quick Receive failed (select a valid product UUID in live mode).");
        return;
      }
      setQuickOpen(false);
      setQrProduct("");
      notify("success", `Received lot ${data.lotId}.`);
      await refreshLots();
    } catch {
      notify("error", "Network error while receiving stock.");
    }
  }

  const runPreview = useCallback(
    async (text: string, nextAnswers: SmartImportAnswers) => {
      setError(null);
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
        const data = await resp.json().catch(() => ({}));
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
    try {
      setFileName(file.name);
      const text = await file.text();
      const initialAnswers: SmartImportAnswers = {};
      setCsvText(text);
      setAnswers(initialAnswers);
      await runPreview(text, initialAnswers);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to read CSV file");
    }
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

    if (isDemo) {
      const demo = loadDemoState();
      const existingCodes = new Set(demo.lots.map((l) => l.lot_code));
      const addedLots: DemoLot[] = [];
      let skippedDuplicates = 0;

      for (const row of previewResult.parsedRows) {
        if (existingCodes.has(row.external_id)) {
          skippedDuplicates += 1;
          continue;
        }
        existingCodes.add(row.external_id);
        addedLots.push({
          lot_id: nextDemoId("demo-import"),
          lot_code: row.external_id,
          product_name: row.product_name,
          category: row.category,
          unit: row.unit,
          storage_class: (["ambient", "refrigerated", "frozen"].includes(row.storage_class)
            ? row.storage_class
            : "ambient") as StorageZone,
          eligibility_status: row.eligibility_status,
          // PRD §7.2: imported printed label date is not an approved distribution cutoff until admin review
          approved_cutoff_at: null,
          on_hand: row.quantity,
          reserved: 0,
          allocatable: 0,
          revision: 1,
        });
      }

      const nextLots = [...addedLots, ...demo.lots];
      const nextEvents = demo.events.map((ev) =>
        ev.status === "draft"
          ? { ...ev, shortage_coaching: computeDynamicShortageCoaching(ev.packing_guide, nextLots).lines }
          : ev
      );
      const nextAudit = appendDemoAudit(
        demo,
        "import_batch.committed",
        "import_batch",
        `Imported ${addedLots.length} lot(s) from ${fileName ?? "CSV"} (${skippedDuplicates} duplicate skipped)`
      );
      saveDemoState({ lots: nextLots, events: nextEvents, auditEvents: nextAudit });
      setLots(nextLots);
      notify(
        "success",
        `Imported ${addedLots.length} lot(s) (${previewResult.holdCount} on Safety HOLD${
          skippedDuplicates > 0 ? `, ${skippedDuplicates} exact duplicate(s) skipped idempotently` : ""
        }).`
      );
      setPreviewResult(null);
      setCsvText("");
      setFileName(null);
      return;
    }

    try {
      const resp = await fetch(`/api/v1/orgs/${orgId}/imports/${contentHash}/commit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: fileName ?? "csv_upload",
          contentHash,
          rows: previewResult.parsedRows,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setError(data.message ?? "Import commit failed");
        return;
      }
      notify(
        "success",
        `Committed import batch (${data.receipt?.inserted_rows ?? previewResult.parsedRows.length} inserted).`
      );
      setPreviewResult(null);
      setCsvText("");
      setFileName(null);
      await refreshLots();
    } catch {
      notify("error", "Network error while committing CSV import.");
    }
  }

  async function handleEligibilityChange(lot: LotRow, newStatus: "hold" | "eligible") {
    if (isDemo) {
      const next = applyDemoLotSafetyChange(
        loadDemoState(),
        lot.lot_id,
        newStatus,
        newStatus === "hold" ? "Placed on Safety HOLD by staff" : "Cleared by coordinator"
      );
      saveDemoState(next);
      setLots(next.lots);
      notify(
        newStatus === "hold" ? "info" : "success",
        `${lot.lot_code} (${lot.product_name ?? lot.lot_code}) updated to ${newStatus}.`
      );
      return;
    }

    const reason = window.prompt(`Reason for setting ${lot.lot_code} to ${newStatus}:`);
    if (!reason) return;
    try {
      const resp = await fetch(`/api/v1/orgs/${orgId}/lots/${lot.lot_id}/eligibility`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eligibilityStatus: newStatus,
          reason,
          approvedCutoffAt: newStatus === "eligible" ? defaultCutoffIso() : null,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        notify("error", data.message ?? "Eligibility update failed");
        return;
      }
      notify("success", `Updated ${lot.lot_code} to ${newStatus}.`);
      await refreshLots();
    } catch {
      notify("error", "Network error while updating lot eligibility.");
    }
  }

  async function confirmDiscardLot() {
    if (!discardTarget) return;
    const target = discardTarget;
    setDiscardTarget(null);

    if (isDemo) {
      const next = applyDemoLotSafetyChange(
        loadDemoState(),
        target.lot_id,
        "discarded",
        "Discarded by staff confirmation"
      );
      saveDemoState(next);
      setLots(next.lots);
      notify("info", `Discarded lot ${target.lot_code}. Any affected reservations were released.`);
      return;
    }

    if (target.on_hand <= 0) {
      notify("error", "Cannot discard a lot with 0 on-hand stock.");
      return;
    }

    try {
      const resp = await fetch(`/api/v1/orgs/${orgId}/lots/${target.lot_id}/movements`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `discard-${target.lot_id}-${target.revision}`,
        },
        body: JSON.stringify({
          movementType: "discard",
          signedQuantity: -target.on_hand,
          reason: "Staff confirmed discard from Inventory",
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        notify("error", data.message ?? "Discard failed");
        return;
      }
      notify("info", `Discarded lot ${target.lot_code}.`);
      await refreshLots();
    } catch {
      notify("error", "Network error while discarding lot.");
    }
  }

  const filteredLots = lots.filter((l) => {
    if (l.eligibility_status === "discarded") return false;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const hay = `${l.lot_code} ${l.product_name ?? ""} ${l.category ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (activeFilter === "hold") {
      return l.eligibility_status === "hold" || l.eligibility_status === "pending_review";
    }
    if (activeFilter === "expiring") {
      return l.eligibility_status === "eligible" && isExpiringWithinDays(l.approved_cutoff_at, 7);
    }
    if (activeFilter === "ambient" || activeFilter === "refrigerated" || activeFilter === "frozen") {
      return (l.storage_class ?? "ambient") === activeFilter;
    }
    return true;
  });

  return (
    <AppShell
      orgId={orgId}
      isSyntheticDemo={isDemo}
      onDemoReset={() => {
        setLots(resetDemoState().lots);
        notify("info", "Demo inventory reset.");
      }}
    >
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      <ConfirmDialog
        open={Boolean(discardTarget)}
        title="Confirm Discard Lot"
        message={`Are you sure you want to discard ${discardTarget?.lot_code} (${discardTarget?.on_hand} on hand)? This cannot be undone.`}
        confirmLabel="Discard Lot"
        destructive
        onConfirm={() => void confirmDiscardLot()}
        onCancel={() => setDiscardTarget(null)}
      />

      {/* Quick Receive Modal */}
      {quickOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-receive-title"
          className="fixed inset-0 z-40 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4"
        >
          <div className="w-full max-w-lg rounded-t-xl border border-slate-200 bg-white p-5 shadow-xl sm:rounded-xl">
            <div className="flex items-center justify-between">
              <h2 id="quick-receive-title" className="text-lg font-bold text-slate-900">
                Quick Receive Donation
              </h2>
              <button
                type="button"
                onClick={() => setQuickOpen(false)}
                className="min-h-[40px] rounded px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
              >
                Close
              </button>
            </div>

            <form onSubmit={(e) => void handleQuickReceive(e)} className="mt-4 space-y-4">
              <div>
                <label htmlFor="qr-product" className="block text-xs font-semibold text-slate-700">
                  {isDemo ? "Item Name" : "Product ID"}
                </label>
                <input
                  ref={qrInputRef}
                  id="qr-product"
                  type="text"
                  required
                  value={qrProduct}
                  onChange={(e) => setQrProduct(e.target.value)}
                  placeholder={isDemo ? "e.g. Canned Chicken Soup" : "Product UUID"}
                  className="mt-1 min-h-[44px] w-full rounded border border-slate-300 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                />
              </div>

              <fieldset>
                <legend className="block text-xs font-semibold text-slate-700">Category</legend>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {CATEGORY_CHIPS.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      aria-pressed={qrCategory === cat.id}
                      onClick={() => setQrCategory(cat.id)}
                      className={`min-h-[40px] rounded-full border px-3 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 ${
                        qrCategory === cat.id
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </fieldset>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="qr-qty" className="block text-xs font-semibold text-slate-700">
                    Quantity
                  </label>
                  <input
                    id="qr-qty"
                    type="number"
                    min={1}
                    required
                    value={qrQty}
                    onChange={(e) => setQrQty(Number(e.target.value))}
                    className="mt-1 min-h-[44px] w-full rounded border border-slate-300 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                  />
                </div>
                <fieldset>
                  <legend className="block text-xs font-semibold text-slate-700">Storage Zone</legend>
                  <div className="mt-1 flex gap-1">
                    {(
                      [
                        { id: "ambient", label: "Dry" },
                        { id: "refrigerated", label: "Refrigerated" },
                        { id: "frozen", label: "Frozen" },
                      ] as const
                    ).map((z) => (
                      <button
                        key={z.id}
                        type="button"
                        aria-pressed={qrStorage === z.id}
                        onClick={() => setQrStorage(z.id)}
                        className={`min-h-[44px] flex-1 rounded border px-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 ${
                          qrStorage === z.id
                            ? "border-slate-900 bg-slate-900 text-white"
                            : "border-slate-300 bg-white text-slate-700"
                        }`}
                      >
                        {z.label}
                      </button>
                    ))}
                  </div>
                </fieldset>
              </div>

              <fieldset>
                <legend className="block text-xs font-semibold text-slate-700">Unit</legend>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {UNIT_CHIPS.map((u) => (
                    <button
                      key={u}
                      type="button"
                      aria-pressed={qrUnit === u}
                      onClick={() => setQrUnit(u)}
                      className={`min-h-[40px] rounded-full border px-3.5 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 ${
                        qrUnit === u
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </fieldset>

              <div className="rounded border border-amber-200 bg-amber-50 p-3">
                <label className="flex min-h-[40px] items-center gap-2 text-xs font-semibold text-amber-950">
                  <input
                    type="checkbox"
                    checked={qrNoDate}
                    onChange={(e) => setQrNoDate(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  No printed date (place on Safety HOLD)
                </label>
                {!qrNoDate && (
                  <div className="mt-2">
                    <label htmlFor="qr-exp" className="block text-xs font-medium text-slate-700">
                      Printed Best-By / Expiration Date
                    </label>
                    <input
                      id="qr-exp"
                      type="date"
                      value={qrExpDate}
                      onChange={(e) => setQrExpDate(e.target.value)}
                      className="mt-1 min-h-[40px] w-full rounded border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                )}
              </div>

              <button
                type="submit"
                className="min-h-[48px] w-full rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
              >
                Save Received Stock
              </button>
            </form>
          </div>
        </div>
      )}

      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold text-slate-900">Inventory & Safety Holds</h1>
          <button
            type="button"
            onClick={() => setQuickOpen(true)}
            className="min-h-[44px] rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
          >
            + Quick Receive
          </button>
        </div>

        {error && (
          <div role="alert" className="rounded border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
            {error}
          </div>
        )}

        {/* CSV Import Section */}
        <section aria-labelledby="csv-import-heading" className="rounded border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="csv-import-heading" className="text-base font-semibold text-slate-900">
                Upload CSV (Interactive 3-Step Import)
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Upload messy spreadsheets; PantryOpt auto-maps headers, asks clarifying questions, and flags missing dates for Safety HOLD before commit. No beneficiary PII.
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
            className="mt-3 flex flex-col items-center justify-center rounded border-2 border-dashed border-slate-300 bg-slate-50 p-5 text-center"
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
                  e.target.value = "";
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

              {previewResult.clarifyingQuestions.length > 0 && (() => {
                const remainingCount = previewResult.clarifyingQuestions.filter(
                  (q) => q.required && !q.answered
                ).length;
                return (
                  <div
                    className={`rounded border p-3 ${
                      remainingCount === 0
                        ? "border-emerald-300 bg-emerald-50/70"
                        : "border-amber-300 bg-amber-50"
                    }`}
                  >
                    <h3
                      className={`text-sm font-semibold ${
                        remainingCount === 0 ? "text-emerald-950" : "text-amber-950"
                      }`}
                    >
                      Step 2: Clarifying Questions (
                      {remainingCount === 0 ? "All resolved ✓" : `${remainingCount} remaining`})
                    </h3>
                    <div className="mt-2 space-y-3 text-xs">
                      {previewResult.clarifyingQuestions.map((q) => (
                        <div key={q.id} className="rounded border border-amber-200 bg-white p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-medium text-slate-900">{q.prompt}</p>
                            {q.answered && (
                              <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                                Confirmed ✓
                              </span>
                            )}
                          </div>
                          {q.kind === "unit_default" && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {q.options.map((u) => {
                                const selected = answers.defaultUnit === u;
                                return (
                                  <button
                                    key={u}
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() => void handleAnswerChange({ ...answers, defaultUnit: u })}
                                    className={`rounded border px-2.5 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 ${
                                      selected
                                        ? "border-emerald-700 bg-emerald-700 text-white"
                                        : "border-slate-300 hover:bg-slate-100"
                                    }`}
                                  >
                                    {u}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          {q.kind === "category_default" && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {q.options.map((c) => {
                                const selected = answers.defaultCategory === c;
                                return (
                                  <button
                                    key={c}
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() => void handleAnswerChange({ ...answers, defaultCategory: c })}
                                    className={`rounded border px-2.5 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 ${
                                      selected
                                        ? "border-emerald-700 bg-emerald-700 text-white"
                                        : "border-slate-300 hover:bg-slate-100"
                                    }`}
                                  >
                                    {c}
                                  </button>
                                );
                              })}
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
                                className="h-4 w-4 rounded border-slate-300 accent-emerald-700"
                              />
                              Confirm placing {q.affectedRows.length} row(s) without valid dates on Safety HOLD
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
                                    // Only clear other candidates if this is a duplicate-match ambiguity
                                    if (q.options.length < previewResult.headers.length) {
                                      for (const opt of q.options) {
                                        if (opt !== col) nextOverrides[opt] = "";
                                      }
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
                );
              })()}

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Step 3: Final Preview ({previewResult.parsedRows.length} rows •{" "}
                    <span className="text-amber-800">{previewResult.holdCount} on Safety HOLD</span>)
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

        {/* Search & Filterable Lot Table */}
        <section aria-labelledby="lots-table-heading" className="rounded border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="lots-table-heading" className="text-base font-semibold text-slate-900">
              Traceable Inventory Lots ({filteredLots.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="lot-search" className="sr-only">Search inventory lots</label>
              <input
                id="lot-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search item or lot code..."
                className="rounded border border-slate-300 px-3 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
              />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter inventory lots">
            {[
              { id: "all", label: "All Stock" },
              { id: "ambient", label: "Dry (Ambient)" },
              { id: "refrigerated", label: "Refrigerated" },
              { id: "frozen", label: "Frozen" },
              { id: "hold", label: "Safety HOLD" },
              { id: "expiring", label: "Expiring Soon (≤7d)" },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                aria-pressed={activeFilter === pill.id}
                onClick={() => setActiveFilter(pill.id)}
                className={`rounded-full border px-3 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 ${
                  activeFilter === pill.id
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {loading ? (
            <p className="mt-3 text-sm text-slate-600">Loading lots...</p>
          ) : filteredLots.length === 0 ? (
            <p className="mt-3 text-sm text-slate-600">No inventory lots match this filter.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-600">
                    <th scope="col" className="py-2 pr-4">Lot / Item</th>
                    <th scope="col" className="py-2 pr-4">Zone</th>
                    <th scope="col" className="py-2 pr-4">Status</th>
                    <th scope="col" className="py-2 pr-4">On-Hand</th>
                    <th scope="col" className="py-2 pr-4">Available</th>
                    <th scope="col" className="py-2 pr-4">Reserved</th>
                    <th scope="col" className="py-2 pr-4">Cutoff</th>
                    <th scope="col" className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLots.map((lot) => {
                    const expiring =
                      lot.eligibility_status === "eligible" && isExpiringWithinDays(lot.approved_cutoff_at, 7);
                    const canRelease =
                      lot.eligibility_status === "hold" || lot.eligibility_status === "pending_review";
                    return (
                      <tr key={lot.lot_id} className="border-b border-slate-100">
                        <td className="py-2 pr-4">
                          <div className="font-medium text-slate-900">{lot.product_name ?? lot.lot_code}</div>
                          <div className="font-mono text-xs text-slate-500">{lot.lot_code}</div>
                        </td>
                        <td className="py-2 pr-4 text-xs text-slate-600">
                          {ZONE_LABELS[lot.storage_class ?? "ambient"]}
                        </td>
                        <td className="py-2 pr-4">
                          <div className="flex flex-wrap gap-1">
                            <StatusBadge
                              status={lot.eligibility_status === "eligible" ? "available" : lot.eligibility_status}
                            />
                            {lot.reserved > 0 && <StatusBadge status="reserved" />}
                            {expiring && <StatusBadge status="expiring_soon" />}
                          </div>
                        </td>
                        <td className="py-2 pr-4 text-slate-700">
                          {lot.on_hand} {lot.unit ?? ""}
                        </td>
                        <td className="py-2 pr-4 font-semibold">
                          {lot.allocatable} {lot.unit ?? ""}
                        </td>
                        <td className="py-2 pr-4">{lot.reserved}</td>
                        <td className="whitespace-nowrap py-2 pr-4 text-xs text-slate-600">
                          {lot.approved_cutoff_at ? lot.approved_cutoff_at.slice(0, 10) : "Not approved"}
                        </td>
                        <td className="py-2">
                          <div className="flex flex-wrap gap-1.5">
                            {lot.eligibility_status === "eligible" ? (
                              <button
                                type="button"
                                onClick={() => void handleEligibilityChange(lot, "hold")}
                                className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
                              >
                                Place Hold
                              </button>
                            ) : canRelease ? (
                              <button
                                type="button"
                                onClick={() => void handleEligibilityChange(lot, "eligible")}
                                className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-900 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
                              >
                                Release Hold
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => setDiscardTarget(lot)}
                              className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-xs font-medium text-rose-900 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700"
                            >
                              Discard
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
