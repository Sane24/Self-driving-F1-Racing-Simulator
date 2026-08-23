"""Shared fixtures: a synthetic circular track and synthetic telemetry."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from autodrome.telemetry.loader import RunData
from autodrome.tracks.model import TrackData


@pytest.fixture
def circle_track() -> TrackData:
    """A closed circle, radius 200 m: every geometric quantity is known."""
    r = 200.0
    n = 640
    theta = np.linspace(0, 2 * np.pi, n, endpoint=False)
    length = 2 * np.pi * r
    s = theta * r
    return TrackData(
        id="circle", name="Circle", length=length, ds=length / n, walls=False,
        reference_lap=None,
        s=s, x=r * np.cos(theta), z=r * np.sin(theta),
        elev=np.zeros(n), bank=np.zeros(n),
        kappa=np.full(n, 1.0 / r),
        wl=np.full(n, 6.0), wr=np.full(n, 6.0),
        rl_offset=np.zeros(n), rl_kappa=np.full(n, 1.0 / r),
        v_profile=np.full(n, 50.0), ideal_lap=length / 50.0,
        checkpoints=list(np.linspace(60, length - 60, 19)),
        sectors=[0.0, length / 3, 2 * length / 3],
    )


def make_run(track: TrackData, laps: int = 3, hz: float = 20.0, speed: float = 50.0,
             d_offset: float = 0.0) -> RunData:
    """Synthetic single-car run driving the racing line at constant speed."""
    total_t = laps * track.length / speed
    t = np.arange(0, total_t, 1.0 / hz)
    s = np.mod(speed * t, track.length)
    df = pd.DataFrame({
        "t": t, "car_id": 0,
        "x": np.interp(s, track.s, track.x), "z": np.interp(s, track.s, track.z),
        "yaw": 0.0, "yaw_rate": 0.0, "speed": speed,
        "track_s": s, "track_d": d_offset,
        "steer": 0.05 * np.sin(t), "throttle": 0.8, "brake": 0.0,
        "target_speed": speed, "path_curvature": 1.0 / 200.0,
        "surface": "tarmac", "planning_state": "race",
        "nearest_gap": np.nan, "ttc": np.nan, "off_track": 0,
    })
    return RunData(
        scenario={"track": track.id, "agents": 1, "seed": 1, "laps": laps, "start": "rolling",
                  "grip": 1, "difficulty": 0.7, "aggression": 1},
        track={"id": track.id, "name": track.name, "length": track.length},
        result={"simTimeS": total_t, "wallMs": 100, "completed": True, "realtimeFactor": 100},
        events=pd.DataFrame(columns=["t", "type", "text", "carId", "otherId"]),
        agents=[{"id": 0, "short": "T00", "skill": 0.9, "laps": [], "metrics": None}],
        telemetry=df,
    )
