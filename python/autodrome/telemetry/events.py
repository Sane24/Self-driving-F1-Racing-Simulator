"""Event stream digest: incidents, overtakes, recoveries per run."""

from __future__ import annotations

import pandas as pd

from .loader import RunData

INCIDENT_TYPES = {"collision", "wall", "offtrack", "reset"}


def digest(run: RunData) -> dict:
    ev = run.events
    by_type = ev["type"].value_counts().to_dict() if not ev.empty else {}
    return {
        "total": int(len(ev)),
        "collisions": int(by_type.get("collision", 0)),
        "walls": int(by_type.get("wall", 0)),
        "offtracks": int(by_type.get("offtrack", 0)),
        "resets": int(by_type.get("reset", 0)),
        "overtakes": int(by_type.get("overtake", 0)),
        "passes": int(by_type.get("pass", 0)),
        "recoveries": int(by_type.get("recovery", 0)),
        "safety": int(by_type.get("safety", 0)),
    }


def incidents(run: RunData) -> pd.DataFrame:
    """Time-ordered incident events (for failure investigation)."""
    ev = run.events
    if ev.empty:
        return ev
    return ev[ev["type"].isin(INCIDENT_TYPES)].sort_values("t").reset_index(drop=True)
