"use client";

import { useParams, useSearchParams } from "next/navigation";
import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { StatusBadge } from "@/components/StatusBadge";
import { createInitialDemoState, loadDemoState, resetDemoState } from "@/lib/demo-store";

interface AuditRow {
  id: string;
  actor_id: string;
  action: string;
  entity_type: string;
  reason: string | null;
  created_at: string;
}

export default function SettingsAuditPage() {
  const { orgId } = useParams<{ orgId: string }>();
  const searchParams = useSearchParams();
  const isDemo = searchParams.get("demo") === "1";

  const initialDemo = isDemo ? createInitialDemoState() : null;
  const [auditEvents, setAuditEvents] = useState<AuditRow[]>(
    initialDemo ? initialDemo.auditEvents : []
  );
  const [orgName, setOrgName] = useState(isDemo ? "Synthetic Pantry Alpha" : "Pantry Workspace");
  const [orgTimezone, setOrgTimezone] = useState("America/New_York");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (isDemo) {
      queueMicrotask(() => {
        if (!cancelled) setAuditEvents(loadDemoState().auditEvents);
      });
      return () => {
        cancelled = true;
      };
    }

    Promise.all([
      fetch(`/api/v1/orgs/${orgId}/settings`),
      fetch(`/api/v1/orgs/${orgId}/audit?limit=50`),
    ])
      .then(async ([settingsResp, auditResp]) => {
        if (settingsResp.ok) {
          const s = await settingsResp.json();
          if (!cancelled && s.organization) {
            setOrgName(s.organization.name);
            setOrgTimezone(s.organization.timezone);
          }
        }
        if (!auditResp.ok) {
          throw new Error("Admin role required to view audit log.");
        }
        const d = await auditResp.json();
        if (!cancelled) setAuditEvents(d.auditEvents ?? []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Error");
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, isDemo]);

  return (
    <AppShell
      orgId={orgId}
      orgName={orgName}
      isSyntheticDemo={isDemo}
      onDemoReset={() => {
        const fresh = resetDemoState();
        setAuditEvents(fresh.auditEvents);
      }}
    >
      <div className="space-y-6">
        <h1 className="text-xl font-bold text-slate-900">Settings & Admin Audit Log</h1>

        <section aria-labelledby="policy-settings-heading" className="rounded border border-slate-200 bg-white p-4">
          <h2 id="policy-settings-heading" className="text-base font-semibold text-slate-900">
            Workspace Configuration & Active Safety Policy
          </h2>
          <dl className="mt-3 grid gap-4 text-sm sm:grid-cols-3">
            <div className="rounded border border-slate-100 bg-slate-50 p-3">
              <dt className="text-xs font-medium text-slate-600">Workspace Name</dt>
              <dd className="mt-1 font-semibold text-slate-900">{orgName}</dd>
            </div>
            <div className="rounded border border-slate-100 bg-slate-50 p-3">
              <dt className="text-xs font-medium text-slate-600">Local Time Zone</dt>
              <dd className="mt-1 font-semibold text-slate-900">{orgTimezone}</dd>
            </div>
            <div className="rounded border border-slate-100 bg-slate-50 p-3">
              <dt className="text-xs font-medium text-slate-600">Allocation Policy</dt>
              <dd className="mt-1 flex items-center gap-2 font-semibold text-slate-900">
                <span>Fairness-First Lexicographic</span>
                <StatusBadge status="approved" />
              </dd>
            </div>
          </dl>
        </section>

        {error && (
          <div role="alert" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            {error}
          </div>
        )}

        <section aria-labelledby="audit-heading" className="rounded border border-slate-200 bg-white p-4">
          <h2 id="audit-heading" className="text-base font-semibold text-slate-900">
            Immutable Audit Events ({auditEvents.length})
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
                      <td className="whitespace-nowrap py-2 pr-4 text-xs text-slate-600">
                        {ae.created_at.slice(0, 19).replace("T", " ")}
                      </td>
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
