"""Cross-language smoke: headless TypeScript run -> Python analysis."""

import shutil

import pytest

from autodrome.scenarios.config import Scenario
from autodrome.scenarios.runner import export_track, run_scenario
from autodrome.telemetry.analysis import analyze_run

node_missing = shutil.which("node") is None


@pytest.mark.integration
@pytest.mark.skipif(node_missing, reason="requires Node")
def test_end_to_end_oval():
    sc = Scenario(track="oval", agents=2, seed=5, laps=2)
    run = run_scenario(sc)
    track = export_track("oval")
    analysis = analyze_run(run, track)
    assert analysis["completed"] is True
    assert analysis["laps_total"] >= 4
    assert analysis["mean_lap_s"] and 25 < analysis["mean_lap_s"] < 60
    assert analysis["line_rms_m"] < 1.5
    # Determinism: identical scenario reproduces identical laps.
    run2 = run_scenario(sc)
    a2 = analyze_run(run2, track)
    assert a2["mean_lap_s"] == analysis["mean_lap_s"]
    assert a2["events"] == analysis["events"]
