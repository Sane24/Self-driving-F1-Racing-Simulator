"""Regression comparison: did a change to the planner/controller/physics
make the fleet better or worse, measured over identical seeded scenarios."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

# metric key -> (label, unit, direction, warn_delta, fail_delta)
# direction +1 means higher is better, -1 means lower is better.
METRICS: dict[str, tuple[str, str, int, float, float]] = {
    "completion_rate": ("Completion", "%", +1, 0.01, 0.05),
    "mean_lap_s": ("Mean lap", "s", -1, 0.6, 2.0),
    "best_lap_s": ("Best lap", "s", -1, 0.6, 2.0),
    "off_tracks_per_lap": ("Off-track / lap", "", -1, 0.05, 0.2),
    "contacts_per_100km": ("Contacts / 100 km", "", -1, 0.5, 2.0),
    "line_rms_m": ("Line RMS", "m", -1, 0.05, 0.2),
    "lap_std_s": ("Lap sigma", "s", -1, 0.1, 0.4),
}


@dataclass
class MetricDelta:
    key: str
    label: str
    unit: str
    baseline: float | None
    current: float | None
    delta: float | None
    status: str  # improved | unchanged | warn | fail | n/a


def load_summary(path: Path) -> dict:
    data = json.loads(Path(path).read_text())
    if data.get("schema") != "autodrome.validation/1":
        raise ValueError(f"{path}: not an autodrome.validation/1 summary")
    return data


def compare(baseline: dict, current: dict) -> list[MetricDelta]:
    out: list[MetricDelta] = []
    for key, (label, unit, direction, warn, fail) in METRICS.items():
        b = baseline["metrics"].get(key)
        c = current["metrics"].get(key)
        if key == "completion_rate":
            b = b * 100 if b is not None else None
            c = c * 100 if c is not None else None
        if b is None or c is None:
            out.append(MetricDelta(key, label, unit, b, c, None, "n/a"))
            continue
        delta = c - b
        worse = -direction * delta  # positive when moving in the bad direction
        scale = {"completion_rate": 1, "mean_lap_s": warn, "best_lap_s": warn}
        _ = scale
        if worse > fail:
            status = "fail"
        elif worse > warn:
            status = "warn"
        elif -worse > warn:
            status = "improved"
        else:
            status = "unchanged"
        out.append(MetricDelta(key, label, unit, round(b, 3), round(c, 3), round(delta, 3), status))
    return out


def verdict(deltas: list[MetricDelta]) -> str:
    if any(d.status == "fail" for d in deltas):
        return "FAIL"
    if any(d.status == "warn" for d in deltas):
        return "WARN"
    return "PASS"


def format_table(deltas: list[MetricDelta], baseline_label: str = "BASELINE", current_label: str = "CURRENT") -> str:
    lines = [f"{'':24}{baseline_label:>12}{current_label:>12}{'Δ':>10}   "]
    for d in deltas:
        if d.baseline is None or d.current is None:
            continue
        mark = {"improved": "+", "warn": "!", "fail": "!!", "unchanged": " "}[d.status] if d.status != "n/a" else "?"
        unit = d.unit
        fmt = (lambda v: f"{v:.1f}%") if unit == "%" else (lambda v, unit=unit: f"{v:.2f}{unit}")
        delta_str = f"{d.delta:+.2f}{unit if unit != '%' else '%'}"
        lines.append(f"{d.label:24}{fmt(d.baseline):>12}{fmt(d.current):>12}{delta_str:>10}  {mark}")
    return "\n".join(lines)
