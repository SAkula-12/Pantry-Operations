"use client";

import React from "react";

export interface ToastMessage {
  id: string;
  kind: "success" | "error" | "info";
  text: string;
}

export function createToast(kind: ToastMessage["kind"], text: string): ToastMessage {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, kind, text };
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;

  const styles =
    toast.kind === "error"
      ? "border-rose-300 bg-rose-50 text-rose-950"
      : toast.kind === "info"
        ? "border-sky-300 bg-sky-50 text-sky-950"
        : "border-emerald-300 bg-emerald-50 text-emerald-950";

  return (
    <div
      role="status"
      aria-live="polite"
      className={`no-print fixed bottom-4 right-4 z-50 flex max-w-md items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm font-medium shadow-lg ${styles}`}
    >
      <span>{toast.text}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="rounded px-2 py-0.5 text-xs font-semibold hover:bg-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
      >
        Dismiss
      </button>
    </div>
  );
}
