# AUTODROME

**Self-driving F1 simulation & track validation platform.**

Formula circuits become structured simulation environments. A seven-stage self-driving stack laps them autonomously. A Python validation layer runs seeded scenario batches against the same simulator and issues PASS / WARN / FAIL verdicts. And because the whole thing is a real-time engine, you can drop into the field and race the exact autonomy stack you just validated.

![AUTODROME demo — Simulation Lab to validation report](docs/demo.gif)

<sub>Monza · 6 autonomous agents · deterministic seed 42 · ends with a real in-app validation report. Everything in this README (numbers, terminal output, screenshots) is a genuine capture — nothing is mocked.</sub>

|  |  |  |
| :---: | :---: | :---: |
| **SIMULATE** | **INSPECT** | **VALIDATE** |
| Closed-loop sessions on structured recreations of real circuits, 240 Hz physics, deterministic seeds, up to 8× time scale — or 290–630× headless. | Every stage of every car's driving stack live: localization, perception, prediction, planning state machines, control outputs, safety interventions. | Geometry gates judge the track, scenario batches judge the agents, regression runs judge your changes. Verdicts from measured telemetry, not vibes. |

![Simulation Lab — six agents on Monza with the Self-Driving System panel open](docs/screenshots/hero.png)

<sub>Simulation Lab: car LIN's decision loop mid-overtake — three perceived vehicles with gaps and closing speeds, 3 s prediction rollouts, path planning in OVERTAKE ("overtaking #1 on the left"), 48% brake commanded into T3.</sub>

---

## Quick start

**Browser (the product):**

```bash
npm install
npm run dev        # → http://localhost:5173
```

**Headless simulation (the same engine, no browser):**

```bash
npm run sim -- --track monza --agents 4 --seed 42 --duration 300
```

```text
Monza · 4 agents · seed 42 · rolling start
sim 300 s in 0.5 s wall (633.7x realtime) · 24000 telemetry rows

agent  laps  best     off  coll  walls  resets  verdict
MOR      2  1:26.85    0     0      0       0  PASS
BEA      2  1:26.83    0     0      0       0  PASS
TAN      3  1:26.97    0     0      0       0  PASS
LIN      3  1:26.97    0     0      0       0  PASS
```

**Batch validation (Python orchestrating the TypeScript simulator):**

```bash
cd python && pip install -e . && cd ..
python -m autodrome validate monza --runs 10 --workers 6
```

```text
AUTODROME VALIDATION

Track                Monza
Scenarios            10
Completed            10 / 10

Lap completion       100.0%
Off-track runs       0.0%
Collision runs       0.0%
Contacts / 100 km    0.00
Resets               0

Best lap             1:26.75
Mean lap             1:26.95
Lap sigma            0.07 s
Racing-line RMS      0.51 m

RESULT
PASS

10 scenarios in 4.5 s wall (6 workers)
```

**Regression testing** — re-run a baseline on unchanged code and every delta is a true zero, because the simulator is deterministic end to end:

```bash
python -m autodrome regression artifacts/validate-monza-<id>/
```

```text
CONTROL REGRESSION

                        BASELINE     CURRENT         Δ
Completion                100.0%      100.0%    +0.00%
Mean lap                  86.95s      86.95s    +0.00s
Best lap                  86.75s      86.75s    +0.00s
Off-track / lap             0.00        0.00     +0.00
Contacts / 100 km           0.00        0.00     +0.00
Line RMS                   0.51m       0.51m    +0.00m
Lap sigma                  0.07s       0.07s    +0.00s

PASS
```

Change the planner and the deltas are real; that table is the safety net every AI/physics change gets judged against.

---

## Architecture

Two languages, one contract. The TypeScript simulator is the single source of truth for physics and autonomy; Python orchestrates it as a black box over versioned JSON schemas ([schemas/](schemas/)) — no duplicated physics.

```text
                 ┌─────────────────────────┐
                 │        React UI         │
                 │  Simulator · Reports    │
                 └───────────┬─────────────┘
                             │ live visualization
                 ┌───────────▼─────────────┐
                 │ Three.js scene renderer │
                 └───────────┬─────────────┘
                             │
┌────────────────────────────▼──────────────────────────────┐
│                  TypeScript simulator                     │
│                                                           │
│  Track model → Self-Driving System → Vehicle OS           │
│                        ↓                                  │
│              Vehicle physics · 240 Hz                     │
│                        ↓                                  │
│                    Telemetry                              │
└────────────────────────────┬──────────────────────────────┘
                             │ JSON (autodrome.run/1)
                 ┌───────────▼─────────────┐
                 │    Python validation    │
                 │                         │
                 │  scenario sweeps        │
                 │  telemetry analytics    │
                 │  regression testing     │
                 │  engineering reports    │
                 └─────────────────────────┘
```

The autonomy side is organized in three layers, and each is a real boundary in the code:

1. **Tools for Vehicle Intelligence** ([src/sim/](src/sim/), the Simulation Lab, [python/autodrome/](python/autodrome/)) — the environment around the vehicles: scenario config, deterministic seeds, closed-loop sim, debug layers, telemetry playback, validation.
2. **Vehicle OS** ([src/ai/vehicleOS.ts](src/ai/vehicleOS.ts)) — the onboard runtime in every car: hosts the driver (SDS or human input), owns vehicle health (impacts shed downforce and power — applied to the physics, not cosmetic), keeps the onboard log, accepts operator commands (halt safely at the track edge, resume, live).
3. **Self-Driving System** ([src/ai/stack.ts](src/ai/stack.ts)) — the stack itself, one instance per car, identical in the Lab and in Race mode:

```text
 Localization → Perception → Prediction → Path planning → Speed planning → Control
 (Frenet s,d)   (gaps,       (3 s Frenet   (race/follow/    (profile +       (feedforward
                 corners,     rollouts of   overtake/merge/   braking          + Stanley
                 surface)     neighbors)    recovery FSM)     horizon +        feedback,
                                                              curvature        friction-
                                                              governor)        ellipse ctrl)
                                     Safety supervisor
                     (TTC + predicted-contact braking · track-limit governor
                        · off-track/wrong-way/stuck recovery · halt mode)
```

No machine learning anywhere — every behavior is classical, inspectable, and debuggable: state machines, optimization passes, feedback controllers.

![Self-Driving System inspector](docs/screenshots/autonomy.png)

<sub>Per-car live inspection: Frenet localization, perception world model, path-planning state + reason, speed-planning mode, control outputs, safety supervisor.</sub>

---

## Tracks are simulation data, not art

A track is sparse structured data (control points, widths, elevation, banking) compiled into a full environment ([src/track/](src/track/)):

```text
control points ──► Catmull-Rom centerline, arc-length resampled @ 2 m
               ──► boundaries · curbs · checkpoints · sectors · corner detection (T1…)
               ──► racing line: taut-string pass + min-curvature relaxation
               ──► speed profile: 3-pass with friction-ellipse budget
               ──► braking zones · apexes · ideal lap
```

| Circuit | Length | Corners | Computed ideal lap | Real reference | Geometry |
| --- | ---: | ---: | ---: | ---: | :--- |
| Monza | 5.793 km | 12 | 1:22.4 | ~1:21.0 | PASS |
| Silverstone | 5.891 km | 13 | 1:24.4 | ~1:27.0 | WARN |
| Spa-Francorchamps | 7.004 km | 21 | 1:44.5 | ~1:46.0 | WARN |
| Monte Carlo | 3.337 km | 17 | 1:01.6 | ~1:14.0 | WARN |
| Velocita Oval | 2.438 km | 2 | 0:32.8 | — | PASS |

Geometry is recreated from public map references: correct corner sequence, character, and lap length — not survey data. **Thirteen geometry gates** (closure, self-intersection, spacing, min radius, curvature continuity, width, boundary folds, grade, banking, checkpoint order, sector placement, racing-line corridor, profile-vs-reference) judge every track before an agent drives it, and the WARN rows above are the validator honestly flagging its own approximations — Monte Carlo's ideal lap runs 12 s fast because simplified street geometry is faster than the real one.

The same gates are implemented independently in TypeScript ([src/track/validation.ts](src/track/validation.ts)) and Python ([python/autodrome/tracks/validation.py](python/autodrome/tracks/validation.py)); any disagreement between the two implementations is itself a red flag.

**Track Studio** builds new ones: trace over a reference image, or import GeoJSON / KML / SVG / CSV centerlines (the format public racetrack databases use). Everything downstream — line, profile, zones, gates — is derived automatically.

![Track Studio](docs/screenshots/studio.png)

---

## Validation

![Validation screen — geometry gates, dynamic run, incident replay](docs/screenshots/validation.png)

Three levels, all from measured data:

- **Geometry gates** — the 13 static checks above, instant, per track.
- **Dynamic validation** — a seeded multi-agent session runs in the background (the UI steps it in 36 ms slices); verdicts from completion rate, off-tracks/lap, contacts, resets, lap sigma, racing-line RMS. Every incident is listed and **clickable — "Jump to event" opens the replay 4 s before it happens with the car focused.**
- **Batch validation** — the Python layer sweeps scenario grids (tracks × seeds × grip × field size) in parallel, aggregates, renders plots (speed vs distance against the ideal profile, controls, lateral error, trajectory overlays), writes CSV/HTML/JSON reports, and compares runs with per-metric warn/fail thresholds.

```bash
python -m autodrome sweep --tracks monza,silverstone,spa --seeds 42,43,44 --grips 1.0,0.86 --workers 6
python -m autodrome report artifacts/sweep-<id>/     # plots + HTML per run
python -m autodrome compare baseline/ candidate/     # threshold table, direction-aware
```

Grid starts exist specifically to stress traffic: a bunched field through Monza's first chicane produces honest contact rates instead of the clean laps a rolling start measures.

![Telemetry playback](docs/screenshots/telemetry.png)

<sub>Everything is recorded: scrub through any session, follow any car, read any stack stage after the fact.</sub>

---

## Measured performance

All numbers measured on an Apple Silicon laptop, reproducible with the commands shown:

| Number | What | How measured |
| ---: | :--- | :--- |
| 240 Hz | vehicle physics (2 substeps per 120 Hz sim tick) | fixed timestep, [src/sim/session.ts](src/sim/session.ts) |
| 60 Hz | autonomy decision loop per car | fixed timestep |
| 633× realtime | headless 4-agent Monza session | `npm run sim -- --track monza --agents 4 --seed 42 --duration 300` |
| 293× realtime | headless 6-agent grid start (traffic) | same CLI, `--start grid --agents 6` |
| 4.5 s | 10-scenario Monza validation batch, 6 workers | `python -m autodrome validate monza --runs 10 --workers 6` |
| 0.07 s | lap-time sigma across a 10-run batch | same command (agents are deliberately consistent) |
| ±0.00 | every regression delta on unchanged code | `python -m autodrome regression <baseline>` |

Determinism is the load-bearing property: same track + seed + config ⇒ identical run, to the digit, browser or headless. It's what makes incidents replayable, regressions meaningful, and bug reports exact.

---

## Race it

![Race mode](docs/screenshots/race.png)

The demonstration layer: the field you race is the field you validated — same Vehicle OS, same Self-Driving System, no rubber-banding, driven through the same `Controller` interface as your keyboard. Five-light starts, position tower with live intervals, damage that actually degrades the car, full replay with scrubbing. Chicane cuts cost you; the AI brakes for you before its closing-speed sensor says it must, because prediction said so.

---

## Repository layout

```text
src/
  track/      spline compiler, racing line, speed profile, 13 geometry gates
  physics/    single-track vehicle model @ 240 Hz, tires, aero, collisions
  ai/         stack.ts (Self-Driving System) · vehicleOS.ts (onboard runtime)
  sim/        Session: world, timing, standings, events, replay, validation
  render/     procedural Three.js scene (no external assets)
  ui/         Simulation Lab · Validation · Race · Track Studio · landing
cli/          headless sim runner + track exporter (tsx, no browser)
python/
  autodrome/  scenarios (sweeps, regression) · telemetry (pandas metrics)
              tracks (independent geometry gates) · reports (plots, HTML)
  tests/      pytest suite incl. cross-language integration
schemas/      versioned JSON contracts: track/1 · scenario/1 · run/1 · validation/1
docs/         screenshots + demo GIF (all real captures)
```

~10.6k lines of TypeScript, ~1.8k of Python. No game engine, no physics library, no ML framework — React, Three.js, numpy/pandas/matplotlib, and code.

## Engineering notes

- **Fixed-timestep everything.** Render loop and simulation are decoupled; React never touches the hot path (the scene reads sim state directly, UI panels poll at panel rate).
- **Friction-ellipse discipline end to end** — the speed profile budgets it offline, the controller obeys it online, and the safety supervisor assumes it when computing braking capacity.
- **Two independent implementations of the geometry gates** (TS + Python) as a cross-check.
- **The AI never gets a different physics model** — same integrator, same tire curves, same damage.
- **Honest limitations:** single-track tire model (no individual wheel loads, no thermal model), simplified aero (no dirty air), track geometry approximated from maps (the validator says so itself), no weather transitions, prediction assumes profile-following neighbors, and the Python layer trusts the sim's telemetry rather than re-deriving physics.

## Development

```bash
npm run typecheck        # strict TS across app + CLI
npm run build            # production bundle
cd python && ruff check . && pytest        # lint + unit/integration tests
```

CI runs the TypeScript typecheck/build, a headless sim smoke run, ruff, pytest, and a cross-language smoke (Python driving the TS simulator) on every push.
