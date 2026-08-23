import numpy as np

from autodrome.tracks import geometry
from autodrome.tracks.validation import validate_geometry


def test_circle_curvature_and_radius(circle_track):
    r, _ = geometry.min_radius(circle_track)
    assert abs(r - 200.0) < 1.0


def test_circle_closure(circle_track):
    assert geometry.closure_gap(circle_track) <= circle_track.ds * 1.5


def test_circle_no_self_intersection(circle_track):
    assert geometry.self_intersections(circle_track) == 0


def test_figure_eight_detected(circle_track):
    # Deform the circle into a lemniscate-like crossing shape.
    t = np.linspace(0, 2 * np.pi, circle_track.n, endpoint=False)
    circle_track.x = 200 * np.sin(t)
    circle_track.z = 120 * np.sin(2 * t)
    assert geometry.self_intersections(circle_track) > 0


def test_gates_pass_for_circle(circle_track):
    gates, verdict = validate_geometry(circle_track)
    assert verdict == "pass", [g.__dict__ for g in gates if g.status != "pass"]


def test_corridor_violation_detected(circle_track):
    circle_track.rl_offset = np.full(circle_track.n, 5.9)  # outside wl - margin
    assert geometry.corridor_violations(circle_track) > 0
