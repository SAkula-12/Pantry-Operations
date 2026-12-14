"""Unit tests for baseline demand forecasting (ML-01, ML-02, T08)."""

from __future__ import annotations

import sys
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ENGINE_ROOT = Path(__file__).resolve().parents[1]
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

from app.forecasting import (  # noqa: E402
    HistoricalDemandRecord,
    generate_demand_forecast,
    round_half_up,
)


class TestForecastingT08(unittest.TestCase):
    """Verify PRD §5.3–5.4 & T08 forecast semantics."""

    def test_prd_5_4_acceptance_fixture_median_93_and_confirmed_override(self) -> None:
        base_date = date(2026, 10, 1)
        counts = [80, 85, 90, 95, 100, 105]
        history = [
            HistoricalDemandRecord(
                event_date=base_date + timedelta(days=7 * i),
                event_type="sunday_delivery",
                cohort_code="small",
                observation_status="complete_arrivals",
                households_arrived=c,
            )
            for i, c in enumerate(counts)
        ]

        # Without confirmed count: trailing median 92.5 -> 93, low_evidence, no interval
        res = generate_demand_forecast(
            event_id="evt-t08-1",
            event_type="sunday_delivery",
            cohort_code="small",
            target_event_date=date(2026, 12, 20),
            history=history,
            as_of=datetime(2026, 12, 13, tzinfo=timezone.utc),
        )
        self.assertEqual(round_half_up(92.5), 93)
        self.assertEqual(res.advisory_expected_count, 93)
        self.assertEqual(res.effective_demand, 93)
        self.assertEqual(res.demand_source, "forecast")
        self.assertEqual(res.evidence_level, "low_evidence")
        self.assertIsNone(res.interval)
        self.assertIn("insufficient history", res.interval_note)

        # With confirmed=100: confirmed overrides forecast, forecast stays secondary
        res_conf = generate_demand_forecast(
            event_id="evt-t08-2",
            event_type="sunday_delivery",
            cohort_code="small",
            target_event_date=date(2026, 12, 20),
            history=history,
            confirmed_count=100,
            as_of=datetime(2026, 12, 13, tzinfo=timezone.utc),
        )
        self.assertEqual(res_conf.effective_demand, 100)
        self.assertEqual(res_conf.demand_source, "confirmed")
        self.assertTrue(res_conf.confirmed_override)
        self.assertEqual(res_conf.advisory_expected_count, 93)

    def test_chronological_split_excludes_future_records_and_other_programs(self) -> None:
        history = [
            HistoricalDemandRecord(
                event_date=date(2026, 11, 1),
                event_type="sunday_delivery",
                cohort_code="small",
                observation_status="complete_arrivals",
                households_arrived=50,
            ),
            # Future event relative to target_event_date -> must be ignored
            HistoricalDemandRecord(
                event_date=date(2026, 12, 27),
                event_type="sunday_delivery",
                cohort_code="small",
                observation_status="complete_arrivals",
                households_arrived=999,
            ),
            # Different event_type -> must not be pooled
            HistoricalDemandRecord(
                event_date=date(2026, 11, 8),
                event_type="thursday_pantry",
                cohort_code="small",
                observation_status="complete_arrivals",
                households_arrived=500,
            ),
        ]
        res = generate_demand_forecast(
            event_id="evt-t08-leak",
            event_type="sunday_delivery",
            cohort_code="small",
            target_event_date=date(2026, 12, 20),
            history=history,
            manual_estimate=45,
        )
        self.assertEqual(res.training_sample_size, 1)
        self.assertEqual(res.evidence_level, "insufficient_history")
        self.assertEqual(res.effective_demand, 45)
        self.assertEqual(res.demand_source, "manual_estimate")

    def test_served_only_proxy_explicitly_labeled_and_never_added_to_arrivals(self) -> None:
        base_date = date(2026, 10, 1)
        history = [
            HistoricalDemandRecord(
                event_date=base_date + timedelta(days=7 * i),
                event_type="sunday_delivery",
                cohort_code="large",
                observation_status="served_only_lower_bound",
                households_served=40 + i,
            )
            for i in range(5)
        ]
        res = generate_demand_forecast(
            event_id="evt-t08-proxy",
            event_type="sunday_delivery",
            cohort_code="large",
            target_event_date=date(2026, 12, 20),
            history=history,
        )
        self.assertEqual(res.demand_proxy_label, "served_only_lower_bound_proxy")
        self.assertTrue(any("lower-bound proxy" in c for c in res.caveats))

    def test_adequate_history_rolling_origin_backtest_and_empirical_interval(self) -> None:
        base_date = date(2026, 1, 1)
        # 16 weekly events -> 12 out-of-sample residuals (>= 10) -> empirical 80% interval produced
        history = [
            HistoricalDemandRecord(
                event_date=base_date + timedelta(days=7 * i),
                event_type="sunday_delivery",
                cohort_code="small",
                observation_status="complete_arrivals",
                households_arrived=100 + (i % 4) * 2,
            )
            for i in range(16)
        ]
        res = generate_demand_forecast(
            event_id="evt-t08-adequate",
            event_type="sunday_delivery",
            cohort_code="small",
            target_event_date=date(2026, 12, 20),
            history=history,
        )
        self.assertEqual(res.evidence_level, "adequate")
        self.assertIsNotNone(res.metrics)
        assert res.metrics is not None
        self.assertEqual(res.metrics.backtest_count, 12)
        self.assertIsNotNone(res.interval)
        assert res.interval is not None
        self.assertLessEqual(res.interval.lower, res.advisory_expected_count)
        self.assertLessEqual(res.advisory_expected_count, res.interval.upper)


if __name__ == "__main__":
    unittest.main()
