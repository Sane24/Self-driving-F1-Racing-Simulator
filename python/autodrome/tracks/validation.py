"""Track geometry validation gates: independent Python mirror of the
TypeScript validator (src/track/validation.ts). Same thresholds, so any
disagreement between the two implementations is itself a red flag."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from . import geometry
from .model import TrackData


@dataclass
class Gate:
    id: str
    label: str
    status: str  # pass | warn | fail
    value: str
    detail: str


def validate_geometry(track: TrackData) -> tuple[list[Gate], str]:
    gates: list[Gate] = []

    gap = geometry.closure_gap(track)
    gates.append(Gate("closure", "Centerline closure", "pass" if gap <= track.ds * 2 else "fail",
                      f"{gap:.2f} m", f"end-to-start gap vs sample spacing {track.ds:.1f} m"))

    dmin, dmax = geometry.spacing_stats(track)
    ratio = dmax / max(dmin, 1e-6)
    gates.append(Gate("spacing", "Sample spacing",
                      "pass" if ratio < 1.6 else "warn" if ratio < 2.5 else "fail",
                      f"{dmin:.2f}-{dmax:.2f} m", "arc-length resampling should be near uniform"))

    hits = geometry.self_intersections(track)
    gates.append(Gate("selfIntersect", "Self-intersection",
                      "pass" if hits == 0 else "warn" if hits <= 4 else "fail",
                      str(hits),
                      "no crossings" if hits == 0 else "isolated section overlaps (simulable; refine geometry)"
                      if hits <= 4 else "extensive crossings: not a drivable closed loop"))

    rmin, at = geometry.min_radius(track)
    gates.append(Gate("minRadius", "Minimum radius",
                      "pass" if rmin >= 7 else "warn" if rmin >= 4.5 else "fail",
                      f"{rmin:.1f} m", f"tightest curvature at s={at:.0f} m"))

    spike, at = geometry.curvature_spike(track)
    gates.append(Gate("kappaCont", "Curvature continuity",
                      "pass" if spike < 0.004 else "warn" if spike < 0.012 else "fail",
                      f"{spike:.4f} 1/m^2", f"max |dk/ds| at s={at:.0f} m"))

    wmin, at = geometry.min_width(track)
    gates.append(Gate("width", "Width constraints",
                      "pass" if wmin >= 7 else "warn" if wmin >= 5 else "fail",
                      f"{wmin:.1f} m", f"narrowest point at s={at:.0f} m; car is 2.0 m wide"))

    gmax = float(np.max(np.abs(np.gradient(track.elev, track.s))))
    gates.append(Gate("grade", "Grade", "pass" if gmax < 0.12 else "warn" if gmax < 0.2 else "fail",
                      f"{gmax * 100:.1f}%", "steepest slope along the centerline"))

    bmax = float(np.max(np.abs(track.bank)))
    gates.append(Gate("banking", "Banking", "pass" if bmax < 0.25 else "warn" if bmax < 0.4 else "fail",
                      f"{np.degrees(bmax):.1f} deg", "maximum banking angle"))

    cps = np.asarray(track.checkpoints)
    ordered = bool(np.all(np.diff(cps) > 0)) and len(cps) >= 10
    gates.append(Gate("checkpoints", "Checkpoint ordering", "pass" if ordered else "fail",
                      str(len(cps)), "monotonic lap-progress gates"))

    viol = geometry.corridor_violations(track)
    gates.append(Gate("corridor", "Racing-line corridor",
                      "pass" if viol == 0 else "warn" if viol < track.n * 0.01 else "fail",
                      str(viol), "racing-line samples outside track limits"))

    if track.reference_lap:
        dev = abs(track.ideal_lap - track.reference_lap) / track.reference_lap
        gates.append(Gate("idealLap", "Speed-profile lap",
                          "pass" if dev < 0.06 else "warn",
                          f"{track.ideal_lap:.1f} s",
                          f"vs real-world reference {track.reference_lap:.1f} s ({dev * 100:.1f}% off; fidelity indicator)"))

    verdict = "fail" if any(g.status == "fail" for g in gates) else \
              "warn" if any(g.status == "warn" for g in gates) else "pass"
    return gates, verdict
