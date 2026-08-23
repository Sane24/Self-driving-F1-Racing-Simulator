"""Human-readable engineering reports (plain text, terminal-friendly)."""

from __future__ import annotations

from ..scenarios.sweeps import SweepResult
from ..tracks.model import TrackData
from ..tracks.validation import Gate


def fmt_lap(s: float | None) -> str:
    if s is None:
        return "--"
    m = int(s // 60)
    return f"{m}:{s - m * 60:05.2f}"


def validation_report(track_name: str, result: SweepResult, gates: list[dict] | None = None) -> tuple[str, str]:
    """Returns (text, verdict)."""
    agg = result.aggregate()
    n = agg.get("scenarios", 0)
    lines: list[str] = []
    lines.append("AUTODROME VALIDATION")
    lines.append("")
    lines.append(f"Track                {track_name}")
    lines.append(f"Scenarios            {result.config['count']}")
    lines.append(f"Completed            {agg.get('completed', 0)} / {n}")
    if result.failures:
        lines.append(f"Runner failures      {len(result.failures)}")
    lines.append("")
    lines.append(f"Lap completion       {agg['completion_rate'] * 100:.1f}%")
    lines.append(f"Off-track runs       {agg['off_track_run_rate'] * 100:.1f}%")
    lines.append(f"Collision runs       {agg['collision_run_rate'] * 100:.1f}%")
    lines.append(f"Contacts / 100 km    {agg['contacts_per_100km']:.2f}")
    lines.append(f"Resets               {agg['resets']}")
    lines.append("")
    lines.append(f"Best lap             {fmt_lap(agg.get('best_lap_s'))}")
    lines.append(f"Mean lap             {fmt_lap(agg.get('mean_lap_s'))}")
    lines.append(f"Lap sigma            {agg['lap_std_s']:.2f} s" if agg.get("lap_std_s") is not None else "Lap sigma            --")
    lines.append(f"Racing-line RMS      {agg['line_rms_m']:.2f} m" if agg.get("line_rms_m") is not None else "Racing-line RMS      --")
    if agg.get("min_ttc_s") is not None:
        lines.append(f"Minimum TTC          {agg['min_ttc_s']:.2f} s")

    # Verdict gates (computed, never invented).
    checks: list[tuple[str, bool, bool]] = [  # (label, warn_cond, fail_cond)
        ("completion", agg["completion_rate"] < 1.0, agg["completion_rate"] < 0.98),
        ("collisions", agg["collision_run_rate"] > 0, agg["collision_run_rate"] > 0.25),
        ("track limits", agg["off_track_run_rate"] > 0.10, agg["off_track_run_rate"] > 0.5),
        ("resets", agg["resets"] > 0, agg["resets"] > n * 0.2),
        ("consistency", (agg.get("lap_std_s") or 0) > 0.8, (agg.get("lap_std_s") or 0) > 2.5),
    ]
    verdict = "PASS"
    for _, warn_c, fail_c in checks:
        if fail_c:
            verdict = "FAIL"
            break
        if warn_c:
            verdict = "WARN"
    if gates:
        geo_fail = any(g["status"] == "fail" for g in gates)
        geo_warn = any(g["status"] == "warn" for g in gates)
        if geo_fail:
            verdict = "FAIL"
        elif geo_warn and verdict == "PASS":
            verdict = "WARN"

    lines.append("")
    lines.append("RESULT")
    lines.append(verdict)
    return "\n".join(lines), verdict


def track_report(track: TrackData, gates: list[Gate], verdict: str) -> str:
    lines: list[str] = []
    lines.append(track.name.upper())
    lines.append("Track Validation")
    lines.append("")
    lines.append("GEOMETRY")
    lines.append("-" * 34)
    for g in gates:
        lines.append(f"{g.label:24}{g.status.upper():>6}   {g.value}")
    lines.append("")
    lines.append("RACING LINE")
    lines.append("-" * 34)
    import numpy as np
    lines.append(f"{'Peak curvature':24}{np.max(np.abs(track.rl_kappa)) if track.rl_kappa.size else float('nan'):.3f} 1/m")
    lines.append(f"{'Mean |offset|':24}{float(np.mean(np.abs(track.rl_offset))):.2f} m")
    lines.append("")
    lines.append("SPEED PROFILE")
    lines.append("-" * 34)
    lines.append(f"{'Predicted ideal lap':24}{fmt_lap(track.ideal_lap)}")
    if track.reference_lap:
        diff = (track.ideal_lap - track.reference_lap) / track.reference_lap * 100
        lines.append(f"{'Reference':24}~{fmt_lap(track.reference_lap)}")
        lines.append(f"{'Difference':24}{diff:+.1f}%")
    lines.append("")
    lines.append("VERDICT")
    lines.append(verdict.upper())
    return "\n".join(lines)
