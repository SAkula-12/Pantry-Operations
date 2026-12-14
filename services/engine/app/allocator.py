"""Fairness-first lexicographic package allocation solver for PantryOpt.

Linked Requirements: OPT-01, OPT-02, OPT-03, EVT-03, INV-05
Linked Acceptance Tests: T05 (FEFO), T09 (Fixtures A-D + property invariants)
"""

from __future__ import annotations

import hashlib
import json
import math
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

try:
    from ortools.sat.python import cp_model
    HAS_ORTOOLS = True
except ImportError:  # pragma: no cover - verified in CI with ortools installed
    cp_model = None  # type: ignore[assignment]
    HAS_ORTOOLS = False

SOLVER_VERSION = "ortools-cpsat-lex-v0.1.0"
MAX_LOTS = 2000
MAX_COHORTS = 10
MAX_GROUPS = 20
MAX_VARIABLES = 50000
MAX_SOLVE_SECONDS = 30.0

SolverStatus = Literal[
    "optimal",
    "feasible_not_proven",
    "infeasible",
    "timeout_no_solution",
    "invalid_input",
    "error",
]


@dataclass(frozen=True)
class CohortRequirement:
    amount: int
    canonical_unit: str


@dataclass(frozen=True)
class CohortInput:
    code: str
    demand: int
    minimum_packages: int
    requirements: dict[str, CohortRequirement]


@dataclass(frozen=True)
class LotInput:
    id: str
    lot_code: str
    product_code: str
    category_code: str
    canonical_unit: str
    available: int
    eligibility_status: str
    approved_cutoff_at: datetime | None
    revision: int = 1


@dataclass(frozen=True)
class EligibleMappingInput:
    category_code: str
    group_code: str
    factor_num: int = 1
    factor_den: int = 1
    is_substitution: bool = False
    product_code: str | None = None


@dataclass(frozen=True)
class AllocationRequest:
    org_id: str
    event_id: str
    scenario: str
    demand_source: str
    policy_version: int
    event_ends_at: datetime
    handling_buffer_hours: int
    cohorts: list[CohortInput]
    lots: list[LotInput]
    eligible_mappings: list[EligibleMappingInput]
    time_budget_seconds: float = MAX_SOLVE_SECONDS
    random_seed: int = 42


@dataclass(frozen=True)
class AllocationPick:
    lot_id: str
    lot_code: str
    cohort_code: str
    group_code: str
    quantity_base: int
    mapped_quantity: int
    is_substitution: bool


@dataclass(frozen=True)
class CohortResult:
    code: str
    demand: int
    minimum_packages: int
    allocated: int
    unmet: int
    coverage_bps: int | None


@dataclass(frozen=True)
class GroupSummary:
    group_code: str
    full_demand_required: int
    eligible_supply_note: str
    allocated: int
    shortage: int


@dataclass(frozen=True)
class ExcludedLotSummary:
    lot_id: str
    lot_code: str
    available: int
    canonical_unit: str
    reason: str


@dataclass(frozen=True)
class AllocationResult:
    status: SolverStatus
    approvable: bool
    scenario: str
    demand_source: str
    policy_version: int
    solver_version: str
    input_hash: str
    households_requested: int
    complete_packages: int
    unmet_households: int
    minimum_cohort_coverage_bps: int | None
    cohorts: list[CohortResult]
    picks: list[AllocationPick]
    group_summary: dict[str, GroupSummary]
    excluded_stock: list[ExcludedLotSummary]
    warnings: list[str]
    reason_codes: list[str]
    solve_seconds: float
    validation_errors: list[str] = field(default_factory=list)


def _is_strict_int(val: Any) -> bool:
    return isinstance(val, int) and not isinstance(val, bool)


def _compute_input_hash(req: AllocationRequest) -> str:
    payload = {
        "org_id": req.org_id,
        "event_id": req.event_id,
        "scenario": req.scenario,
        "demand_source": req.demand_source,
        "policy_version": req.policy_version,
        "event_ends_at": req.event_ends_at.isoformat(),
        "handling_buffer_hours": req.handling_buffer_hours,
        "cohorts": [
            {
                "code": c.code,
                "demand": c.demand,
                "minimum_packages": c.minimum_packages,
                "requirements": {
                    g: {"amount": r.amount, "canonical_unit": r.canonical_unit}
                    for g, r in sorted(c.requirements.items())
                },
            }
            for c in sorted(req.cohorts, key=lambda x: x.code)
        ],
        "lots": [
            {
                "id": l.id,
                "lot_code": l.lot_code,
                "available": l.available,
                "eligibility_status": l.eligibility_status,
                "approved_cutoff_at": l.approved_cutoff_at.isoformat() if l.approved_cutoff_at else None,
                "revision": l.revision,
            }
            for l in sorted(req.lots, key=lambda x: x.id)
        ],
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode("utf-8")).hexdigest()


def _validate_request_bounds(req: AllocationRequest) -> list[str]:
    errors: list[str] = []
    if len(req.cohorts) > MAX_COHORTS:
        errors.append(f"Cohort count {len(req.cohorts)} exceeds P0 limit {MAX_COHORTS}")
    if len(req.lots) > MAX_LOTS:
        errors.append(f"Lot count {len(req.lots)} exceeds P0 limit {MAX_LOTS}")

    groups: set[str] = set()
    for c in req.cohorts:
        if not _is_strict_int(c.demand) or c.demand < 0:
            errors.append(f"Cohort '{c.code}' demand must be a nonnegative integer")
        if not _is_strict_int(c.minimum_packages) or c.minimum_packages < 0:
            errors.append(f"Cohort '{c.code}' minimum_packages must be a nonnegative integer")
        if c.minimum_packages > c.demand:
            errors.append(f"Cohort '{c.code}' minimum_packages ({c.minimum_packages}) > demand ({c.demand})")
        for g, r in c.requirements.items():
            groups.add(g)
            if not _is_strict_int(r.amount) or r.amount < 0:
                errors.append(f"Requirement ({c.code}, {g}) amount must be a nonnegative integer")

    if len(groups) > MAX_GROUPS:
        errors.append(f"Requirement group count {len(groups)} exceeds P0 limit {MAX_GROUPS}")

    for l in req.lots:
        if not _is_strict_int(l.available) or l.available < 0:
            errors.append(f"Lot '{l.lot_code}' available must be a nonnegative integer")

    for m in req.eligible_mappings:
        if not _is_strict_int(m.factor_num) or m.factor_num <= 0:
            errors.append(f"Mapping ({m.category_code}->{m.group_code}) factor_num must be positive integer")
        if not _is_strict_int(m.factor_den) or m.factor_den <= 0:
            errors.append(f"Mapping ({m.category_code}->{m.group_code}) factor_den must be positive integer")

    if req.time_budget_seconds <= 0 or req.time_budget_seconds > MAX_SOLVE_SECONDS:
        errors.append(f"time_budget_seconds must be in (0, {MAX_SOLVE_SECONDS}]")
    return errors


def _filter_eligible_lots(
    req: AllocationRequest,
) -> tuple[list[LotInput], list[ExcludedLotSummary]]:
    """Apply safety & cutoff gates (INV-05, Fixture C); sort eligible lots deterministically (FEFO)."""
    cutoff_threshold = req.event_ends_at + timedelta(hours=req.handling_buffer_hours)
    eligible: list[LotInput] = []
    excluded: list[ExcludedLotSummary] = []

    for lot in req.lots:
        if lot.eligibility_status != "eligible":
            excluded.append(
                ExcludedLotSummary(
                    lot_id=lot.id,
                    lot_code=lot.lot_code,
                    available=lot.available,
                    canonical_unit=lot.canonical_unit,
                    reason=lot.eligibility_status,
                )
            )
            continue
        if lot.available <= 0:
            excluded.append(
                ExcludedLotSummary(
                    lot_id=lot.id,
                    lot_code=lot.lot_code,
                    available=lot.available,
                    canonical_unit=lot.canonical_unit,
                    reason="zero_available",
                )
            )
            continue
        if lot.approved_cutoff_at is None:
            excluded.append(
                ExcludedLotSummary(
                    lot_id=lot.id,
                    lot_code=lot.lot_code,
                    available=lot.available,
                    canonical_unit=lot.canonical_unit,
                    reason="missing_cutoff",
                )
            )
            continue
        if lot.approved_cutoff_at < cutoff_threshold:
            excluded.append(
                ExcludedLotSummary(
                    lot_id=lot.id,
                    lot_code=lot.lot_code,
                    available=lot.available,
                    canonical_unit=lot.canonical_unit,
                    reason="expired_cutoff",
                )
            )
            continue
        eligible.append(lot)

    # Deterministic FEFO ordering: earliest approved_cutoff_at, then lot_id
    eligible.sort(key=lambda l: (l.approved_cutoff_at or datetime.max.replace(tzinfo=timezone.utc), l.id))
    return eligible, excluded


def _resolve_mapping(
    lot: LotInput,
    group_code: str,
    mappings: list[EligibleMappingInput],
) -> EligibleMappingInput | None:
    """Find explicit product-level or category-level mapping; prefer exact (non-substitution)."""
    matches = [
        m
        for m in mappings
        if m.group_code == group_code
        and (
            (m.product_code is not None and m.product_code == lot.product_code)
            or (m.product_code is None and m.category_code == lot.category_code)
        )
    ]
    if not matches:
        return None
    matches.sort(key=lambda m: (m.product_code is None, m.is_substitution))
    return matches[0]


def validate_allocation_solution(req: AllocationRequest, result: AllocationResult) -> list[str]:
    """Independent post-solve constraint checker (OPT-01, PRD §6.5).

    Verifies every hard constraint without relying on solver state.
    """
    errors: list[str] = []
    if result.status in ("infeasible", "timeout_no_solution", "invalid_input", "error"):
        if result.approvable:
            errors.append(f"Non-feasible status '{result.status}' cannot be approvable")
        return errors

    eligible_lots, _ = _filter_eligible_lots(req)
    eligible_by_id = {l.id: l for l in eligible_lots}
    cohort_by_code = {c.code: c for c in req.cohorts}

    # 1. Check cohort bounds
    alloc_by_cohort: dict[str, int] = {}
    for cr in result.cohorts:
        if cr.code not in cohort_by_code:
            errors.append(f"Unknown cohort '{cr.code}' in result")
            continue
        c = cohort_by_code[cr.code]
        if not _is_strict_int(cr.allocated) or cr.allocated < 0:
            errors.append(f"Cohort '{c.code}' allocated must be nonnegative integer")
        if cr.allocated > c.demand:
            errors.append(f"Cohort '{c.code}' allocated {cr.allocated} > demand {c.demand}")
        if cr.allocated < c.minimum_packages:
            errors.append(f"Cohort '{c.code}' allocated {cr.allocated} < minimum_packages {c.minimum_packages}")
        alloc_by_cohort[c.code] = cr.allocated

    # 2. Check lot picks: eligible only, nonnegative integer, no over-allocation
    used_by_lot: dict[str, int] = {}
    mapped_by_cg: dict[tuple[str, str], int] = {}
    for pick in result.picks:
        if not _is_strict_int(pick.quantity_base) or pick.quantity_base < 0:
            errors.append(f"Pick lot '{pick.lot_code}' quantity_base must be nonnegative integer")
            continue
        if pick.quantity_base == 0:
            continue
        lot = eligible_by_id.get(pick.lot_id)
        if lot is None:
            errors.append(f"Pick references ineligible or excluded lot '{pick.lot_id}'")
            continue
        mapping = _resolve_mapping(lot, pick.group_code, req.eligible_mappings)
        if mapping is None:
            errors.append(f"Pick references unapproved mapping lot '{lot.lot_code}' -> '{pick.group_code}'")
            continue

        g = math.gcd(mapping.factor_num, mapping.factor_den)
        f_num = mapping.factor_num // g
        f_den = mapping.factor_den // g
        if (pick.quantity_base * f_num) % f_den != 0:
            errors.append(f"Pick quantity {pick.quantity_base} does not convert cleanly by {f_num}/{f_den}")
            continue
        expected_mapped = (pick.quantity_base * f_num) // f_den
        if pick.mapped_quantity != expected_mapped:
            errors.append(f"Pick mapped_quantity {pick.mapped_quantity} != expected {expected_mapped}")

        used_by_lot[lot.id] = used_by_lot.get(lot.id, 0) + pick.quantity_base
        key = (pick.cohort_code, pick.group_code)
        mapped_by_cg[key] = mapped_by_cg.get(key, 0) + pick.mapped_quantity

    for lot_id, used in used_by_lot.items():
        avail = eligible_by_id[lot_id].available
        if used > avail:
            errors.append(f"Lot '{lot_id}' over-allocated: used {used} > available {avail}")

    # 3. Exact package requirement satisfaction
    for c in req.cohorts:
        x_c = alloc_by_cohort.get(c.code, 0)
        for group_code, req_spec in c.requirements.items():
            needed = req_spec.amount * x_c
            got = mapped_by_cg.get((c.code, group_code), 0)
            if got != needed:
                errors.append(
                    f"Requirement mismatch for ({c.code}, {group_code}): got {got}, expected {needed}"
                )

    return errors


def _build_diagnostics(
    req: AllocationRequest,
    eligible_lots: list[LotInput],
    excluded_lots: list[ExcludedLotSummary],
    x_vals: dict[str, int],
    picks: list[AllocationPick],
) -> tuple[dict[str, GroupSummary], list[str]]:
    groups = sorted({g for c in req.cohorts for g in c.requirements})
    allocated_by_group: dict[str, int] = {g: 0 for g in groups}
    for p in picks:
        allocated_by_group[p.group_code] = allocated_by_group.get(p.group_code, 0) + p.mapped_quantity

    group_summary: dict[str, GroupSummary] = {}
    warnings: list[str] = []

    for g in groups:
        full_req = sum(
            c.demand * c.requirements[g].amount for c in req.cohorts if g in c.requirements
        )
        alloc = allocated_by_group.get(g, 0)
        shortage = max(0, full_req - alloc)
        # Identify whether compatible eligible lots are shared with other groups
        compat_lots = [l for l in eligible_lots if _resolve_mapping(l, g, req.eligible_mappings) is not None]
        shared = any(
            sum(1 for og in groups if _resolve_mapping(l, og, req.eligible_mappings) is not None) > 1
            for l in compat_lots
        )
        note = "shared_supply_across_groups" if shared else "dedicated_eligible_supply"
        group_summary[g] = GroupSummary(
            group_code=g,
            full_demand_required=full_req,
            eligible_supply_note=note,
            allocated=alloc,
            shortage=shortage,
        )
        if shortage > 0:
            warnings.append(f"{g.upper()}_SHORTAGE")

    if any(ex.reason in ("hold", "recalled", "rejected") for ex in excluded_lots):
        warnings.append("EXCLUDED_HELD_STOCK")

    return group_summary, warnings


def solve_allocation(req: AllocationRequest) -> AllocationResult:
    """Solve single-event whole-package allocation using 3-stage lexicographic CP-SAT."""
    t0 = time.monotonic()
    input_hash = _compute_input_hash(req)
    bound_errors = _validate_request_bounds(req)
    if bound_errors:
        return AllocationResult(
            status="invalid_input",
            approvable=False,
            scenario=req.scenario,
            demand_source=req.demand_source,
            policy_version=req.policy_version,
            solver_version=SOLVER_VERSION,
            input_hash=input_hash,
            households_requested=0,
            complete_packages=0,
            unmet_households=0,
            minimum_cohort_coverage_bps=None,
            cohorts=[],
            picks=[],
            group_summary={},
            excluded_stock=[],
            warnings=[],
            reason_codes=["INVALID_INPUT"],
            solve_seconds=round(time.monotonic() - t0, 4),
            validation_errors=bound_errors,
        )

    eligible_lots, excluded_lots = _filter_eligible_lots(req)
    total_demand = sum(c.demand for c in req.cohorts)

    # Edge case: zero demand across all cohorts
    if total_demand == 0:
        cohorts_out = [
            CohortResult(code=c.code, demand=0, minimum_packages=0, allocated=0, unmet=0, coverage_bps=None)
            for c in req.cohorts
        ]
        group_summary, warnings = _build_diagnostics(req, eligible_lots, excluded_lots, {}, [])
        return AllocationResult(
            status="optimal",
            approvable=True,
            scenario=req.scenario,
            demand_source=req.demand_source,
            policy_version=req.policy_version,
            solver_version=SOLVER_VERSION,
            input_hash=input_hash,
            households_requested=0,
            complete_packages=0,
            unmet_households=0,
            minimum_cohort_coverage_bps=None,
            cohorts=cohorts_out,
            picks=[],
            group_summary=group_summary,
            excluded_stock=excluded_lots,
            warnings=warnings,
            reason_codes=[],
            solve_seconds=round(time.monotonic() - t0, 4),
        )

    if not HAS_ORTOOLS:  # pragma: no cover
        return AllocationResult(
            status="error",
            approvable=False,
            scenario=req.scenario,
            demand_source=req.demand_source,
            policy_version=req.policy_version,
            solver_version=SOLVER_VERSION,
            input_hash=input_hash,
            households_requested=total_demand,
            complete_packages=0,
            unmet_households=total_demand,
            minimum_cohort_coverage_bps=0,
            cohorts=[],
            picks=[],
            group_summary={},
            excluded_stock=excluded_lots,
            warnings=[],
            reason_codes=["ORTOOLS_NOT_INSTALLED"],
            solve_seconds=round(time.monotonic() - t0, 4),
            validation_errors=["ortools package is required to solve"],
        )

    model = cp_model.CpModel()
    x_vars: dict[str, Any] = {}
    for c in req.cohorts:
        x_vars[c.code] = model.NewIntVar(c.minimum_packages, c.demand, f"x_{c.code}")

    # Sparse pick variables y[lot_idx, cohort_code, group_code]
    y_vars: dict[tuple[int, str, str], Any] = {}
    y_meta: dict[tuple[int, str, str], tuple[LotInput, EligibleMappingInput, int, int]] = {}

    for l_idx, lot in enumerate(eligible_lots):
        for c in req.cohorts:
            for g_code in c.requirements:
                mapping = _resolve_mapping(lot, g_code, req.eligible_mappings)
                if mapping is None:
                    continue
                g = math.gcd(mapping.factor_num, mapping.factor_den)
                f_num = mapping.factor_num // g
                f_den = mapping.factor_den // g
                var = model.NewIntVar(0, lot.available, f"y_{l_idx}_{c.code}_{g_code}")
                key = (l_idx, c.code, g_code)
                y_vars[key] = var
                y_meta[key] = (lot, mapping, f_num, f_den)

    if len(x_vars) + len(y_vars) > MAX_VARIABLES:
        return AllocationResult(
            status="invalid_input",
            approvable=False,
            scenario=req.scenario,
            demand_source=req.demand_source,
            policy_version=req.policy_version,
            solver_version=SOLVER_VERSION,
            input_hash=input_hash,
            households_requested=total_demand,
            complete_packages=0,
            unmet_households=total_demand,
            minimum_cohort_coverage_bps=0,
            cohorts=[],
            picks=[],
            group_summary={},
            excluded_stock=excluded_lots,
            warnings=[],
            reason_codes=["VARIABLE_LIMIT_EXCEEDED"],
            solve_seconds=round(time.monotonic() - t0, 4),
            validation_errors=[f"Sparse variables ({len(x_vars) + len(y_vars)}) exceed cap {MAX_VARIABLES}"],
        )

    # Hard Constraint 3: Lot supply conservation
    for l_idx, lot in enumerate(eligible_lots):
        lot_picks = [var for (li, _, _), var in y_vars.items() if li == l_idx]
        if lot_picks:
            model.Add(sum(lot_picks) <= lot.available)

    # Hard Constraint 4: Exact package requirements per (cohort, group)
    for c in req.cohorts:
        for g_code, req_spec in c.requirements.items():
            relevant = [
                (y_vars[key], y_meta[key][2], y_meta[key][3])
                for key in y_vars
                if key[1] == c.code and key[2] == g_code
            ]
            if not relevant:
                if req_spec.amount > 0:
                    model.Add(x_vars[c.code] == 0)
                continue

            # Clear denominators across all compatible mappings for (c, g)
            lcm_den = 1
            for _, _, f_den in relevant:
                lcm_den = math.lcm(lcm_den, f_den)
            lhs = sum(var * (f_num * (lcm_den // f_den)) for var, f_num, f_den in relevant)
            model.Add(lhs == (req_spec.amount * lcm_den) * x_vars[c.code])

    # Fairness variable z in [0, 10000]
    z_var = model.NewIntVar(0, 10000, "z_min_coverage_bps")
    nonzero_cohorts = [c for c in req.cohorts if c.demand > 0]
    for c in nonzero_cohorts:
        model.Add(10000 * x_vars[c.code] >= z_var * c.demand)

    def _new_solver(budget: float) -> Any:
        s = cp_model.CpSolver()
        s.parameters.max_time_in_seconds = max(0.1, budget)
        s.parameters.num_search_workers = 1
        s.parameters.random_seed = req.random_seed
        return s

    per_stage_budget = req.time_budget_seconds / 3.0

    # Stage 1: Maximize minimum cohort proportional fulfillment z
    model.Maximize(z_var)
    solver1 = _new_solver(per_stage_budget)
    st1 = solver1.Solve(model)

    if st1 == cp_model.INFEASIBLE:
        group_summary, warnings = _build_diagnostics(req, eligible_lots, excluded_lots, {}, [])
        return AllocationResult(
            status="infeasible",
            approvable=False,
            scenario=req.scenario,
            demand_source=req.demand_source,
            policy_version=req.policy_version,
            solver_version=SOLVER_VERSION,
            input_hash=input_hash,
            households_requested=total_demand,
            complete_packages=0,
            unmet_households=total_demand,
            minimum_cohort_coverage_bps=0,
            cohorts=[
                CohortResult(
                    code=c.code,
                    demand=c.demand,
                    minimum_packages=c.minimum_packages,
                    allocated=0,
                    unmet=c.demand,
                    coverage_bps=0 if c.demand > 0 else None,
                )
                for c in req.cohorts
            ],
            picks=[],
            group_summary=group_summary,
            excluded_stock=excluded_lots,
            warnings=warnings,
            reason_codes=["HARD_MINIMUM_FLOOR_UNMET"],
            solve_seconds=round(time.monotonic() - t0, 4),
        )

    if st1 not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return AllocationResult(
            status="timeout_no_solution",
            approvable=False,
            scenario=req.scenario,
            demand_source=req.demand_source,
            policy_version=req.policy_version,
            solver_version=SOLVER_VERSION,
            input_hash=input_hash,
            households_requested=total_demand,
            complete_packages=0,
            unmet_households=total_demand,
            minimum_cohort_coverage_bps=None,
            cohorts=[],
            picks=[],
            group_summary={},
            excluded_stock=excluded_lots,
            warnings=["SOLVER_TIMEOUT"],
            reason_codes=["TIMEOUT_NO_SOLUTION"],
            solve_seconds=round(time.monotonic() - t0, 4),
        )

    active_solver = solver1
    final_status: SolverStatus = "optimal" if st1 == cp_model.OPTIMAL else "feasible_not_proven"

    # Stage 2: Only proceed if Stage 1 proved optimal (PRD §6.5)
    if st1 == cp_model.OPTIMAL:
        z_star = int(solver1.Value(z_var))
        model.Add(z_var == z_star)
        total_pkg_expr = sum(x_vars[c.code] for c in req.cohorts)
        model.Maximize(total_pkg_expr)
        solver2 = _new_solver(per_stage_budget)
        st2 = solver2.Solve(model)
        if st2 in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            active_solver = solver2
        if st2 != cp_model.OPTIMAL:
            final_status = "feasible_not_proven"
        else:
            # Stage 3: FEFO rank + exact mapping preference
            total_star = int(solver2.Value(total_pkg_expr))
            model.Add(total_pkg_expr == total_star)
            fefo_penalty = sum(
                ((l_idx + 1) * 100 + (1 if y_meta[key][1].is_substitution else 0)) * var
                for key, var in y_vars.items()
                for l_idx in (key[0],)
            )
            model.Minimize(fefo_penalty)
            solver3 = _new_solver(per_stage_budget)
            st3 = solver3.Solve(model)
            if st3 in (cp_model.OPTIMAL, cp_model.FEASIBLE):
                active_solver = solver3
            if st3 != cp_model.OPTIMAL:
                final_status = "feasible_not_proven"

    # Extract solution
    x_vals = {c.code: int(active_solver.Value(x_vars[c.code])) for c in req.cohorts}
    picks: list[AllocationPick] = []
    for key in sorted(y_vars.keys()):
        qty_base = int(active_solver.Value(y_vars[key]))
        if qty_base <= 0:
            continue
        lot, mapping, f_num, f_den = y_meta[key]
        picks.append(
            AllocationPick(
                lot_id=lot.id,
                lot_code=lot.lot_code,
                cohort_code=key[1],
                group_code=key[2],
                quantity_base=qty_base,
                mapped_quantity=(qty_base * f_num) // f_den,
                is_substitution=mapping.is_substitution,
            )
        )

    cohorts_out: list[CohortResult] = []
    cov_list: list[int] = []
    for c in req.cohorts:
        alloc = x_vals[c.code]
        cov = (10000 * alloc) // c.demand if c.demand > 0 else None
        if cov is not None:
            cov_list.append(cov)
        cohorts_out.append(
            CohortResult(
                code=c.code,
                demand=c.demand,
                minimum_packages=c.minimum_packages,
                allocated=alloc,
                unmet=c.demand - alloc,
                coverage_bps=cov,
            )
        )

    complete_packages = sum(x_vals.values())
    min_cov_bps = min(cov_list) if cov_list else None
    group_summary, warnings = _build_diagnostics(req, eligible_lots, excluded_lots, x_vals, picks)

    result = AllocationResult(
        status=final_status,
        approvable=True,
        scenario=req.scenario,
        demand_source=req.demand_source,
        policy_version=req.policy_version,
        solver_version=SOLVER_VERSION,
        input_hash=input_hash,
        households_requested=total_demand,
        complete_packages=complete_packages,
        unmet_households=total_demand - complete_packages,
        minimum_cohort_coverage_bps=min_cov_bps,
        cohorts=cohorts_out,
        picks=picks,
        group_summary=group_summary,
        excluded_stock=excluded_lots,
        warnings=warnings,
        reason_codes=[],
        solve_seconds=round(time.monotonic() - t0, 4),
    )

    val_errors = validate_allocation_solution(req, result)
    if val_errors:
        return AllocationResult(
            status="error",
            approvable=False,
            scenario=result.scenario,
            demand_source=result.demand_source,
            policy_version=result.policy_version,
            solver_version=result.solver_version,
            input_hash=result.input_hash,
            households_requested=result.households_requested,
            complete_packages=0,
            unmet_households=result.households_requested,
            minimum_cohort_coverage_bps=0,
            cohorts=result.cohorts,
            picks=[],
            group_summary=result.group_summary,
            excluded_stock=result.excluded_stock,
            warnings=result.warnings,
            reason_codes=["POST_SOLVE_VALIDATION_FAILED"],
            solve_seconds=round(time.monotonic() - t0, 4),
            validation_errors=val_errors,
        )

    return result


def allocation_result_to_dict(res: AllocationResult) -> dict[str, Any]:
    """Serialize AllocationResult to JSON-ready dict."""
    return asdict(res)
