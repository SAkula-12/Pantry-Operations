"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import React from "react";
import { resetDemoState } from "@/lib/demo-store";

interface AppShellProps {
  orgId: string;
  orgName?: string;
  isSyntheticDemo?: boolean;
  onDemoReset?: () => void;
  children: React.ReactNode;
}

export function AppShell({
  orgId,
  orgName,
  isSyntheticDemo = false,
  onDemoReset,
  children,
}: AppShellProps) {
  const resolvedOrgName = orgName ?? (isSyntheticDemo ? "Synthetic Pantry Alpha" : "Pantry Workspace");
  const pathname = usePathname();
  const navItems = [
    { href: `/orgs/${orgId}/overview`, label: "Overview" },
    { href: `/orgs/${orgId}/inventory`, label: "Inventory" },
    { href: `/orgs/${orgId}/events`, label: "Events & Planner" },
    { href: `/orgs/${orgId}/reports`, label: "Reports & Exports" },
    { href: `/orgs/${orgId}/settings`, label: "Settings & Audit" },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-slate-900 focus:px-3 focus:py-2 focus:text-sm focus:text-white"
      >
        Skip to main content
      </a>

      {isSyntheticDemo && (
        <div
          role="status"
          className="no-print flex flex-wrap items-center justify-center gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-950"
        >
          <span>
            SYNTHETIC DEMO DATA — Interactive sandbox only. No real household or partner records.
          </span>
          <button
            type="button"
            onClick={() => {
              resetDemoState();
              if (onDemoReset) {
                onDemoReset();
              } else {
                window.location.reload();
              }
            }}
            className="rounded border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold text-amber-950 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
          >
            Reset Demo Data
          </button>
        </div>
      )}

      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="text-lg font-bold tracking-tight text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
            >
              PantryOpt
            </Link>
            <span className="text-xs text-slate-500" aria-label="Current organization">
              {resolvedOrgName}
            </span>
          </div>

          <nav aria-label="Primary" className="flex flex-wrap gap-1">
            {navItems.map((item) => {
              const active = pathname === item.href;
              const targetHref = isSyntheticDemo ? `${item.href}?demo=1` : item.href;
              return (
                <Link
                  key={item.href}
                  href={targetHref}
                  aria-current={active ? "page" : undefined}
                  className={`rounded px-3 py-1.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 ${
                    active
                      ? "bg-slate-900 text-white"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {children}
      </main>
    </div>
  );
}
