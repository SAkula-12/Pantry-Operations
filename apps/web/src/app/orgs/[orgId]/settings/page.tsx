"use client";

import { useParams, useSearchParams } from "next/navigation";
import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { resetDemoState } from "@/lib/demo-store";

interface AuditRow {
  id: string;
  actor_id: string;
  action: string;
  entity_type: string;
  reason: string | null;
  created_at: string;
}

const DEMO_AUDIT_ROWS: AuditRow[] = [
  {
    id: "demo-audit-1",
    actor_id: "demo-admin",
    action: "lot.received",
    entity_type: "lot",
    reason: "Synthetic baseline fixture loaded",
    created_at: "2026-12-18T00:00:00Z",
  },
];

export default function SettingsAuditPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const searchParams = useSearchParams();
  const isDemo = searchParams.get("demo") === "1";

  const [auditEvents, setAuditEvents] = useState<AuditRow[]>(isDemo ? DEMO_AUDIT_ROWS : []);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isDemo) return;
    fetch(`/api/v1/orgs/${orgId}/audit?limit=50`)
      .then((r) => {
        if (!r.ok) throw new Error("Admin role required to view audit log.");
        return r.json();
      })
      .then((d) => setAuditEvents(d.auditEvents ?? []))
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
        <h1 className="text-xl font-bold text-slate-900">Settings & Admin Audit Log</h1>

        {error && (
          <div role="alert" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            {error}
          </div>
        )}

        <section aria-labelledby="audit-heading" className="rounded border border-slate-200 bg-white p-4">
          <h2 id="audit-heading" className="text-base font-semibold text-slate-900">
            Immutable Audit Events
          </h2>
          {auditEvents.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">No audit records visible.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-600">
                    <th scope="col" className="py-2 pr-4">Timestamp</th>
                    <th scope="col" className="py-2 pr-4">Action</th>
                    <th scope="col" className="py-2 pr-4">Entity</th>
                    <th scope="col" className="py-2 pr-4">Actor</th>
                    <th scope="col" className="py-2">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {auditEvents.map((ae) => (
                    <tr key={ae.id} className="border-b border-slate-100">
                      <td className="py-2 pr-4 text-xs text-slate-600">{ae.created_at}</td>
                      <td className="py-2 pr-4 font-mono text-xs">{ae.action}</td>
                      <td className="py-2 pr-4">{ae.entity_type}</td>
                      <td className="py-2 pr-4 font-mono text-xs">{ae.actor_id}</td>
                      <td className="py-2 text-xs text-slate-600">{ae.reason ?? "—"}</td>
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
