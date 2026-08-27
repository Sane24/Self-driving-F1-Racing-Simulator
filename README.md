# AUTODROME: Self-driving F1 racing simulator and track validation.

Access the project here: https://autodrome-sim.vercel.app/

AUTODROME is a project about self-driving / autonomous vehicles that compiles Formula 1 racing circuits into structured simulation environments, drives them with a seven-stage autonomy stack, and checks what happens using deterministic scenario tests. It runs in the browser and it runs headless. Because the simulator underneath is a real-time engine, you can also get in a car yourself and race the agents you just validated.

![AUTODROME demo — Simulation Lab to validation report](docs/demo.gif)

<sub>Monza, six autonomous agents, seed 42, ending on a track validation report. Every number, terminal block and screenshot below is a capture from this repository.</sub>

## What it does

**Simulation.** Closed-loop sessions on structured recreations of real circuits. Physics run at 240 Hz on a fixed timestep, seeds are reproducible, and time scale goes from 0.25x to 8x in the browser. Without the rendering it runs a few hundred times faster than realtime.

**Inspection.** While a car drives you can read every stage of its driving stack: where it thinks it is, what it sees, what it expects the cars around it to do, what path and speed it picked, what it sent to the controls, and whether the safety layer stepped in. Telemetry playback lets you scrub back through all of it afterwards.

**Validation.** Geometry gates check a track before anyone drives it. Seeded scenario batches check the agents. Regression runs check your changes against a stored baseline.

![Simulation Lab — six agents on Monza with the Self-Driving System panel open](docs/screenshots/hero.png)

<sub>Simulation Lab. Car LIN is mid-overtake: three vehicles perceived with gaps and closing speeds, 3 s prediction rollouts for each, path planning in OVERTAKE ("overtaking #1 on the left"), 48% brake into T3.</sub>

## Quick start

The deployed build runs at https://autodrome-sim.vercel.app/ with nothing to install. To run it locally:

```bash
npm install
npm run dev        # → http://localhost:5173
```

Headless, same engine, no browser:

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

Batch validation, with Python driving the TypeScript simulator:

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

Regression testing. Re-run a stored baseline against unchanged code and every delta comes back zero, because the simulator is deterministic from end to end:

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

Touch the planner and the deltas stop being zero. That table is what every physics or autonomy change gets judged against.

## How it fits together

The TypeScript simulator owns the physics and the autonomy. Python treats it as a black box and handles everything that happens after a run finishes: launching scenarios, reading telemetry, producing reports. The two sides only meet at versioned JSON schemas in [schemas/](schemas/), so there is no second copy of the physics to keep in sync.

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

The autonomy side is split into three layers, and each one is a real boundary in the code rather than a diagram:

1. **Tools for Vehicle Intelligence** ([src/sim/](src/sim/), the Simulation Lab, [python/autodrome/](python/autodrome/)). Everything around the vehicles: scenario configuration, seeds, the closed loop itself, debug layers, playback, validation.
2. **Vehicle OS** ([src/ai/vehicleOS.ts](src/ai/vehicleOS.ts)). The runtime inside each car. It hosts whoever is driving (the autonomy stack or a human), owns vehicle health so that impacts actually cost downforce and power in the physics, keeps the onboard log, and accepts operator commands such as halting safely at the track edge and resuming.
3. **Self-Driving System** ([src/ai/stack.ts](src/ai/stack.ts)). The stack itself, one instance per car, the same code in the Lab and in a race.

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

There is no machine learning in any of it. Every stage is a function you can open and read, which is most of the reason the validation means anything.

![Self-Driving System inspector](docs/screenshots/autonomy.png)

<sub>The inspector shows the live state of whichever agent you are following.</sub>

## Track model

A track starts as sparse structured data: control points, widths, elevation, banking. Everything downstream is compiled from that ([src/track/](src/track/)).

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

The circuits are traced from public map references, so the corner sequence, the character of each corner and the lap length are right, but none of it is survey data. Thirteen geometry gates run over a track before an agent is allowed to drive it, and the WARN rows above are those gates flagging the approximation in the source geometry. Monte Carlo comes out twelve seconds quick because a simplified version of those streets is genuinely faster to drive than the real ones.

The gates exist twice, once in TypeScript ([src/track/validation.ts](src/track/validation.ts)) and once in Python ([python/autodrome/tracks/validation.py](python/autodrome/tracks/validation.py)), written independently. If the two ever disagree about a track, one of them has a bug worth finding.

Track Studio handles new circuits. Trace over a reference image, or import GeoJSON, KML, SVG or a CSV centerline in the format public racetrack databases publish. The line, the speed profile, the braking zones and the gates all derive from whatever you hand it.

![Track Studio](docs/screenshots/studio.png)

## Validation

![Validation screen — geometry gates, dynamic run, incident replay](docs/screenshots/validation.png)

There are three levels of it, all computed from measured data.

**Geometry gates** are the thirteen static checks above. They are instant and run per track.

**Dynamic validation** runs a seeded multi-agent session in the background, stepped by the UI in 36 ms slices. Verdicts come from completion rate, off-tracks per lap, contacts, resets, lap sigma and racing-line RMS. Every incident it finds is listed, and clicking one opens the replay four seconds before it happens with the car already focused.

**Batch validation** is the Python layer. It sweeps scenario grids across tracks, seeds, grip levels and field sizes in parallel, aggregates the results, renders plots (speed against distance next to the ideal profile, control traces, lateral error, trajectory overlays), writes CSV, HTML and JSON, and compares runs using per-metric warn and fail thresholds.

```bash
python -m autodrome sweep --tracks monza,silverstone,spa --seeds 42,43,44 --grips 1.0,0.86 --workers 6
python -m autodrome report artifacts/sweep-<id>/     # plots + HTML per run
python -m autodrome compare baseline/ candidate/     # threshold table, direction-aware
```

Grid starts are in there to create traffic. A bunched field arriving at Monza's first chicane produces contact rates that a rolling start never will, and a rolling start measures clean pace that a grid start never will, so both are worth running.

![Telemetry playback](docs/screenshots/telemetry.png)

<sub>Sessions are recorded in full, so you can scrub back, follow a different car, and read any stack stage after the fact.</sub>

## Performance

Measured on an Apple Silicon laptop, reproducible with the commands in the last column.

| Number | What | How measured |
| ---: | :--- | :--- |
| 240 Hz | vehicle physics (2 substeps per 120 Hz sim tick) | fixed timestep, [src/sim/session.ts](src/sim/session.ts) |
| 60 Hz | autonomy decision loop per car | fixed timestep |
| 633× realtime | headless 4-agent Monza session | `npm run sim -- --track monza --agents 4 --seed 42 --duration 300` |
| 293× realtime | headless 6-agent grid start (traffic) | same CLI, `--start grid --agents 6` |
| 4.5 s | 10-scenario Monza validation batch, 6 workers | `python -m autodrome validate monza --runs 10 --workers 6` |
| 0.07 s | lap-time sigma across a 10-run batch | same command (the agents are deliberately consistent) |
| ±0.00 | every regression delta on unchanged code | `python -m autodrome regression <baseline>` |

Determinism is the property everything else rests on. The same track, seed and configuration produce the same run down to the digit, in the browser or headless. That is what makes an incident replayable, a regression table meaningful, and a bug report exact enough to act on.

## Racing

![Race mode](docs/screenshots/race.png)

Human input and the Self-Driving System implement the same `Controller` interface inside each car's Vehicle OS, so the physics engine has no idea which one is driving. The field you race is the same field the validation reports describe, with no rubber-banding. You get five-light starts, a timing tower with live intervals, damage that degrades the car for real, and a full replay with scrubbing. Space is a handbrake, and the drift mode in race setup loosens the rear past the slip peak so you can hold a slide instead of snapping into a spin. Cutting a chicane costs you the lap. Watch an AI car brake for a slower one ahead earlier than closing speed alone justifies, and that is the prediction stage doing its job.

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

## Notes

The render loop and the simulation are decoupled, and React stays out of the hot path: the scene reads simulation state directly, while the UI panels poll at their own much slower rate.

The friction ellipse is respected in three places, which is what keeps the driving coherent. The speed profile budgets it offline when the track is compiled, the controller obeys it online, and the safety supervisor assumes it when working out how much braking capacity is left.

The autonomy runs on exactly the same physics you do. Same integrator, same tire curves, same damage model.

Some things it does not do. The tire model is single-track, so there are no individual wheel loads and no thermal behavior. Aero is simplified and has no dirty air. Track geometry is approximate unless you import precise data, which the validator will tell you itself. There are no weather transitions. Prediction assumes the cars around you are following the speed profile. And the Python layer trusts the telemetry the simulator gives it rather than re-deriving any physics of its own.
