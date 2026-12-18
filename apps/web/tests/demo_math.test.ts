import assert from "node:assert/strict";
import test from "node:test";
import {
  applyDemoLotSafetyChange,
  computePicksFromPackingGuide,
  createInitialDemoState,
} from "../src/lib/demo-store.ts";

test("computePicksFromPackingGuide matches Section B totals 100% and splits Rice FEFO", () => {
  const state = createInitialDemoState();
  const evt = state.events[0];
  const res = computePicksFromPackingGuide(evt.packing_guide, state.lots, evt.ends_at);
  assert.equal(res.ok, true);
  if (!res.ok) return;

  const byItemUnit = new Map<string, number>();
  for (const p of res.picks) {
    const key = `${p.product_name}::${p.unit}`;
    byItemUnit.set(key, (byItemUnit.get(key) ?? 0) + p.reserved_qty);
  }

  // 8 small + 4 large: 16 bag rice (12 early + 4 late), 16 can beans, 12 carton milk
  assert.equal(byItemUnit.get("White Rice 2lb Bag::bag"), 16);
  assert.equal(byItemUnit.get("Canned Black Beans::can"), 16);
  assert.equal(byItemUnit.get("Fresh Milk Half-Gallon::carton"), 12);

  const riceEarly = res.picks.find((p) => p.lot_code === "RICE-EARLY-01");
  const riceLate = res.picks.find((p) => p.lot_code === "RICE-LATE-02");
  assert.equal(riceEarly?.reserved_qty, 12);
  assert.equal(riceLate?.reserved_qty, 4);
});

test("applyDemoLotSafetyChange invalidates approved event when reserved lot is put on hold", () => {
  const state = createInitialDemoState();
  const evt = state.events[0];
  const pickRes = computePicksFromPackingGuide(evt.packing_guide, state.lots, evt.ends_at);
  assert.equal(pickRes.ok, true);
  if (!pickRes.ok) return;

  const approvedState = {
    ...state,
    lots: state.lots.map((l) => {
      const used = pickRes.picks
        .filter((p) => p.lot_id === l.lot_id)
        .reduce((s, p) => s + p.reserved_qty, 0);
      return { ...l, reserved: used, allocatable: Math.max(0, l.on_hand - used) };
    }),
    events: state.events.map((e) => ({
      ...e,
      status: "approved" as const,
      approved_run_id: "run-1",
      picks: pickRes.picks,
    })),
  };

  // Hold PROT-EARLY-01 -> must invalidate approved event and release all reservations
  const afterHold = applyDemoLotSafetyChange(
    approvedState,
    "40000000-0000-4000-8000-000000000003",
    "hold",
    "Damaged seal"
  );
  assert.equal(afterHold.events[0].status, "draft");
  assert.equal(afterHold.events[0].picks.length, 0);
  for (const lot of afterHold.lots) {
    assert.equal(lot.reserved, 0);
  }
  assert.ok(afterHold.auditEvents.some((a) => a.action === "plan.invalidated_by_safety_hold"));
});
