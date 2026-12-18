import React from "react";

const VARIANT_CLASSES: Record<string, string> = {
  eligible: "bg-emerald-100 text-emerald-900 border-emerald-300",
  available: "bg-emerald-100 text-emerald-900 border-emerald-300",
  approved: "bg-emerald-100 text-emerald-900 border-emerald-300",
  completed: "bg-sky-100 text-sky-900 border-sky-300",
  reserved: "bg-sky-100 text-sky-900 border-sky-300",
  optimal: "bg-emerald-100 text-emerald-900 border-emerald-300",
  expiring_soon: "bg-orange-100 text-orange-950 border-orange-300",
  hold: "bg-amber-100 text-amber-900 border-amber-300",
  pending_review: "bg-amber-100 text-amber-900 border-amber-300",
  draft: "bg-slate-100 text-slate-800 border-slate-300",
  recalled: "bg-rose-100 text-rose-900 border-rose-300",
  rejected: "bg-rose-100 text-rose-900 border-rose-300",
  discarded: "bg-slate-200 text-slate-700 border-slate-400",
  canceled: "bg-slate-200 text-slate-700 border-slate-400",
  invalidated: "bg-rose-100 text-rose-900 border-rose-300",
  infeasible: "bg-rose-100 text-rose-900 border-rose-300",
};

export function StatusBadge({ status }: { status: string }) {
  const normalized = status.toLowerCase();
  const cls = VARIANT_CLASSES[normalized] ?? "bg-slate-100 text-slate-800 border-slate-300";
  const label = normalized.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium ${cls}`}
    >
      {label}
    </span>
  );
}
