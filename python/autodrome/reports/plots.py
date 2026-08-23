"""Engineering plots from run telemetry (matplotlib, Agg backend)."""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402

from ..telemetry.loader import RunData  # noqa: E402
from ..tracks.model import TrackData  # noqa: E402

ACCENT = "#d81a20"
INK = "#16181a"
GRID = "#d8d4cc"


def _style(ax, xlabel: str, ylabel: str, title: str) -> None:
    ax.set_xlabel(xlabel, fontsize=9)
    ax.set_ylabel(ylabel, fontsize=9)
    ax.set_title(title, fontsize=10, loc="left", fontweight="bold")
    ax.grid(True, color=GRID, linewidth=0.6, alpha=0.7)
    for spine in ("top", "right"):
        ax.spines[spine].set_visible(False)
    ax.tick_params(labelsize=8)


def speed_vs_distance(run: RunData, track: TrackData, car_id: int, out: Path, lap: int | None = None) -> Path:
    df = run.car(car_id)
    fig, ax = plt.subplots(figsize=(9, 3.2), dpi=140)
    ax.plot(track.s, track.v_profile * 3.6, color="#2b8fb3", lw=1.1, label="profile (ideal)")
    sel = _select_lap(run, df, lap)
    ax.plot(sel["track_s"], sel["speed"] * 3.6, color=ACCENT, lw=0.9, label="actual")
    if "target_speed" in sel:
        ax.plot(sel["track_s"], sel["target_speed"] * 3.6, color=INK, lw=0.7, alpha=0.5, label="target")
    _style(ax, "track position s (m)", "km/h", f"{track.name} · speed vs distance · agent {car_id}")
    ax.legend(fontsize=8, frameon=False, ncols=3)
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)
    return out


def controls_vs_distance(run: RunData, track: TrackData, car_id: int, out: Path, lap: int | None = None) -> Path:
    df = _select_lap(run, run.car(car_id), lap)
    fig, axes = plt.subplots(3, 1, figsize=(9, 5.4), dpi=140, sharex=True)
    axes[0].plot(df["track_s"], np.degrees(df["steer"]), color=INK, lw=0.8)
    _style(axes[0], "", "steer (deg)", f"{track.name} · control traces · agent {car_id}")
    axes[1].plot(df["track_s"], df["throttle"] * 100, color="#2fae64", lw=0.8)
    _style(axes[1], "", "throttle (%)", "")
    axes[2].plot(df["track_s"], df["brake"] * 100, color=ACCENT, lw=0.8)
    _style(axes[2], "track position s (m)", "brake (%)", "")
    for z in track.braking_zones:
        for ax in axes:
            ax.axvspan(z["sStart"], z["sEnd"], color=ACCENT, alpha=0.05, lw=0)
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)
    return out


def lateral_error(run: RunData, track: TrackData, car_id: int, out: Path, lap: int | None = None) -> Path:
    df = _select_lap(run, run.car(car_id), lap)
    err = df["track_d"].to_numpy() - track.offset_at(df["track_s"].to_numpy())
    fig, ax = plt.subplots(figsize=(9, 2.8), dpi=140)
    ax.axhline(0, color=GRID, lw=1)
    ax.plot(df["track_s"], err, color=INK, lw=0.8)
    _style(ax, "track position s (m)", "meters", f"{track.name} · lateral error vs racing line · agent {car_id}")
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)
    return out


def trajectory_overlay(run: RunData, track: TrackData, out: Path, car_id: int | None = None) -> Path:
    fig, ax = plt.subplots(figsize=(7.5, 7.5), dpi=140)
    # Boundaries.
    nx, nz = _normals(track)
    for sign, w in ((1, track.wl), (-1, track.wr)):
        ax.plot(track.x + sign * nx * w * sign, track.z + sign * nz * w * sign,
                color="#9aa0a8", lw=0.7)
    # Boundaries computed properly: left = +n * wl, right = -n * wr
    ax.plot(track.x + nx * track.wl, track.z + nz * track.wl, color="#8d939b", lw=0.8)
    ax.plot(track.x - nx * track.wr, track.z - nz * track.wr, color="#8d939b", lw=0.8)
    # Racing line colored by speed.
    rx = track.x + nx * track.rl_offset
    rz = track.z + nz * track.rl_offset
    v = track.v_profile * 3.6
    sc = ax.scatter(rx, rz, c=v, cmap="turbo", s=1.2, lw=0)
    fig.colorbar(sc, ax=ax, shrink=0.7, label="racing line target km/h")
    # Actual trajectories.
    ids = [car_id] if car_id is not None else run.car_ids()[:3]
    for cid in ids:
        df = run.car(cid)
        ax.plot(df["x"], df["z"], lw=0.5, alpha=0.8, color=INK,
                label=f"agent {cid} trajectory" if cid == ids[0] else None)
    ax.set_aspect("equal")
    ax.invert_yaxis()  # world +z is south; plot with north up
    ax.set_title(f"{track.name} · centerline corridor, racing line, autonomous trajectory",
                 fontsize=10, loc="left", fontweight="bold")
    ax.axis("off")
    if ids:
        ax.legend(fontsize=8, frameon=False, loc="lower right")
    fig.tight_layout()
    fig.savefig(out)
    plt.close(fig)
    return out


def _normals(track: TrackData) -> tuple[np.ndarray, np.ndarray]:
    dx = np.gradient(track.x)
    dz = np.gradient(track.z)
    ln = np.hypot(dx, dz)
    ln[ln == 0] = 1
    return -dz / ln, dx / ln


def _select_lap(run: RunData, df, lap: int | None):
    if lap is None:
        return df
    from ..telemetry.metrics import segment_laps

    laps = segment_laps(run, int(df["car_id"].iloc[0]))
    for candidate in laps:
        if candidate.index == lap:
            return df[(df["t"] >= candidate.t_start) & (df["t"] < candidate.t_end)]
    return df
