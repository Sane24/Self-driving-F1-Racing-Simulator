"""Run loader: autodrome.run/1 JSON -> pandas DataFrames."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pandas as pd


@dataclass
class RunData:
    """One deterministic simulation run."""

    scenario: dict[str, Any]
    track: dict[str, Any]
    result: dict[str, Any]
    events: pd.DataFrame
    agents: list[dict[str, Any]]
    telemetry: pd.DataFrame
    path: Path | None = field(default=None)

    @property
    def seed(self) -> int:
        return int(self.scenario.get("seed", -1))

    @property
    def track_length(self) -> float:
        return float(self.track["length"])

    def car(self, car_id: int) -> pd.DataFrame:
        """Telemetry for one agent, time-ordered."""
        return self.telemetry[self.telemetry["car_id"] == car_id].reset_index(drop=True)

    def car_ids(self) -> list[int]:
        return sorted(int(c) for c in self.telemetry["car_id"].unique())


def load_run(path: str | Path) -> RunData:
    p = Path(path)
    raw = json.loads(p.read_text())
    if raw.get("schema") != "autodrome.run/1":
        raise ValueError(f"{p}: not an autodrome.run/1 export")

    tel = raw["telemetry"]
    df = pd.DataFrame(tel["rows"], columns=tel["fields"])
    # Decode enumerated columns.
    surfaces = tel.get("surfaces", [])
    states = tel.get("states", [])
    if surfaces:
        df["surface"] = df["surface"].map(lambda i: surfaces[int(i)] if pd.notna(i) and 0 <= int(i) < len(surfaces) else None)
    if states:
        df["planning_state"] = df["planning_state"].map(
            lambda i: states[int(i)] if pd.notna(i) and 0 <= int(i) < len(states) else None
        )
    events = pd.DataFrame(raw.get("events", []))
    if events.empty:
        events = pd.DataFrame(columns=["t", "type", "text", "carId", "otherId"])

    return RunData(
        scenario=raw["scenario"],
        track=raw["track"],
        result=raw["result"],
        events=events,
        agents=raw.get("agents", []),
        telemetry=df,
        path=p,
    )


def telemetry_to_csv(run: RunData, out: str | Path) -> Path:
    out = Path(out)
    run.telemetry.to_csv(out, index=False)
    return out
