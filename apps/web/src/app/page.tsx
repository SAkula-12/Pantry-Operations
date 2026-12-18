"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useEffect, useState } from "react";

const DEMO_ORG_ID = "10000000-0000-4000-8000-000000000001";

const COMMON_TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Phoenix",
  "Pacific/Honolulu",
];

export default function HomePage() {
  const router = useRouter();
  const [workspaceId, setWorkspaceId] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  const [orgName, setOrgName] = useState("");
  const [timezone, setTimezone] = useState("America/New_York");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
        const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (detected) setTimezone(detected);
      } catch {
        // keep default
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleAcceptInvite(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const resp = await fetch("/api/v1/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: inviteToken.trim() }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(data.message ?? "Could not accept invitation. Check that your invite code has not expired.");
        return;
      }
      setStatusMsg(`Welcome! Joined pantry workspace ${data.orgId}.`);
      router.push(`/orgs/${data.orgId}/overview`);
    } catch {
      setErrorMsg("Network error while accepting invitation. Please try again.");
    }
  }

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const resp = await fetch("/api/v1/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: orgName.trim(), timezone }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(data.message ?? "Sign in required to create a live pantry workspace.");
        return;
      }
      setStatusMsg(`Created pantry workspace ${data.orgId}.`);
      router.push(`/orgs/${data.orgId}/overview`);
    } catch {
      setErrorMsg("Network error while creating workspace. Please try again.");
    }
  }

  function handleOpenWorkspace() {
    setErrorMsg(null);
    const trimmed = workspaceId.trim();
    if (!trimmed) {
      setErrorMsg("Please enter a Pantry Workspace ID, or click 'View Synthetic Demo' to explore.");
      return;
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
      setErrorMsg("That does not look like a valid Pantry Workspace ID (UUID format expected).");
      return;
    }
    router.push(`/orgs/${trimmed}/overview`);
  }

  const tzOptions = COMMON_TIMEZONES.includes(timezone)
    ? COMMON_TIMEZONES
    : [timezone, ...COMMON_TIMEZONES];

  return (
    <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">PantryOpt</h1>
        <p className="mt-2 text-sm text-slate-600">
          Simple food pantry inventory, safety hold tracking, and fair box-packing plans for
          coordinators and volunteers. Household counts only — no personal client data.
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

        <section aria-labelledby="workspace-jump" className="mt-6 rounded-lg border border-amber-300 bg-amber-50/60 p-4">
          <h2 id="workspace-jump" className="text-sm font-semibold text-slate-900">
            Open Your Pantry Workspace or Try the Interactive Demo
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Ask your pantry coordinator for your Pantry Workspace ID, or launch the synthetic sandbox to test receiving, planning, pick lists, and reconciliation.
          </p>
          <div className="mt-3 space-y-2">
            <label htmlFor="workspace-id-input" className="block text-xs font-medium text-slate-700">
              Pantry Workspace ID
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                id="workspace-id-input"
                type="text"
                value={workspaceId}
                onChange={(e) => setWorkspaceId(e.target.value)}
                placeholder="e.g. 10000000-0000-4000-8000-000000000001"
                className="min-w-[240px] flex-1 rounded border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
              />
              <button
                type="button"
                onClick={handleOpenWorkspace}
                className="min-h-[40px] rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
              >
                Open Workspace
              </button>
              <Link
                href={`/orgs/${DEMO_ORG_ID}/overview?demo=1`}
                className="inline-flex min-h-[40px] items-center rounded border border-amber-500 bg-amber-100 px-4 py-2 text-sm font-semibold text-amber-950 hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
              >
                View Synthetic Demo
              </Link>
            </div>
          </div>
        </section>

        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <section aria-labelledby="invite-heading" className="rounded border border-slate-200 p-4">
            <h2 id="invite-heading" className="text-base font-semibold text-slate-900">
              Accept Organization Invitation
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Paste the single-use invite code shared by your pantry director.
            </p>
            <form onSubmit={handleAcceptInvite} className="mt-3 space-y-3">
              <div>
                <label htmlFor="invite-token" className="block text-xs font-medium text-slate-700">
                  Invitation Code
                </label>
                <input
                  id="invite-token"
                  type="text"
                  required
                  value={inviteToken}
                  onChange={(e) => setInviteToken(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                  placeholder="Paste invite code"
                />
              </div>
              <button
                type="submit"
                className="min-h-[40px] w-full rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
              >
                Join Pantry
              </button>
            </form>
          </section>

          <section aria-labelledby="create-org-heading" className="rounded border border-slate-200 p-4">
            <h2 id="create-org-heading" className="text-base font-semibold text-slate-900">
              Set Up a New Pantry
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Create an isolated workspace for your food pantry location.
            </p>
            <form onSubmit={handleCreateOrg} className="mt-3 space-y-3">
              <div>
                <label htmlFor="org-name" className="block text-xs font-medium text-slate-700">
                  Pantry Name
                </label>
                <input
                  id="org-name"
                  type="text"
                  required
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                  placeholder="e.g. Grace Community Pantry"
                />
              </div>
              <div>
                <label htmlFor="org-tz" className="block text-xs font-medium text-slate-700">
                  Local Time Zone (auto-detected)
                </label>
                <select
                  id="org-tz"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
                >
                  {tzOptions.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="min-h-[40px] w-full rounded border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700"
              >
                Create Pantry Workspace
              </button>
            </form>
          </section>
        </div>
      </div>
    </main>
  );
}
