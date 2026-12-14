"""Baseline demand forecasting module for PantryOpt (ML-01, ML-02, T08).

Pure Python, deterministic, chronological rolling-origin evaluation with
explicit insufficient-data fallback and confirmed-demand precedence.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from statistics import median
from typing import Any, Literal

MODEL_VERSION = "baseline-forecast-v0.1.0"

ObservationStatus = Literal[
    "complete_arrivals",
    "confirmed_only",
    "served_only_lower_bound",
    "partial",
]


def round_half_up(value: float | Decimal | int) -> int:
    """Deterministic half-up rounding to a nonnegative integer."""
    dec = Decimal(str(value))
    rounded = int(dec.quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    return max(0, rounded)


@dataclass(frozen=True)
class HistoricalDemandRecord:
    event_date: date
    event_type: str
    cohort_code: str
    observation_status: ObservationStatus
    households_confirmed: int | None = None
    households_arrived: int | None = None
    households_served: int | None = None
    households_unserved_known: int | None = None


@dataclass(frozen=True)
class PredictionInterval:
    nominal_coverage: float
    lower: int
    upper: int
    method: str
    observed_backtest_coverage: float | None
    label: str


@dataclass(frozen=True)
class ForecastMetrics:
    mae: float
    signed_bias: float
    wape: float | None
    backtest_count: int


@dataclass(frozen=True)
class ForecastResult:
    event_id: str
    event_type: str
    cohort_code: str
    as_of: str
    model_version: str
    model_selected: str
    demand_source: Literal["confirmed", "manual_estimate", "forecast", "fallback"]
    effective_demand: int
    advisory_expected_count: int
    confirmed_override: bool
    evidence_level: Literal["insufficient_history", "low_evidence", "adequate"]
    training_sample_size: int
    demand_proxy_label: Literal["observed_arrivals", "served_only_lower_bound_proxy", "none"]
    interval: PredictionInterval | None
    interval_note: str
    metrics: ForecastMetrics | None
    caveats: list[str]
    input_hash: str


def _extract_target(rec: HistoricalDemandRecord) -> tuple[int | None, bool]:
    """Extract comparable demand target without ever adding served to arrivals.

    Returns (target_count, is_served_only_proxy).
    """
    if rec.households_arrived is not None:
        total = rec.households_arrived
        if rec.observation_status == "partial" and rec.households_unserved_known is not None:
            total += rec.households_unserved_known
        return max(0, total), False

    if rec.households_served is not None:
        return max(0, rec.households_served), True

    return None, False


def _trailing_median(series: list[int], window: int = 8) -> float:
    return float(median(series[-window:]))


def _last_observation(series: list[int]) -> float:
    return float(series[-1])


def _rolling_origin_backtest(
    series: list[int],
    seasonal_lag: int | None = None,
) -> tuple[str, ForecastMetrics, list[float]]:
    """Chronological expanding-window backtest; never uses future records."""
    min_train = 4
    candidates: dict[str, list[tuple[int, float]]] = {
        "last_observation": [],
        "trailing_median_8": [],
    }
    if seasonal_lag is not None and len(series) > seasonal_lag + 3:
        candidates["seasonal_naive"] = []

    for t in range(min_train, len(series)):
        train = series[:t]
        actual = series[t]
        candidates["last_observation"].append((actual, _last_observation(train)))
        candidates["trailing_median_8"].append((actual, _trailing_median(train, 8)))
        if "seasonal_naive" in candidates and t >= seasonal_lag:  # type: ignore[operator]
            candidates["seasonal_naive"].append((actual, float(train[-seasonal_lag])))  # type: ignore[operator]

    best_name = "trailing_median_8"
    best_mae = float("inf")
    best_metrics: ForecastMetrics | None = None
    best_residuals: list[float] = []

    # Deterministic tie-break order: trailing_median_8 -> last_observation -> seasonal_naive
    for name in ("trailing_median_8", "last_observation", "seasonal_naive"):
        pairs = candidates.get(name)
        if not pairs:
            continue
        abs_errs = [abs(a - p) for a, p in pairs]
        signed_errs = [a - p for a, p in pairs]
        mae = sum(abs_errs) / len(pairs)
        bias = sum(signed_errs) / len(pairs)
        denom = sum(a for a, _ in pairs)
        wape = (sum(abs_errs) / denom) if denom > 0 else None
        if mae < best_mae - 1e-12:
            best_mae = mae
            best_name = name
            best_metrics = ForecastMetrics(
                mae=round(mae, 4),
                signed_bias=round(bias, 4),
                wape=round(wape, 4) if wape is not None else None,
                backtest_count=len(pairs),
            )
            best_residuals = signed_errs

    assert best_metrics is not None
    return best_name, best_metrics, best_residuals


def _empirical_interval(
    point_estimate: int,
    residuals: list[float],
    nominal: float = 0.80,
) -> PredictionInterval:
    """Compute approximate empirical residual interval when >= 10 residuals exist."""
    sorted_res = sorted(residuals)
    n = len(sorted_res)
    alpha = (1.0 - nominal) / 2.0
    low_idx = max(0, int(alpha * (n - 1)))
    high_idx = min(n - 1, int((1.0 - alpha) * (n - 1)))

    lower = min(point_estimate, max(0, round_half_up(point_estimate + sorted_res[low_idx])))
    upper = max(point_estimate, round_half_up(point_estimate + sorted_res[high_idx]))

    covered = sum(1 for r in residuals if sorted_res[low_idx] <= r <= sorted_res[high_idx])
    obs_cov = round(covered / n, 4)

    return PredictionInterval(
        nominal_coverage=nominal,
        lower=lower,
        upper=upper,
        method="empirical_residual",
        observed_backtest_coverage=obs_cov,
        label="approximate_and_may_be_poorly_calibrated",
    )


def generate_demand_forecast(
    *,
    event_id: str,
    event_type: str,
    cohort_code: str,
    target_event_date: date,
    history: list[HistoricalDemandRecord],
    confirmed_count: int | None = None,
    manual_estimate: int | None = None,
    as_of: datetime | None = None,
    seasonal_lag: int | None = None,
) -> ForecastResult:
    """Generate an advisory demand forecast with confirmed-demand precedence."""
    if confirmed_count is not None and confirmed_count < 0:
        raise ValueError("confirmed_count must be nonnegative")
    if manual_estimate is not None and manual_estimate < 0:
        raise ValueError("manual_estimate must be nonnegative")

    as_of_dt = as_of or datetime.now(timezone.utc)

    # Strict chronological & program-matched filter (no leakage, no unsupported pooling)
    comparable = [
        rec
        for rec in history
        if rec.event_type == event_type
        and rec.cohort_code == cohort_code
        and rec.event_date < target_event_date
    ]
    comparable.sort(key=lambda r: r.event_date)

    series: list[int] = []
    any_arrivals = False
    any_served_proxy = False
    for rec in comparable:
        val, is_proxy = _extract_target(rec)
        if val is None:
            continue
        series.append(val)
        if is_proxy:
            any_served_proxy = True
        else:
            any_arrivals = True

    n = len(series)
    caveats: list[str] = ["Forecasts are advisory and not promises of future attendance."]

    if n == 0:
        proxy_label: Literal["observed_arrivals", "served_only_lower_bound_proxy", "none"] = "none"
    elif any_served_proxy and not any_arrivals:
        proxy_label = "served_only_lower_bound_proxy"
        caveats.append(
            "Served-only historical counts are a lower-bound proxy and not true total demand."
        )
    else:
        proxy_label = "observed_arrivals"

    interval: PredictionInterval | None = None
    interval_note = "insufficient history for a calibrated interval"
    metrics: ForecastMetrics | None = None

    if n <= 3:
        evidence_level: Literal["insufficient_history", "low_evidence", "adequate"] = "insufficient_history"
        model_selected = "fallback_insufficient_history"
        advisory_expected = manual_estimate if manual_estimate is not None else 0
        caveats.append("Fewer than 4 comparable historical events; manual or confirmed count recommended.")
    elif n <= 11:
        evidence_level = "low_evidence"
        model_selected = "trailing_median_8"
        advisory_expected = round_half_up(_trailing_median(series, 8))
        caveats.append("Low historical evidence (4-11 events); calibrated interval unavailable.")
    else:
        evidence_level = "adequate"
        model_selected, metrics, residuals = _rolling_origin_backtest(series, seasonal_lag=seasonal_lag)
        if model_selected == "last_observation":
            advisory_expected = round_half_up(_last_observation(series))
        elif model_selected == "seasonal_naive" and seasonal_lag is not None:
            advisory_expected = round_half_up(series[-seasonal_lag])
        else:
            advisory_expected = round_half_up(_trailing_median(series, 8))

        if len(residuals) >= 10:
            interval = _empirical_interval(advisory_expected, residuals, nominal=0.80)
            interval_note = "approximate empirical 80% residual interval"
        else:
            caveats.append("Fewer than 10 out-of-sample residuals; calibrated interval unavailable.")

    # Confirmed demand always overrides AI forecast (EVT-02, PRD §5.4)
    if confirmed_count is not None:
        effective_demand = confirmed_count
        demand_source: Literal["confirmed", "manual_estimate", "forecast", "fallback"] = "confirmed"
        confirmed_override = True
    elif manual_estimate is not None and n <= 3:
        effective_demand = manual_estimate
        demand_source = "manual_estimate"
        confirmed_override = False
    elif n >= 4:
        effective_demand = advisory_expected
        demand_source = "forecast"
        confirmed_override = False
    else:
        effective_demand = advisory_expected
        demand_source = "fallback"
        confirmed_override = False

    hash_payload = {
        "event_id": event_id,
        "event_type": event_type,
        "cohort_code": cohort_code,
        "target_event_date": target_event_date.isoformat(),
        "confirmed_count": confirmed_count,
        "manual_estimate": manual_estimate,
        "series": series,
    }
    input_hash = hashlib.sha256(json.dumps(hash_payload, sort_keys=True).encode("utf-8")).hexdigest()

    return ForecastResult(
        event_id=event_id,
        event_type=event_type,
        cohort_code=cohort_code,
        as_of=as_of_dt.isoformat(),
        model_version=MODEL_VERSION,
        model_selected=model_selected,
        demand_source=demand_source,
        effective_demand=effective_demand,
        advisory_expected_count=advisory_expected,
        confirmed_override=confirmed_override,
        evidence_level=evidence_level,
        training_sample_size=n,
        demand_proxy_label=proxy_label,
        interval=interval,
        interval_note=interval_note,
        metrics=metrics,
        caveats=caveats,
        input_hash=input_hash,
    )


def forecast_result_to_dict(res: ForecastResult) -> dict[str, Any]:
    """Serialize ForecastResult to JSON-ready dict."""
    return asdict(res)
