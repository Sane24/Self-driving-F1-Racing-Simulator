"""Per-run analysis: combines lap, line, event, and control metrics into the
digest consumed by validation summaries and reports."""

from __future__ import annotations

import numpy as np

from ..tracks.model import TrackData
from . import events as ev
from . import metrics as m
from .loader import RunData


def analyze_run(run: RunData, track: TrackData) -> dict:
    laps = m.lap_times(run)
    per_agent = []
    for agent in run.agents:
        cid = agent["id"]
        mt = agent.get("metrics") or {}
        car_laps = laps[laps["car_id"] == cid]["time_s"]
        per_agent.append({
            "id": cid,
            "short": agent.get("short"),
            "skill": agent.get("skill"),
            "laps_valid": int(mt.get("lapsDone", len(car_laps))),
            "best_s": float(mt["best"]) if mt.get("best") else (float(car_laps.min()) if len(car_laps) else None),
            "off_tracks": int(mt.get("offTracks", 0)),
            "collisions": int(mt.get("collisions", 0)),
            "walls": int(mt.get("walls", 0)),
            "resets": int(mt.get("resets", 0)),
            "interventions": int(mt.get("interventions", 0)),
            "overtakes": [int(mt.get("overtakesDone", 0)), int(mt.get("overtakesAttempted", 0))],
            "line_rms_m": round(m.line_rms(run, track, cid), 3),
            "apex_ratio": m.apex_speed_ratio(run, track, cid),
            "min_ttc_s": m.min_ttc(run, cid),
            "control": m.control_quality(run, cid),
        })

    all_times = laps["time_s"].to_numpy() if len(laps) else np.array([])
    lap_target = int(run.scenario.get("laps", 0))
    completed_agents = sum(1 for a in per_agent if a["laps_valid"] >= lap_target)
    digest = ev.digest(run)
    total_km = float(np.sum([a["laps_valid"] for a in per_agent])) * run.track_length / 1000.0
    contacts = digest["collisions"] + digest["walls"]

    return {
        "seed": run.seed,
        "completed": bool(run.result.get("completed", False)),
        "completion_rate": completed_agents / max(1, len(per_agent)),
        "sim_time_s": run.result.get("simTimeS"),
        "wall_ms": run.result.get("wallMs"),
        "realtime_factor": run.result.get("realtimeFactor"),
        "laps_total": int(len(all_times)),
        "mean_lap_s": float(np.mean(all_times)) if all_times.size else None,
        "std_lap_s": float(np.std(all_times)) if all_times.size else None,
        "best_lap_s": float(np.min(all_times)) if all_times.size else None,
        "line_rms_m": round(m.line_rms(run, track), 3),
        "min_ttc_s": m.min_ttc(run),
        "events": digest,
        "contacts_per_100km": round(contacts / max(0.01, total_km) * 100, 2),
        "off_tracks_per_lap": round(digest["offtracks"] / max(1, len(all_times)), 3),
        "agents": per_agent,
    }
