"""AUTODROME validation CLI.

    python -m autodrome validate monza --runs 20
    python -m autodrome sweep --tracks monza spa --seeds 20 --agents 6
    python -m autodrome compare baseline.json candidate.json
    python -m autodrome regression baselines/monza --runs 20
    python -m autodrome report run.json
    python -m autodrome track monza
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from .paths import artifacts_dir
from .reports.report import track_report, validation_report
from .scenarios.config import BUILTIN_TRACKS, Scenario
from .scenarios.regression import compare as compare_metrics
from .scenarios.regression import format_table, load_summary
from .scenarios.regression import verdict as regression_verdict
from .scenarios.runner import export_track, run_scenario
from .scenarios.sweeps import run_sweep, save_summary, scenario_grid
from .telemetry.analysis import analyze_run
from .telemetry.loader import load_run
from .tracks.validation import validate_geometry


def _progress(done: int, total: int, sc: Scenario) -> None:
    sys.stderr.write(f"\r  {done:>3} / {total} scenarios   (last: {sc.slug()})        ")
    sys.stderr.flush()
    if done == total:
        sys.stderr.write("\n")


def _stamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")


def cmd_validate(args: argparse.Namespace) -> int:
    seeds = [args.seed + i for i in range(args.runs)]
    scenarios = scenario_grid(
        tracks=[args.track], seeds=seeds, agents=[args.agents],
        starts=[args.start], laps=args.laps, grips=[args.grip],
    )
    out_dir = Path(args.out) if args.out else artifacts_dir() / f"validate-{args.track}-{_stamp()}"
    runs_dir = out_dir / "runs"
    runs_dir.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    result = run_sweep(scenarios, workers=args.workers, keep_runs_dir=runs_dir, progress=_progress)
    wall = time.time() - t0
    track = export_track(args.track)
    text, verdict = validation_report(track.name, result, track.geometry_validation)
    print()
    print(text)
    print(f"\n{len(scenarios)} scenarios in {wall:.1f} s wall ({args.workers} workers)")
    summary = save_summary(result, out_dir / "summary.json")
    from .reports.export import export_summary_csv
    export_summary_csv(result, out_dir / "summary.csv")
    (out_dir / "report.txt").write_text(text + "\n")
    print(f"artifacts: {out_dir}")
    _ = summary
    return 0 if verdict != "FAIL" else 1


def cmd_sweep(args: argparse.Namespace) -> int:
    seeds = [args.seed + i for i in range(args.seeds)]
    scenarios = scenario_grid(
        tracks=args.tracks, seeds=seeds, agents=args.agents,
        grips=args.grips, starts=args.starts, laps=args.laps,
    )
    out_dir = Path(args.out) if args.out else artifacts_dir() / f"sweep-{_stamp()}"
    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"{len(scenarios)} deterministic scenarios "
          f"({len(args.tracks)} tracks x {args.seeds} seeds x {len(args.agents)} agent counts "
          f"x {len(args.grips)} grips x {len(args.starts)} starts)")
    t0 = time.time()
    result = run_sweep(scenarios, workers=args.workers,
                       keep_runs_dir=(out_dir / "runs") if args.keep_runs else None,
                       progress=_progress)
    wall = time.time() - t0
    agg = result.aggregate()
    print()
    print(f"{agg['completed']} / {agg['scenarios']} scenarios complete\n")
    print(f"Completion           {agg['completion_rate'] * 100:.1f}%")
    print(f"Collision run rate   {agg['collision_run_rate'] * 100:.1f}%")
    print(f"Track-limit runs     {agg['off_track_run_rate'] * 100:.1f}%")
    print(f"Contacts / 100 km    {agg['contacts_per_100km']:.2f}")
    if agg.get("mean_lap_s"):
        print(f"Mean lap             {agg['mean_lap_s']:.1f} s")
        print(f"Lap sigma            {agg['lap_std_s']:.2f} s")
    if agg.get("line_rms_m") is not None:
        print(f"Line RMS             {agg['line_rms_m']:.2f} m")
    print(f"\n{len(scenarios)} scenarios in {wall:.1f} s wall")
    save_summary(result, out_dir / "summary.json")
    from .reports.export import export_summary_csv
    export_summary_csv(result, out_dir / "summary.csv")
    print(f"artifacts: {out_dir}")
    return 0


def cmd_compare(args: argparse.Namespace) -> int:
    baseline = load_summary(Path(args.baseline))
    current = load_summary(Path(args.current))
    deltas = compare_metrics(baseline, current)
    print("CONTROL REGRESSION\n")
    print(format_table(deltas))
    v = regression_verdict(deltas)
    print(f"\n{v}")
    return 0 if v != "FAIL" else 1


def cmd_regression(args: argparse.Namespace) -> int:
    base_dir = Path(args.baseline)
    summary_path = base_dir / "summary.json"
    if not summary_path.exists():
        print(f"no summary.json in {base_dir}", file=sys.stderr)
        return 2
    baseline = load_summary(summary_path)
    cfg = baseline["scenarios"]["config"]["scenarios"]
    scenarios = [Scenario(**s) for s in cfg]
    print(f"re-running {len(scenarios)} baseline scenarios against the current simulator...")
    result = run_sweep(scenarios, workers=args.workers, progress=_progress)
    out_dir = artifacts_dir() / f"regression-{_stamp()}"
    current_path = save_summary(result, out_dir / "summary.json")
    current = load_summary(current_path)
    deltas = compare_metrics(baseline, current)
    print("\nCONTROL REGRESSION\n")
    print(format_table(deltas))
    v = regression_verdict(deltas)
    print(f"\n{v}")
    print(f"current summary: {current_path}")
    return 0 if v != "FAIL" else 1


def cmd_report(args: argparse.Namespace) -> int:
    run = load_run(Path(args.run))
    track_id = run.scenario["track"]
    track = export_track(track_id)
    analysis = analyze_run(run, track)
    out_dir = Path(args.out) if args.out else artifacts_dir() / f"report-{Path(args.run).stem}"
    from .reports.export import export_run_report
    out = export_run_report(run, track, out_dir, analysis, car_id=args.agent)
    print(json.dumps({k: analysis[k] for k in (
        "seed", "completed", "laps_total", "mean_lap_s", "best_lap_s", "line_rms_m", "contacts_per_100km",
    )}, indent=1))
    print(f"report: {out}")
    return 0


def cmd_track(args: argparse.Namespace) -> int:
    track = export_track(args.track)
    gates, verdict = validate_geometry(track)
    print(track_report(track, gates, verdict))
    ts_verdict = track.geometry_verdict
    if ts_verdict != verdict:
        print(f"\nNOTE: TypeScript validator says {ts_verdict.upper()}, Python says {verdict.upper()};"
              " implementations disagree, investigate.")
    return 0 if verdict != "fail" else 1


def cmd_run(args: argparse.Namespace) -> int:
    sc = Scenario(track=args.track, agents=args.agents, seed=args.seed, laps=args.laps,
                  start=args.start, grip=args.grip)
    out = Path(args.out) if args.out else artifacts_dir() / f"{sc.slug()}.run.json"
    run = run_scenario(sc, out)
    track = export_track(args.track)
    analysis = analyze_run(run, track)
    print(json.dumps({k: analysis[k] for k in (
        "seed", "completed", "laps_total", "mean_lap_s", "best_lap_s", "line_rms_m",
    )}, indent=1))
    print(f"run: {out}")
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="autodrome", description="AUTODROME offline validation layer")
    sub = p.add_subparsers(dest="cmd", required=True)

    def common(sp: argparse.ArgumentParser) -> None:
        sp.add_argument("--agents", type=int, default=6)
        sp.add_argument("--laps", type=int, default=3)
        sp.add_argument("--seed", type=int, default=42)
        sp.add_argument("--grip", type=float, default=1.0)
        sp.add_argument("--start", choices=["rolling", "grid"], default="rolling")
        sp.add_argument("--workers", type=int, default=4)

    sp = sub.add_parser("validate", help="N seeded runs on one track -> verdict + artifacts")
    sp.add_argument("track", choices=BUILTIN_TRACKS)
    sp.add_argument("--runs", type=int, default=10)
    sp.add_argument("--out", default=None)
    common(sp)
    sp.set_defaults(fn=cmd_validate)

    sp = sub.add_parser("sweep", help="cartesian scenario batch across tracks/seeds/agents/grip")
    sp.add_argument("--tracks", nargs="+", default=["monza"], choices=BUILTIN_TRACKS)
    sp.add_argument("--seeds", type=int, default=10, help="number of consecutive seeds")
    sp.add_argument("--agents", nargs="+", type=int, default=[6])
    sp.add_argument("--grips", nargs="+", type=float, default=[1.0])
    sp.add_argument("--starts", nargs="+", choices=["rolling", "grid"], default=["rolling"])
    sp.add_argument("--laps", type=int, default=3)
    sp.add_argument("--seed", type=int, default=42)
    sp.add_argument("--workers", type=int, default=4)
    sp.add_argument("--keep-runs", action="store_true")
    sp.add_argument("--out", default=None)
    sp.set_defaults(fn=cmd_sweep)

    sp = sub.add_parser("compare", help="regression table between two validation summaries")
    sp.add_argument("baseline")
    sp.add_argument("current")
    sp.set_defaults(fn=cmd_compare)

    sp = sub.add_parser("regression", help="re-run a baseline's scenarios and compare")
    sp.add_argument("baseline", help="directory containing a baseline summary.json")
    sp.add_argument("--workers", type=int, default=4)
    sp.set_defaults(fn=cmd_regression)

    sp = sub.add_parser("report", help="engineering report (plots + html) for one run export")
    sp.add_argument("run")
    sp.add_argument("--agent", type=int, default=None)
    sp.add_argument("--out", default=None)
    sp.set_defaults(fn=cmd_report)

    sp = sub.add_parser("track", help="geometry validation report for a track")
    sp.add_argument("track", choices=BUILTIN_TRACKS)
    sp.set_defaults(fn=cmd_track)

    sp = sub.add_parser("run", help="single deterministic scenario -> run export")
    sp.add_argument("track", choices=BUILTIN_TRACKS)
    sp.add_argument("--out", default=None)
    common(sp)
    sp.set_defaults(fn=cmd_run)

    args = p.parse_args(argv)
    return args.fn(args)
