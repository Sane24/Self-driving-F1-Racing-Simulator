"""Scenario configuration (autodrome.scenario/1), validated with pydantic."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

BUILTIN_TRACKS = ["monza", "silverstone", "spa", "monaco", "oval"]


class Scenario(BaseModel):
    """One deterministic simulation scenario.

    Identical configuration + seed reproduces the identical run, which is what
    makes sweeps and regression comparisons meaningful.
    """

    track: str = "monza"
    agents: int = Field(default=6, ge=1, le=12)
    seed: int = 42
    laps: int = Field(default=3, ge=1)
    start: Literal["rolling", "grid"] = "rolling"
    grip: float = Field(default=1.0, ge=0.5, le=1.0)
    difficulty: float = Field(default=0.7, ge=0.0, le=1.0)
    aggression: float = Field(default=1.0, ge=0.0, le=1.5)
    duration_s: float | None = None
    telemetry_hz: float = 20.0

    def cli_args(self) -> list[str]:
        args = [
            "--track", self.track,
            "--agents", str(self.agents),
            "--seed", str(self.seed),
            "--laps", str(self.laps),
            "--start", self.start,
            "--grip", str(self.grip),
            "--difficulty", str(self.difficulty),
            "--aggression", str(self.aggression),
            "--hz", str(self.telemetry_hz),
        ]
        if self.duration_s is not None:
            args += ["--duration", str(self.duration_s)]
        return args

    def slug(self) -> str:
        return f"{self.track}-a{self.agents}-l{self.laps}-{self.start}-g{self.grip}-d{self.difficulty}-s{self.seed}"
