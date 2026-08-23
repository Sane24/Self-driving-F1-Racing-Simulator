import pytest
from pydantic import ValidationError

from autodrome.scenarios.config import Scenario
from autodrome.scenarios.sweeps import scenario_grid


def test_scenario_defaults_and_slug():
    sc = Scenario(track="monza", seed=7)
    assert sc.start == "rolling"
    assert "monza" in sc.slug() and "s7" in sc.slug()
    args = sc.cli_args()
    assert "--seed" in args and args[args.index("--seed") + 1] == "7"


def test_scenario_bounds():
    with pytest.raises(ValidationError):
        Scenario(track="monza", agents=99)


def test_grid_cardinality():
    grid = scenario_grid(tracks=["monza", "spa"], seeds=range(3), agents=[4, 8], starts=["rolling", "grid"])
    assert len(grid) == 2 * 3 * 2 * 2
    slugs = {s.slug() for s in grid}
    assert len(slugs) == len(grid)
