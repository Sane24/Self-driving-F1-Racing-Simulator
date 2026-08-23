"""Scenario sweeps: cartesian batches of deterministic runs, in parallel.

Every run records its full configuration alongside its results, so any
failure is reproducible with `npm run sim -- <same args>`.
"""

from __future__ import annotations

import itertools
import json
from collections.abc import Callable, Iterable, Sequence
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from ..telemetry.analysis import analyze_run
from .config import Scenario
from .runner import export_track, run_scenario


@dataclass
class SweepResult:
    config: dict
    runs: list[dict] = field(default_factory=list)  # analyze_run digests
    failures: list[dict] = field(default_factory=list)

    def aggregate(self) -> dict:
        runs = self.runs
        if not runs:
            return {"scenarios": 0}
        mean_laps = [r["mean_lap_s"] for r in runs if r["mean_lap_s"]]
        all_completion = [r["completion_rate"] for r in runs]
        stds = [r["std_lap_s"] for r in runs if r["std_lap_s"] is not None]
        rms = [r["line_rms_m"] for r in runs if r["line_rms_m"] == r["line_rms_m"]]  # NaN-safe
        offtrack_runs = sum(1 for r in runs if r["events"]["offtracks"] > 0)
        collision_runs = sum(1 for r in runs if r["events"]["collisions"] > 0)
        laps_total = sum(r["laps_total"] for r in runs)
        return {
            "scenarios": len(runs),
            "completed": sum(1 for r in runs if r["completed"]),
            "completion_rate": round(float(np.mean(all_completion)), 4),
            "off_track_run_rate": round(offtrack_runs / len(runs), 4),
            "off_tracks_per_lap": round(sum(r["events"]["offtracks"] for r in runs) / max(1, laps_total), 4),
            "collision_run_rate": round(collision_runs / len(runs), 4),
            "contacts_per_100km": round(float(np.mean([r["contacts_per_100km"] for r in runs])), 3),
            "resets": sum(r["events"]["resets"] for r in runs),
            "mean_lap_s": round(float(np.mean(mean_laps)), 3) if mean_laps else None,
            "lap_std_s": round(float(np.mean(stds)), 3) if stds else None,
            "best_lap_s": round(float(np.min([r["best_lap_s"] for r in runs if r["best_lap_s"]])), 3)
            if any(r["best_lap_s"] for r in runs) else None,
            "line_rms_m": round(float(np.mean(rms)), 3) if rms else None,
            "min_ttc_s": round(float(np.min([r["min_ttc_s"] for r in runs if r["min_ttc_s"] is not None])), 2)
            if any(r["min_ttc_s"] is not None for r in runs) else None,
        }


def scenario_grid(
    tracks: Sequence[str],
    seeds: Sequence[int],
    agents: Sequence[int] = (6,),
    grips: Sequence[float] = (1.0,),
    starts: Sequence[str] = ("rolling",),
    laps: int = 3,
    difficulty: float = 0.7,
    aggression: float = 1.0,
) -> list[Scenario]:
    out = []
    for track, seed, n, grip, start in itertools.product(tracks, seeds, agents, grips, starts):
        out.append(Scenario(
            track=track, seed=seed, agents=n, grip=grip, start=start,  # type: ignore[arg-type]
            laps=laps, difficulty=difficulty, aggression=aggression,
        ))
    return out


def run_sweep(
    scenarios: Iterable[Scenario],
    workers: int = 4,
    keep_runs_dir: Path | None = None,
    progress: Callable[[int, int, Scenario], None] | None = None,
) -> SweepResult:
    scenarios = list(scenarios)
    result = SweepResult(config={
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "count": len(scenarios),
        "scenarios": [s.model_dump() for s in scenarios],
    })
    # Warm the track caches serially (avoids N identical exports racing).
    for track in {s.track for s in scenarios}:
        export_track(track)

    done = 0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {}
        for sc in scenarios:
            out = (keep_runs_dir / f"{sc.slug()}.run.json") if keep_runs_dir else None
            futures[pool.submit(run_scenario, sc, out)] = sc
        for fut in as_completed(futures):
            sc = futures[fut]
            done += 1
            try:
                run = fut.result()
                digest = analyze_run(run, export_track(sc.track))
                digest["scenario"] = sc.model_dump()
                digest["artifact"] = str(run.path) if run.path else None
                result.runs.append(digest)
            except Exception as exc:  # noqa: BLE001 - collect, don't crash the sweep
                result.failures.append({"scenario": sc.model_dump(), "error": str(exc)})
            if progress:
                progress(done, len(scenarios), sc)
    result.runs.sort(key=lambda r: (r["scenario"]["track"], r["seed"]))
    return result


def save_summary(result: SweepResult, path: Path) -> Path:
    payload = {
        "schema": "autodrome.validation/1",
        "generated": result.config["generated"],
        "track": ",".join(sorted({r["scenario"]["track"] for r in result.runs})) or "-",
        "scenarios": {
            "count": result.config["count"],
            "config": result.config,
            "seeds": sorted({r["seed"] for r in result.runs}),
        },
        "metrics": result.aggregate(),
        "runs": [
            {k: r[k] for k in (
                "seed", "completed", "completion_rate", "laps_total", "mean_lap_s", "best_lap_s",
                "line_rms_m", "contacts_per_100km", "off_tracks_per_lap", "events", "scenario", "artifact",
            )}
            for r in result.runs
        ],
        "failures": result.failures,
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=1))
    return path
