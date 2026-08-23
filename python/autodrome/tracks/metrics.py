"""Descriptive statistics for a track model (report tables, sparklines)."""

from __future__ import annotations

import numpy as np

from .model import TrackData


def summary(track: TrackData) -> dict:
    v = track.v_profile
    return {
        "id": track.id,
        "name": track.name,
        "length_m": round(track.length, 1),
        "corners": len(track.corners),
        "min_radius_m": round(float(1.0 / max(np.max(np.abs(track.kappa)), 1e-9)), 1),
        "width_m": [round(float(np.min(track.wl + track.wr)), 1), round(float(np.max(track.wl + track.wr)), 1)],
        "elevation_span_m": round(float(np.max(track.elev) - np.min(track.elev)), 1),
        "v_min_kmh": round(float(np.min(v) * 3.6), 0),
        "v_max_kmh": round(float(np.max(v) * 3.6), 0),
        "ideal_lap_s": round(track.ideal_lap, 2),
        "reference_lap_s": track.reference_lap,
        "braking_zones": len(track.braking_zones),
        "apexes": len(track.apexes),
        "geometry_verdict": track.geometry_verdict,
    }
