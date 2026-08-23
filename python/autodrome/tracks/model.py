"""Track model: Python view of an autodrome.track/1 export."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np


@dataclass
class TrackData:
    """A structured simulation environment exported by cli/exportTrack.ts."""

    id: str
    name: str
    length: float
    ds: float
    walls: bool
    reference_lap: float | None
    s: np.ndarray
    x: np.ndarray
    z: np.ndarray
    elev: np.ndarray
    bank: np.ndarray
    kappa: np.ndarray
    wl: np.ndarray
    wr: np.ndarray
    rl_offset: np.ndarray
    rl_kappa: np.ndarray
    v_profile: np.ndarray
    ideal_lap: float
    corners: list[dict[str, Any]] = field(default_factory=list)
    sectors: list[float] = field(default_factory=list)
    checkpoints: list[float] = field(default_factory=list)
    braking_zones: list[dict[str, Any]] = field(default_factory=list)
    apexes: list[dict[str, Any]] = field(default_factory=list)
    geometry_validation: list[dict[str, Any]] = field(default_factory=list)
    geometry_verdict: str = "pass"

    @classmethod
    def load(cls, path: str | Path) -> "TrackData":
        raw = json.loads(Path(path).read_text())
        if raw.get("schema") != "autodrome.track/1":
            raise ValueError(f"{path}: not an autodrome.track/1 export")
        smp = raw["samples"]
        rl = raw["racingLine"]
        return cls(
            id=raw["id"],
            name=raw["name"],
            length=float(raw["length"]),
            ds=float(raw["ds"]),
            walls=bool(raw.get("walls", False)),
            reference_lap=raw.get("referenceLap"),
            s=np.asarray(smp["s"], dtype=float),
            x=np.asarray(smp["x"], dtype=float),
            z=np.asarray(smp["z"], dtype=float),
            elev=np.asarray(smp["elev"], dtype=float),
            bank=np.asarray(smp["bank"], dtype=float),
            kappa=np.asarray(smp["kappa"], dtype=float),
            wl=np.asarray(smp["wl"], dtype=float),
            wr=np.asarray(smp["wr"], dtype=float),
            rl_offset=np.asarray(rl["offset"], dtype=float),
            rl_kappa=np.asarray(rl.get("kappa", []), dtype=float),
            v_profile=np.asarray(rl["vProfile"], dtype=float),
            ideal_lap=float(rl.get("idealLap", 0.0)),
            corners=raw.get("corners", []),
            sectors=raw.get("sectors", []),
            checkpoints=raw.get("checkpoints", []),
            braking_zones=raw.get("brakingZones", []),
            apexes=raw.get("apexes", []),
            geometry_validation=raw.get("geometryValidation", []),
            geometry_verdict=raw.get("geometryVerdict", "pass"),
        )

    @property
    def n(self) -> int:
        return int(self.s.shape[0])

    def offset_at(self, s_query: np.ndarray) -> np.ndarray:
        """Racing-line lateral offset at arbitrary arc positions (wrap-aware)."""
        sq = np.mod(s_query, self.length)
        s_ext = np.concatenate([self.s, [self.length]])
        off_ext = np.concatenate([self.rl_offset, [self.rl_offset[0]]])
        return np.interp(sq, s_ext, off_ext)

    def profile_speed_at(self, s_query: np.ndarray) -> np.ndarray:
        sq = np.mod(s_query, self.length)
        s_ext = np.concatenate([self.s, [self.length]])
        v_ext = np.concatenate([self.v_profile, [self.v_profile[0]]])
        return np.interp(sq, s_ext, v_ext)

    def width_at(self, s_query: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        sq = np.mod(s_query, self.length)
        s_ext = np.concatenate([self.s, [self.length]])
        wl = np.interp(sq, s_ext, np.concatenate([self.wl, [self.wl[0]]]))
        wr = np.interp(sq, s_ext, np.concatenate([self.wr, [self.wr[0]]]))
        return wl, wr
