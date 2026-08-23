"""AUTODROME offline validation layer.

The realtime simulator is TypeScript so the same deterministic runtime runs
in the browser and headlessly under Node. This package owns everything that
happens AFTER a simulation: experiment orchestration, scenario sweeps,
telemetry analytics, track geometry validation, regression comparison, and
engineering report generation.

Interchange contracts live in /schemas (autodrome.track/1, autodrome.run/1,
autodrome.scenario/1, autodrome.validation/1).
"""

__version__ = "1.0.0"
