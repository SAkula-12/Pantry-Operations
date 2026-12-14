"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useState } from "react";

const DEMO_ORG_ID = "10000000-0000-4000-8000-000000000001";

export default function HomePage() {
  const router = useRouter();
  const [orgIdInput, setOrgIdInput] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  const [orgName, setOrgName] = useState("");
  const [timezone, setTimezone] = useState("America/New_York");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleAcceptInvite(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    const resp = await fetch("/api/v1/invitations/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: inviteToken }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      setErrorMsg(data.message ?? "Failed to accept invitation");
      return;
    }
    setStatusMsg(`Joined organization ${data.orgId}`);
    router.push(`/orgs/${data.orgId}/overview`);
  }

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    const resp = await fetch("/api/v1/orgs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: orgName, timezone }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      setErrorMsg(data.message ?? "Failed to create organization (sign in required)");
      return;
    }
    setStatusMsg(`Created organization ${data.orgId}`);
    router.push(`/orgs/${data.orgId}/overview`);
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">PantryOpt</h1>
        <p className="mt-2 text-sm text-slate-600">
          Invite-only nonprofit inventory, shortage diagnostics, and mathematically constrained
          package allocation decision support. Aggregate household counts only — no beneficiary PII.
        </p>

        {errorMsg && (
          <div role="alert" className="mt-4 rounded border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div role="status" className="mt-4 rounded border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
            {statusMsg}
          </div>
        )}

        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <section aria-labelledby="invite-heading" className="rounded border border-slate-200 p-4">
            <h2 id="invite-heading" className="text-base font-semibold text-slate-900">
              Accept Organization Invitation
            </h2>
            <form onSubmit={handleAcceptInvite} className="mt-3 space-y-3">
              <div>
                <label htmlFor="invite-token" className="block text-xs font-medium text-slate-700">
                  Single-use Invitation Token
                </label>
                <input
                  id="invite-token"
                  type="text"
                  required
                  value={inviteToken}
                  onChange={(e) => setInviteToken(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                  placeholder="Paste invitation token"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
              >
                Accept Invitation
              </button>
            </form>
          </section>

          <section aria-labelledby="create-org-heading" className="rounded border border-slate-200 p-4">
            <h2 id="create-org-heading" className="text-base font-semibold text-slate-900">
              Create Organization
            </h2>
            <form onSubmit={handleCreateOrg} className="mt-3 space-y-3">
              <div>
                <label htmlFor="org-name" className="block text-xs font-medium text-slate-700">
                  Organization Name
                </label>
                <input
                  id="org-name"
                  type="text"
                  required
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                  placeholder="e.g. Community Pantry"
                />
              </div>
              <div>
                <label htmlFor="org-tz" className="block text-xs font-medium text-slate-700">
                  IANA Time Zone
                </label>
                <input
                  id="org-tz"
                  type="text"
                  required
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
              >
                Create Organization
              </button>
            </form>
          </section>
        </div>

        <section aria-labelledby="workspace-jump" className="mt-6 rounded border border-slate-200 bg-slate-50 p-4">
          <h2 id="workspace-jump" className="text-sm font-semibold text-slate-900">
            Open Existing Organization or Synthetic Demo
          </h2>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label htmlFor="org-uuid" className="sr-only">
              Organization UUID
            </label>
            <input
              id="org-uuid"
              type="text"
              value={orgIdInput}
              onChange={(e) => setOrgIdInput(e.target.value)}
              placeholder="Organization UUID"
              className="min-w-[260px] flex-1 rounded border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
            />
            <button
              type="button"
              onClick={() => orgIdInput && router.push(`/orgs/${orgIdInput}/overview`)}
              className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
            >
              Open Workspace
            </button>
            <Link
              href={`/orgs/${DEMO_ORG_ID}/overview?demo=1`}
              className="rounded border border-amber-400 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-950 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
            >
              View Synthetic Demo
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
