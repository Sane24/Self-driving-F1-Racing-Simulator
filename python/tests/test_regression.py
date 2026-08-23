from autodrome.scenarios.regression import compare, format_table, verdict


def summary(**metrics):
    return {"schema": "autodrome.validation/1", "metrics": metrics}


BASE = {"completion_rate": 0.992, "mean_lap_s": 84.6, "best_lap_s": 83.9, "off_tracks_per_lap": 0.06,
        "contacts_per_100km": 0.8, "line_rms_m": 0.43, "lap_std_s": 0.3}


def test_unchanged_is_pass():
    deltas = compare(summary(**BASE), summary(**BASE))
    assert verdict(deltas) == "PASS"
    assert all(d.status in ("unchanged", "n/a") for d in deltas)


def test_improvement_detected():
    cur = dict(BASE, completion_rate=1.0, mean_lap_s=83.9, off_tracks_per_lap=0.04)
    deltas = compare(summary(**BASE), summary(**cur))
    assert verdict(deltas) == "PASS"
    assert any(d.status == "improved" for d in deltas)


def test_regression_flagged():
    cur = dict(BASE, contacts_per_100km=3.5, line_rms_m=0.7)
    deltas = compare(summary(**BASE), summary(**cur))
    assert verdict(deltas) == "FAIL"
    table = format_table(deltas)
    assert "Contacts / 100 km" in table
