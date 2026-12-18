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

export interface DemoState {
  lots: DemoLot[];
  events: DemoEvent[];
}

const STORAGE_KEY = "pantryopt_demo_state_v1";

function daysFromNowIso(days: number): string {
  return new Date(Date.now() + days * 86400_000).toISOString();
}

export function createInitialDemoState(): DemoState {
  return {
    lots: [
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
        product_name: "Shelf-Stable Milk Carton",
        category: "dairy",
        unit: "bottle",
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
    ],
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
        shortage_coaching: [
          "Short by 4 protein cans for 100% coverage (12 of 15 households covered at 80% fairness).",
          "10 protein cans (PROT-HOLD-10) are currently on Safety HOLD. Inspect & release them on Inventory if safe to distribute.",
        ],
        picks: [],
        packing_guide: [
          {
            cohort_code: "small",
            label: "Small Household (1–3 people)",
            households_requested: 10,
            packages_planned: 8,
            items_per_box: [
              { item: "White Rice 2lb Bag", qty: 1, unit: "bag" },
              { item: "Canned Black Beans", qty: 1, unit: "can" },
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
            ],
          },
        ],
      },
    ],
  };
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
    return JSON.parse(raw) as DemoState;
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

export function isExpiringWithinDays(cutoffIso: string | null, days = 7): boolean {
  if (!cutoffIso) return false;
  const diffMs = new Date(cutoffIso).getTime() - Date.now();
  return diffMs >= 0 && diffMs <= days * 86400_000;
}

export function nextDemoId(prefix: string): string {
  return `${prefix}-${Date.now()}`;
}

export function isoDaysFromNow(days: number): string {
  return daysFromNowIso(days);
}
