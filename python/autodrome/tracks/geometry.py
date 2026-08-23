"""Pure geometry computations over a track centerline (numpy)."""

from __future__ import annotations

import numpy as np

from .model import TrackData


def closure_gap(track: TrackData) -> float:
    """Distance between the last and first centerline samples, meters."""
    return float(np.hypot(track.x[0] - track.x[-1], track.z[0] - track.z[-1]))


def spacing_stats(track: TrackData) -> tuple[float, float]:
    """(min, max) distance between consecutive samples, wrap included."""
    dx = np.diff(np.concatenate([track.x, track.x[:1]]))
    dz = np.diff(np.concatenate([track.z, track.z[:1]]))
    d = np.hypot(dx, dz)
    return float(d.min()), float(d.max())


def min_radius(track: TrackData) -> tuple[float, float]:
    """(radius_m, s_at) of the tightest centerline curvature."""
    k = np.abs(track.kappa)
    i = int(np.argmax(k))
    r = 1.0 / k[i] if k[i] > 1e-9 else float("inf")
    return float(r), float(track.s[i])


def curvature_spike(track: TrackData) -> tuple[float, float]:
    """(max |dkappa/ds|, s_at): discontinuities mean kinked source geometry."""
    dk = np.abs(np.diff(np.concatenate([track.kappa, track.kappa[:1]]))) / track.ds
    i = int(np.argmax(dk))
    return float(dk[i]), float(track.s[i])


def min_width(track: TrackData) -> tuple[float, float]:
    w = track.wl + track.wr
    i = int(np.argmin(w))
    return float(w[i]), float(track.s[i])


def corridor_violations(track: TrackData, margin: float = 0.9) -> int:
    """Racing-line samples outside the drivable corridor."""
    over_l = track.rl_offset - (track.wl - margin)
    over_r = -(track.rl_offset + (track.wr - margin))
    return int(np.sum((over_l > 0.01) | (over_r > 0.01)))


def self_intersections(track: TrackData, min_sep_samples: int = 8) -> int:
    """Count centerline chord crossings between arc-distant sections.

    Independent implementation of the TypeScript gate (spatial hash on 2 m
    chords). Isolated hits mean sections of the layout overlap slightly;
    extensive hits mean the loop is not drivable.
    """
    n = track.n
    x, z = track.x, track.z
    cell = 12.0
    buckets: dict[tuple[int, int], list[int]] = {}
    x2 = np.concatenate([x, x[:1]])
    z2 = np.concatenate([z, z[:1]])
    for i in range(n):
        cmin_x = int(np.floor(min(x2[i], x2[i + 1]) / cell))
        cmax_x = int(np.floor(max(x2[i], x2[i + 1]) / cell))
        cmin_z = int(np.floor(min(z2[i], z2[i + 1]) / cell))
        cmax_z = int(np.floor(max(z2[i], z2[i + 1]) / cell))
        for cx in range(cmin_x, cmax_x + 1):
            for cz in range(cmin_z, cmax_z + 1):
                buckets.setdefault((cx, cz), []).append(i)

    def seg_cross(i: int, j: int) -> bool:
        ax, az, bx, bz = x2[i], z2[i], x2[i + 1], z2[i + 1]
        cx, cz, dx, dz = x2[j], z2[j], x2[j + 1], z2[j + 1]

        def cross(ox, oz, px, pz, qx, qz):
            return (px - ox) * (qz - oz) - (pz - oz) * (qx - ox)

        d1 = cross(cx, cz, dx, dz, ax, az)
        d2 = cross(cx, cz, dx, dz, bx, bz)
        d3 = cross(ax, az, bx, bz, cx, cz)
        d4 = cross(ax, az, bx, bz, dx, dz)
        return ((d1 > 0) != (d2 > 0)) and (d1 != 0 and d2 != 0) and ((d3 > 0) != (d4 > 0)) and (d3 != 0 and d4 != 0)

    hits = 0
    seen: set[tuple[int, int]] = set()
    for members in buckets.values():
        for a in range(len(members)):
            for b in range(a + 1, len(members)):
                i, j = members[a], members[b]
                sep = min(abs(i - j), n - abs(i - j))
                if sep < min_sep_samples:
                    continue
                key = (min(i, j), max(i, j))
                if key in seen:
                    continue
                seen.add(key)
                if seg_cross(i, j):
                    hits += 1
    return hits
