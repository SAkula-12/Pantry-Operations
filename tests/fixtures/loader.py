"""Deterministic loader and structural validator for PantryOpt synthetic fixtures."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

FIXTURES_DIR = Path(__file__).resolve().parent

FIXTURE_FILES: dict[str, str] = {
    "fixture_a": "fixture_a_no_substitutions.json",
    "fixture_b": "fixture_b_shared_supply.json",
    "fixture_c": "fixture_c_safety_hold.json",
    "fixture_d": "fixture_d_hard_floor.json",
    "fixture_e": "fixture_e_concurrency.json",
    "two_tenant_adversarial": "two_tenant_adversarial.json",
}

FORBIDDEN_TERMS = ("wasteopt", "recipient_id", "client_address", "ssn")


def list_fixtures() -> list[str]:
    """Return sorted canonical fixture keys."""
    return sorted(FIXTURE_FILES.keys())


def load_fixture(key: str) -> dict[str, Any]:
    """Load a deterministic synthetic fixture by canonical key."""
    if key not in FIXTURE_FILES:
        available = ", ".join(list_fixtures())
        raise KeyError(f"Unknown fixture '{key}'. Available: {available}")
    path = FIXTURES_DIR / FIXTURE_FILES[key]
    raw = path.read_text(encoding="utf-8")
    lowered = raw.lower()
    for term in FORBIDDEN_TERMS:
        if term in lowered:
            raise ValueError(f"Fixture {path.name} contains forbidden term '{term}'")
    data: dict[str, Any] = json.loads(raw)
    if data.get("synthetic") is not True:
        raise ValueError(f"Fixture {path.name} must explicitly set synthetic=true")
    return data
