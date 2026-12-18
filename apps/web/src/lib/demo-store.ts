/**
 * Client-side synthetic demo store persisted in sessionStorage for ?demo=1 mode.
 * Zero real partner or beneficiary PII. Used exclusively for interactive walkthroughs.
 */

export type StorageZone = "ambient" | "refrigerated" | "frozen";

export interface DemoLot {
  lot_id: string;
  lot_code: string;
  product_name: string;
  category: string;
  unit: string;
  storage_class: StorageZone;
  eligibility_status: "eligible" | "hold" | "pending_review" | "discarded";
  approved_cutoff_at: string | null;
  on_hand: number;
  reserved: number;
  allocatable: number;
  revision: number;
  prioritized?: boolean;
}

export interface DemoPickItem {
  lot_id: string;
  lot_code: string;
  product_name: string;
  storage_class: StorageZone;
  approved_cutoff_at: string;
  unit: string;
  reserved_qty: number;
  actual_qty: number;
  pulled?: boolean;
}

export interface DemoCohortPackRule {
  cohort_code: string;
  label: string;
  households_requested: number;
  packages_planned: number;
  items_per_box: Array<{ item: string; qty: number; unit: string }>;
}

export interface DemoEvent {
  id: string;
  event_type: string;
  starts_at: string;
  ends_at: string;
  status: "draft" | "approved" | "completed" | "canceled";
  demand_source: "confirmed" | "manual_estimate" | "forecast";
  revision: number;
  approved_run_id: string | null;
  shortage_coaching: string[];
  picks: DemoPickItem[];
  packing_guide: DemoCohortPackRule[];
  actual_packages_distributed?: number;
}

export interface DemoAuditEntry {
  id: string;
  actor_id: string;
  action: string;
  entity_type: string;
  reason: string | null;
  created_at: string;
}

export interface DemoState {
  lots: DemoLot[];
  events: DemoEvent[];
  auditEvents: DemoAuditEntry[];
}

const STORAGE_KEY = "pantryopt_demo_state_v2";

function daysFromNowIso(days: number): string {
  return new Date(Date.now() + days * 86400_000).toISOString();
}

export function nextDemoId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function isoDaysFromNow(days: number): string {
  return daysFromNowIso(days);
}

export function isExpiringWithinDays(cutoffIso: string | null, days = 7): boolean {
  if (!cutoffIso) return false;
  const diffMs = new Date(cutoffIso).getTime() - Date.now();
  return diffMs >= 0 && diffMs <= days * 86400_000;
}

export function computeDynamicShortageCoaching(
  packingGuide: DemoCohortPackRule[],
  lots: DemoLot[]
): { hasShortage: boolean; lines: string[] } {
  const totalRequested = packingGuide.reduce((s, g) => s + g.households_requested, 0);
  const totalPlanned = packingGuide.reduce((s, g) => s + g.packages_planned, 0);
  const lines: string[] = [];

  if (totalRequested > totalPlanned) {
    const unmet = totalRequested - totalPlanned;
    const pct = totalRequested > 0 ? Math.round((totalPlanned / totalRequested) * 100) : 100;
    lines.push(
      `Plans cover ${totalPlanned} of ${totalRequested} households (${pct}% coverage; ${unmet} household(s) unmet due to limited stock).`
    );
  }

  // Check if any category has held/pending lots that could help
  const heldLots = lots.filter(
    (l) => (l.eligibility_status === "hold" || l.eligibility_status === "pending_review") && l.on_hand > 0
  );
  for (const h of heldLots) {
    lines.push(
      `${h.on_hand} ${h.unit}(s) of ${h.product_name} (${h.lot_code}) are on Safety HOLD / Review. Inspect & release on Inventory if safe to distribute.`
    );
  }

  return { hasShortage: totalRequested > totalPlanned, lines };
}

/**
 * Dynamically computes Section A (FEFO Warehouse Pick List) directly from Section B
 * (Box Packing Cheat Sheet: sum(packages_planned * item.qty)), guaranteeing 100% parity.
 */
export function computePicksFromPackingGuide(
  packingGuide: DemoCohortPackRule[],
  lots: DemoLot[],
  eventEndsAt: string
): { ok: true; picks: DemoPickItem[] } | { ok: false; error: string } {
  const requiredByItem = new Map<string, { item: string; unit: string; totalNeeded: number }>();

  for (const tier of packingGuide) {
    if (tier.packages_planned <= 0) continue;
    for (const rule of tier.items_per_box) {
      const key = `${rule.item}::${rule.unit}`;
      const existing = requiredByItem.get(key) ?? {
        item: rule.item,
        unit: rule.unit,
        totalNeeded: 0,
      };
      existing.totalNeeded += tier.packages_planned * rule.qty;
      requiredByItem.set(key, existing);
    }
  }

  const eventEndMs = new Date(eventEndsAt).getTime();
  const picks: DemoPickItem[] = [];

  for (const req of requiredByItem.values()) {
    if (req.totalNeeded <= 0) continue;
    const candidates = lots
      .filter(
        (l) =>
          l.eligibility_status === "eligible" &&
          l.allocatable > 0 &&
          l.product_name.toLowerCase() === req.item.toLowerCase() &&
          l.unit.toLowerCase() === req.unit.toLowerCase() &&
          l.approved_cutoff_at !== null &&
          new Date(l.approved_cutoff_at).getTime() >= eventEndMs
      )
      .sort((a, b) => {
        if (Boolean(a.prioritized) !== Boolean(b.prioritized)) {
          return a.prioritized ? -1 : 1;
        }
        return (a.approved_cutoff_at ?? "").localeCompare(b.approved_cutoff_at ?? "") ||
          a.lot_id.localeCompare(b.lot_id);
      });

    let remaining = req.totalNeeded;
    for (const lot of candidates) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, lot.allocatable);
      if (take > 0) {
        picks.push({
          lot_id: lot.lot_id,
          lot_code: lot.lot_code,
          product_name: lot.product_name,
          storage_class: lot.storage_class,
          approved_cutoff_at: lot.approved_cutoff_at!,
          unit: lot.unit,
          reserved_qty: take,
          actual_qty: take,
          pulled: false,
        });
        remaining -= take;
      }
    }

    if (remaining > 0) {
      return {
        ok: false,
        error: `Insufficient eligible ${req.item} (${req.unit}): short by ${remaining} ${req.unit}(s) for the current box plan.`,
      };
    }
  }

  return { ok: true, picks };
}

export function createInitialDemoState(): DemoState {
  const lots: DemoLot[] = [
    {
      lot_id: "40000000-0000-4000-8000-000000000001",
      lot_code: "RICE-EARLY-01",
      product_name: "White Rice 2lb Bag",
      category: "grains",
      unit: "bag",
      storage_class: "ambient",
      eligibility_status: "eligible",
      approved_cutoff_at: daysFromNowIso(14),
      on_hand: 12,
      reserved: 0,
      allocatable: 12,
      revision: 1,
    },
    {
      lot_id: "40000000-0000-4000-8000-000000000002",
      lot_code: "RICE-LATE-02",
      product_name: "White Rice 2lb Bag",
      category: "grains",
      unit: "bag",
      storage_class: "ambient",
      eligibility_status: "eligible",
      approved_cutoff_at: daysFromNowIso(35),
      on_hand: 8,
      reserved: 0,
      allocatable: 8,
      revision: 1,
    },
    {
      lot_id: "40000000-0000-4000-8000-000000000003",
      lot_code: "PROT-EARLY-01",
      product_name: "Canned Black Beans",
      category: "protein",
      unit: "can",
      storage_class: "ambient",
      eligibility_status: "eligible",
      approved_cutoff_at: daysFromNowIso(4),
      on_hand: 16,
      reserved: 0,
      allocatable: 16,
      revision: 1,
    },
    {
      lot_id: "40000000-0000-4000-8000-000000000004",
      lot_code: "MILK-COLD-05",
      product_name: "Fresh Milk Half-Gallon",
      category: "dairy",
      unit: "carton",
      storage_class: "refrigerated",
      eligibility_status: "eligible",
      approved_cutoff_at: daysFromNowIso(5),
      on_hand: 14,
      reserved: 0,
      allocatable: 14,
      revision: 1,
    },
    {
      lot_id: "40000000-0000-4000-8000-000000000021",
      lot_code: "PROT-HOLD-10",
      product_name: "Canned Tuna 5oz",
      category: "protein",
      unit: "can",
      storage_class: "ambient",
      eligibility_status: "hold",
      approved_cutoff_at: null,
      on_hand: 10,
      reserved: 0,
      allocatable: 0,
      revision: 1,
    },
  ];

  const packingGuide: DemoCohortPackRule[] = [
    {
      cohort_code: "small",
      label: "Small Household (1–3 people)",
      households_requested: 10,
      packages_planned: 8,
      items_per_box: [
        { item: "White Rice 2lb Bag", qty: 1, unit: "bag" },
        { item: "Canned Black Beans", qty: 1, unit: "can" },
        { item: "Fresh Milk Half-Gallon", qty: 1, unit: "carton" },
      ],
    },
    {
      cohort_code: "large",
      label: "Large Household (4+ people)",
      households_requested: 5,
      packages_planned: 4,
      items_per_box: [
        { item: "White Rice 2lb Bag", qty: 2, unit: "bag" },
        { item: "Canned Black Beans", qty: 2, unit: "can" },
        { item: "Fresh Milk Half-Gallon", qty: 1, unit: "carton" },
      ],
    },
  ];

  const coaching = computeDynamicShortageCoaching(packingGuide, lots);

  return {
    lots,
    events: [
      {
        id: "30000000-0000-4000-8000-000000000001",
        event_type: "Sunday Community Distribution",
        starts_at: daysFromNowIso(2),
        ends_at: daysFromNowIso(2),
        status: "draft",
        demand_source: "confirmed",
        revision: 1,
        approved_run_id: null,
        shortage_coaching: coaching.lines,
        picks: [],
        packing_guide: packingGuide,
      },
    ],
    auditEvents: [
      {
        id: "demo-audit-init",
        actor_id: "demo-director",
        action: "workspace.initialized",
        entity_type: "organization",
        reason: "Synthetic demo baseline loaded (Fixture A + Refrigerated Dairy)",
        created_at: new Date().toISOString(),
      },
    ],
  };
}

export function appendDemoAudit(
  state: DemoState,
  action: string,
  entityType: string,
  reason: string
): DemoAuditEntry[] {
  return [
    {
      id: nextDemoId("audit"),
      actor_id: "demo-coordinator",
      action,
      entity_type: entityType,
      reason,
      created_at: new Date().toISOString(),
    },
    ...(state.auditEvents ?? []),
  ];
}

/**
 * REC-02 Safety Hold / Discard Invalidation: if a lot is held or discarded while reserved,
 * atomically invalidate affected approved events and release their active reservations.
 */
export function applyDemoLotSafetyChange(
  state: DemoState,
  lotId: string,
  newStatus: "eligible" | "hold" | "discarded",
  reason: string
): DemoState {
  let nextLots = state.lots.map((l) => ({ ...l }));
  let nextEvents = state.events.map((e) => ({ ...e }));
  let nextAudit = [...(state.auditEvents ?? [])];

  const target = nextLots.find((l) => l.lot_id === lotId);
  if (!target) return state;

  if (newStatus === "hold" || newStatus === "discarded") {
    const affectedEvents = nextEvents.filter(
      (e) => e.status === "approved" && e.picks.some((p) => p.lot_id === lotId && p.reserved_qty > 0)
    );

    for (const evt of affectedEvents) {
      const releaseByLot = new Map(evt.picks.map((p) => [p.lot_id, p.reserved_qty]));
      nextLots = nextLots.map((l) => {
        const rel = releaseByLot.get(l.lot_id) ?? 0;
        if (rel === 0) return l;
        const nextRes = Math.max(0, l.reserved - rel);
        return {
          ...l,
          reserved: nextRes,
          allocatable: l.eligibility_status === "eligible" ? Math.max(0, l.on_hand - nextRes) : 0,
        };
      });

      nextEvents = nextEvents.map((e) =>
        e.id === evt.id
          ? {
              ...e,
              status: "draft" as const,
              approved_run_id: null,
              picks: [],
              revision: e.revision + 1,
            }
          : e
      );

      nextAudit = [
        {
          id: nextDemoId("audit"),
          actor_id: "demo-coordinator",
          action: "plan.invalidated_by_safety_hold",
          entity_type: "distribution_event",
          reason: `${evt.event_type} reverted to Draft after ${target.lot_code} marked ${newStatus}: ${reason}`,
          created_at: new Date().toISOString(),
        },
        ...nextAudit,
      ];
    }

    nextLots = nextLots.map((l) =>
      l.lot_id === lotId
        ? {
            ...l,
            eligibility_status: newStatus,
            on_hand: newStatus === "discarded" ? 0 : l.on_hand,
            reserved: 0,
            allocatable: 0,
            revision: l.revision + 1,
          }
        : l
    );
  } else {
    // Release hold -> eligible with a valid future cutoff if missing or expired
    const validCutoff =
      target.approved_cutoff_at && new Date(target.approved_cutoff_at).getTime() > Date.now()
        ? target.approved_cutoff_at
        : daysFromNowIso(14);

    nextLots = nextLots.map((l) =>
      l.lot_id === lotId
        ? {
            ...l,
            eligibility_status: "eligible",
            approved_cutoff_at: validCutoff,
            allocatable: Math.max(0, l.on_hand - l.reserved),
            revision: l.revision + 1,
          }
        : l
    );
  }

  nextAudit = [
    {
      id: nextDemoId("audit"),
      actor_id: "demo-coordinator",
      action: newStatus === "discarded" ? "lot.discarded" : "lot.eligibility_changed",
      entity_type: "lot",
      reason: `${target.lot_code} → ${newStatus}: ${reason}`,
      created_at: new Date().toISOString(),
    },
    ...nextAudit,
  ];

  // Refresh dynamic shortage coaching on draft events
  nextEvents = nextEvents.map((e) =>
    e.status === "draft"
      ? { ...e, shortage_coaching: computeDynamicShortageCoaching(e.packing_guide, nextLots).lines }
      : e
  );

  return { lots: nextLots, events: nextEvents, auditEvents: nextAudit };
}

export function loadDemoState(): DemoState {
  if (typeof window === "undefined") {
    return createInitialDemoState();
  }
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const initial = createInitialDemoState();
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
      return initial;
    }
    const parsed = JSON.parse(raw) as DemoState;
    if (!parsed.auditEvents) parsed.auditEvents = [];
    return parsed;
  } catch {
    return createInitialDemoState();
  }
}

export function saveDemoState(state: DemoState): DemoState {
  if (typeof window !== "undefined") {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }
  return state;
}

export function resetDemoState(): DemoState {
  const fresh = createInitialDemoState();
  return saveDemoState(fresh);
}
