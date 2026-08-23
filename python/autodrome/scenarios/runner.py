"""Bridge to the TypeScript simulator: spawn headless runs, cache track exports.

    Python experiment runner
            |
       scenario config
            |
    headless TS simulator (cli/sim.ts under tsx)
            |
      telemetry + events (autodrome.run/1)
            |
        Python analysis
"""

from __future__ import annotations

import subprocess
import tempfile
from pathlib import Path

from ..paths import repo_root, tsx_command
from ..telemetry.loader import RunData, load_run
from ..tracks.model import TrackData
from .config import Scenario

_track_cache: dict[str, TrackData] = {}


def export_track(track: str, out: Path | None = None) -> TrackData:
    """Export (and cache) the structured environment for a track id/path."""
    if track in _track_cache and out is None:
        return _track_cache[track]
    root = repo_root()
    if out is None:
        out = Path(tempfile.gettempdir()) / f"autodrome-{track.replace('/', '_')}.track.json"
    cmd = [*tsx_command(), str(root / "cli" / "exportTrack.ts"), "--track", track, "--output", str(out)]
    subprocess.run(cmd, cwd=root, check=True, capture_output=True, text=True)
    data = TrackData.load(out)
    _track_cache[track] = data
    return data


def run_scenario(scenario: Scenario, out: Path | None = None, timeout_s: float = 900) -> RunData:
    """Execute one deterministic scenario headlessly and load its export."""
    root = repo_root()
    if out is None:
        out = Path(tempfile.gettempdir()) / f"autodrome-{scenario.slug()}.run.json"
    cmd = [
        *tsx_command(), str(root / "cli" / "sim.ts"),
        *scenario.cli_args(), "--output", str(out), "--quiet",
    ]
    proc = subprocess.run(cmd, cwd=root, capture_output=True, text=True, timeout=timeout_s, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"simulator failed for {scenario.slug()}:\n{proc.stderr[-2000:]}")
    return load_run(out)
