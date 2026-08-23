"""Telemetry analytics: lap segmentation, tracking error, braking points,
apex speeds, TTC, control quality. Everything derives from recorded rows."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from ..tracks.model import TrackData
from .loader import RunData


@dataclass
class Lap:
    car_id: int
    index: int  # 1-based within this car's run
    t_start: float
    t_end: float
    time_s: float


def segment_laps(run: RunData, car_id: int) -> list[Lap]:
    """Split one car's telemetry into laps at track_s wrap points."""
    df = run.car(car_id)
    if len(df) < 10:
        return []
    s = df["track_s"].to_numpy()
    t = df["t"].to_numpy()
    length = run.track_length
    wraps = np.where(np.diff(s) < -length / 2)[0]
    laps: list[Lap] = []
    for k in range(len(wraps) - 1):
        t0, t1 = float(t[wraps[k] + 1]), float(t[wraps[k + 1] + 1])
        laps.append(Lap(car_id, k + 1, t0, t1, t1 - t0))
    return laps


def lap_times(run: RunData) -> pd.DataFrame:
    rows = []
    for cid in run.car_ids():
        for lap in segment_laps(run, cid):
            rows.append({"car_id": cid, "lap": lap.index, "time_s": round(lap.time_s, 3)})
    return pd.DataFrame(rows, columns=["car_id", "lap", "time_s"])


def line_rms(run: RunData, track: TrackData, car_id: int | None = None) -> float:
    """RMS deviation from the optimized racing line, meters (on-track rows only)."""
    df = run.telemetry if car_id is None else run.car(car_id)
    df = df[(df["off_track"] == 0) & (df["speed"] > 8)]
    if df.empty:
        return float("nan")
    dev = df["track_d"].to_numpy() - track.offset_at(df["track_s"].to_numpy())
    return float(np.sqrt(np.mean(dev**2)))


def braking_points(run: RunData, track: TrackData, car_id: int, threshold: float = 0.4) -> pd.DataFrame:
    """Where braking actually began before each braking zone vs the ideal point.

    delta_m > 0 means the agent braked LATER than the profile's zone start.
    """
    df = run.car(car_id)
    s = df["track_s"].to_numpy()
    brake = df["brake"].to_numpy()
    length = run.track_length
    rows = []
    onsets = np.where((brake[1:] >= threshold) & (brake[:-1] < threshold))[0] + 1
    for zone in track.braking_zones:
        z0 = float(zone["sStart"]) % length
        best = None
        for i in onsets:
            d = (s[i] - z0 + length / 2) % length - length / 2  # signed wrap distance
            if -140 <= d <= 60 and (best is None or abs(d) < abs(best)):
                best = d
        if best is not None:
            rows.append({
                "corner": zone.get("cornerName", ""),
                "zone_start_m": round(z0, 1),
                "delta_m": round(float(best), 1),
            })
    return pd.DataFrame(rows, columns=["corner", "zone_start_m", "delta_m"])


def apex_speed_ratio(run: RunData, track: TrackData, car_id: int) -> float | None:
    """Mean(actual apex speed / profile apex speed) over slow apexes."""
    df = run.car(car_id)
    s = df["track_s"].to_numpy()
    v = df["speed"].to_numpy()
    length = run.track_length
    ratios = []
    for apex in track.apexes:
        if apex["v"] >= 80:
            continue  # flat-out kinks are not meaningful apexes
        d = np.abs((s - float(apex["s"]) + length / 2) % length - length / 2)
        near = v[d < 12]
        if near.size:
            ratios.append(float(np.min(near)) / float(apex["v"]))
    return float(np.mean(ratios)) if ratios else None


def min_ttc(run: RunData, car_id: int | None = None) -> float | None:
    df = run.telemetry if car_id is None else run.car(car_id)
    ttc = df["ttc"].dropna()
    return float(ttc.min()) if len(ttc) else None


def control_quality(run: RunData, car_id: int) -> dict:
    """Saturation, throttle/brake overlap, steering oscillation."""
    df = run.car(car_id)
    if df.empty:
        return {}
    steer = df["steer"].to_numpy()
    thr = df["throttle"].to_numpy()
    brk = df["brake"].to_numpy()
    dt = float(np.median(np.diff(df["t"].to_numpy()))) or 0.05
    dsteer = np.diff(steer)
    sign_changes = np.sum(np.abs(np.diff(np.sign(dsteer[np.abs(dsteer) > 1e-4]))) > 0)
    duration = max(1e-6, float(df["t"].iloc[-1] - df["t"].iloc[0]))
    return {
        "steer_saturation_pct": round(float(np.mean(np.abs(steer) > 0.38)) * 100, 2),
        "throttle_full_pct": round(float(np.mean(thr > 0.95)) * 100, 1),
        "brake_active_pct": round(float(np.mean(brk > 0.05)) * 100, 1),
        "throttle_brake_overlap_pct": round(float(np.mean((thr > 0.1) & (brk > 0.1))) * 100, 2),
        "steer_reversals_per_s": round(float(sign_changes) / duration, 2),
        "sample_dt_s": round(dt, 4),
    }
