import numpy as np

from autodrome.telemetry import metrics as m
from tests.conftest import make_run


def test_lap_segmentation_counts_and_times(circle_track):
    run = make_run(circle_track, laps=4, speed=50.0)
    laps = m.segment_laps(run, 0)
    # 4 lap-distances driven -> 3 wrap points -> 2 fully measured laps
    assert len(laps) == 2
    expected = circle_track.length / 50.0
    for lap in laps:
        assert abs(lap.time_s - expected) < 0.2


def test_line_rms_zero_on_line(circle_track):
    run = make_run(circle_track, d_offset=0.0)
    assert m.line_rms(run, circle_track) < 1e-9


def test_line_rms_offset(circle_track):
    run = make_run(circle_track, d_offset=0.8)
    assert abs(m.line_rms(run, circle_track) - 0.8) < 1e-6


def test_control_quality_keys(circle_track):
    run = make_run(circle_track)
    q = m.control_quality(run, 0)
    assert set(q) >= {"steer_saturation_pct", "throttle_brake_overlap_pct", "steer_reversals_per_s"}
    assert q["throttle_brake_overlap_pct"] == 0.0


def test_min_ttc_nan_free(circle_track):
    run = make_run(circle_track)
    assert m.min_ttc(run) is None
