"""Validation artifacts: summary.csv, telemetry.csv, report.html, plots/."""

from __future__ import annotations

import html
import json
from pathlib import Path

import pandas as pd

from ..scenarios.sweeps import SweepResult
from ..telemetry.loader import RunData
from ..tracks.model import TrackData
from . import plots


def export_summary_csv(result: SweepResult, out: Path) -> Path:
    rows = []
    for r in result.runs:
        rows.append({
            "track": r["scenario"]["track"], "seed": r["seed"], "agents": r["scenario"]["agents"],
            "start": r["scenario"]["start"], "grip": r["scenario"]["grip"],
            "completed": r["completed"], "laps": r["laps_total"],
            "mean_lap_s": r["mean_lap_s"], "best_lap_s": r["best_lap_s"],
            "line_rms_m": r["line_rms_m"], "off_tracks": r["events"]["offtracks"],
            "collisions": r["events"]["collisions"], "walls": r["events"]["walls"],
            "resets": r["events"]["resets"], "contacts_per_100km": r["contacts_per_100km"],
        })
    pd.DataFrame(rows).to_csv(out, index=False)
    return out


def export_run_report(run: RunData, track: TrackData, out_dir: Path, analysis: dict, car_id: int | None = None) -> Path:
    """Full per-run engineering report: plots/ + report.html + telemetry.csv."""
    out_dir.mkdir(parents=True, exist_ok=True)
    plots_dir = out_dir / "plots"
    plots_dir.mkdir(exist_ok=True)
    cid = car_id if car_id is not None else run.car_ids()[0]

    made = [
        plots.speed_vs_distance(run, track, cid, plots_dir / "speed.png", lap=2),
        plots.controls_vs_distance(run, track, cid, plots_dir / "controls.png", lap=2),
        plots.lateral_error(run, track, cid, plots_dir / "lateral-error.png", lap=2),
        plots.trajectory_overlay(run, track, plots_dir / "trajectory.png", car_id=cid),
    ]
    run.telemetry.to_csv(out_dir / "telemetry.csv", index=False)
    (out_dir / "analysis.json").write_text(json.dumps(analysis, indent=1))

    imgs = "\n".join(
        f'<figure><img src="plots/{p.name}" alt="{p.stem}"/></figure>' for p in made
    )
    agent_rows = "\n".join(
        "<tr>" + "".join(
            f"<td>{html.escape(str(v))}</td>" for v in (
                a["short"], a["laps_valid"], f"{a['best_s']:.3f}" if a["best_s"] else "--",
                a["off_tracks"], a["collisions"] + a["walls"], a["resets"],
                a["line_rms_m"], f"{a['apex_ratio']:.2f}" if a["apex_ratio"] else "--",
            )
        ) + "</tr>"
        for a in analysis["agents"]
    )
    doc = f"""<!doctype html><html><head><meta charset="utf-8"><title>AUTODROME run report</title>
<style>
body{{font:14px/1.5 -apple-system,system-ui,sans-serif;color:#16181a;background:#faf8f4;margin:2rem auto;max-width:920px;padding:0 1rem}}
h1{{font-size:1.3rem}} h2{{font-size:1rem;margin-top:2rem;border-bottom:1px solid #ddd8ce;padding-bottom:.3rem}}
table{{border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}}
td,th{{padding:4px 10px;border-bottom:1px solid #e7e2d8;text-align:right}} th:first-child,td:first-child{{text-align:left}}
img{{max-width:100%;border:1px solid #e7e2d8}} figure{{margin:1rem 0}}
code{{background:#efece5;padding:1px 5px;border-radius:3px}}
.verdict{{display:inline-block;padding:2px 10px;border-radius:3px;font-weight:700;color:#fff}}
</style></head><body>
<h1>AUTODROME · run report</h1>
<p><code>{html.escape(track.name)}</code> · {analysis['scenario']['agents'] if 'scenario' in analysis else run.scenario['agents']} agents ·
seed {run.seed} · {run.scenario['start']} start · sim {analysis['sim_time_s']} s at {analysis['realtime_factor']}x realtime</p>
<h2>Agents</h2>
<table><tr><th>agent</th><th>laps</th><th>best (s)</th><th>off</th><th>contacts</th><th>resets</th><th>line RMS (m)</th><th>apex ratio</th></tr>
{agent_rows}</table>
<h2>Plots · agent {cid}, lap 2</h2>
{imgs}
</body></html>"""
    out = out_dir / "report.html"
    out.write_text(doc)
    return out
