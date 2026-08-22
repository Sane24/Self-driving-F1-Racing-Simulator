# AUTODROME: Self-driving-F1-Racing-Simulator
Self-driving F1 Racing Simulator and Track Validation Platform

A self-driving racing research simulator and a playable Formula-style racing game. Real circuits are recreated as structured simulation environments, a full (simplified) autonomy stack drives every car, and you can inspect that stack while it laps or jump into the field and race it.

Built with React + TypeScript + Vite + Three.js and a custom vehicle physics engine. No external assets: every mesh, texture, and sound is generated procedurally.

## Running it

```bash
npm install
npm run dev      # dev server with hot reload -> http://localhost:5173
```

Or, to just look at it (fastest, serves one optimized bundle):

```bash
npm start        # builds, then opens http://localhost:4173
```

First `npm run dev` after an `npm install` or a Node upgrade spends ~10 s
pre-bundling dependencies before it prints `ready`; that is expected and only
happens once per cache. If port 5173 is taken it moves to 5174 automatically.

## The three experiences

### 1. Simulation Lab (track validation mode)

Closed-loop simulation in the spirit of autonomy research tools: pick a circuit, spawn a field of autonomous agents, and watch the system prove itself.

- Scenario control: car count, grip condition (dry/damp), deterministic seed, time scale 0.25x to 8x
- Layer toggles: racing line (colored by target speed), braking zones, apexes, corner labels, centerline, track limits, checkpoints, sector gates, per-car planned paths, perception links, trajectory trails
- AV Stack inspector, live per car: localization (s, lateral offset, heading error), perception (detected vehicles, next corner), path planning (state machine + reason), speed planning (target vs profile, mode), control outputs, safety supervisor interventions
- Telemetry tab: speeds, slip angles, g loads, inputs, lap history
- Speed trace chart: ideal profile vs current lap vs last lap
- Validation runs: N laps per agent, then a report with verdicts (PASS / WARN / FAIL) and JSON export
- Event log: off-tracks, contacts, overtakes, recoveries, resets, safety interventions

Validation metrics per agent: lap times (best/mean/consistency), average and top speed, racing-line RMS deviation, off-track count, contacts, resets, overtake attempts vs completions, apex speed ratio, braking-point delta vs ideal, safety interventions.

### 2. Race mode

The same tracks, physics, and autonomy stack, but now you are in the field.

- Car (livery) selection, driver name, opponent count (3 to 11), laps, AI difficulty, dry/damp, assists (TC / ABS / stability)
- Five-light countdown start, position tower with live intervals, lap counter, minimap, speed/gear/RPM HUD, off-track and wrong-way warnings
- Chase / nose / TV / top cameras (C key)
- Results screen with podium and fastest lap, full replay with timeline scrub, playback speed, camera and focus car selection

Controls: WASD or arrows (Space also brakes), hold brake at standstill to reverse, C camera, Esc pause.

### 3. Track Studio (editor / importer)

Tracks are structured data, not art. The studio makes that visible.

- Trace a circuit: click to place control points, drag to refine, per-point width and elevation
- Optional reference image underlay (load a map/satellite screenshot, set its real-world width, trace over it)
- Import: GeoJSON LineString/Polygon (e.g. OpenStreetMap exports; WGS84 projected to meters), KML, SVG outlines, CSV centerlines (`x_m, y_m[, w_tr_right_m, w_tr_left_m]`, the format used by public racetrack databases), and native track JSON
- Everything else is derived automatically: smooth closed spline centerline, boundaries, curbs, checkpoints, sectors, corner detection, racing line, braking zones, apexes
- Export to JSON, save locally, then validate in the Simulation Lab or race on it

## Included circuits

Structured recreations of real Formula circuits: control points traced from public map references (approximate geometry, correct corner sequence and character), rescaled to the real lap length.

| Circuit | Length | Character |
| --- | --- | --- |
| Monza | 5.793 km | Chicanes, Lesmos, Ascari, Parabolica |
| Silverstone | 5.891 km | Arena loop, Maggotts/Becketts, Hangar straight |
| Spa-Francorchamps | 7.004 km | La Source, Eau Rouge/Raidillon, ~55 m elevation model |
| Monte Carlo | 3.337 km | Street circuit with hard barriers, hairpin, tunnel |
| Velocita Oval | 2.438 km | Banked proving ground for clean validation |

Computed ideal laps land close to real-world references (Monza ~1:22 vs 1:21, Spa ~1:45 vs 1:46), which is the core validation that track model + physics + racing line hang together.

## The three-layer vehicle intelligence architecture

The autonomy side is organized the way vehicle intelligence platforms organize it, and each layer is a real boundary in the code:

**1. Tools for Vehicle Intelligence** (`src/sim/`, the Simulation Lab UI): the development environment around the vehicles. Scenario configuration with deterministic seeds, closed-loop simulation at up to 8x, layer-by-layer debug rendering, telemetry playback with scrubbing, per-agent validation metrics with PASS/WARN/FAIL gates, and exportable reports. Tracks built in Track Studio flow straight into this loop.

**2. Vehicle OS** (`src/ai/vehicleOS.ts`): the onboard software runtime inside every car, human-driven or autonomous. It hosts the driver (the SDS, or the human input pipeline), owns vehicle health (impacts shed downforce and peak power, applied to the physics parameters, not just cosmetic), exposes the current driving mode and control outputs, keeps the onboard event log, and accepts operator commands: a car can be told to halt safely at the track edge and resume, live, from the Vehicle OS panel.

**3. Self-Driving System** (`src/ai/stack.ts`): the autonomy stack itself, one instance per autonomous car, identical in the Lab and in Race mode. Localization, perception, prediction, path planning, speed planning, control, and a safety supervisor, detailed below.

## How it works

### Track model (`src/track/`)

A `TrackSource` (control points + widths + elevation + banking) becomes a `TrackModel`:
closed centripetal Catmull-Rom spline, arc-length resampled every 2 m, with tangents, signed curvature, grade, banking, boundary offsets (fold-safe on hairpins), corner detection (T1, T2, ...), curbs at apexes and exits, 20 checkpoints, 3 sectors snapped to straights.

The racing line is optimized inside the corridor in two phases: a taut-string pass (fast global convergence to out-in-out geometry) followed by minimum-curvature relaxation (bending-energy descent on the 1,-4,6,-4,1 stencil). The speed profile is the classic three-pass method (corner-limited speed with downforce, backward braking pass, forward traction/power pass), with a friction-ellipse budget so braking that overlaps corner entry gets less longitudinal grip than straight-line braking. Braking zones and apexes fall out of the profile.

### Vehicle physics (`src/physics/`)

Dynamic single-track (bicycle) model at 240 Hz: saturating lateral tire forces, friction-ellipse coupling per axle, aero drag and downforce, longitudinal weight transfer, EBD-style per-axle brake caps (so weight transfer cannot lock the rear), power-limited drive force, grade and banking gravity terms. Surfaces: tarmac, curb (less grip + rumble), grass (low grip + drag). Street circuits get hard barrier collisions; other tracks have runoff and a distant catch fence. Car-to-car contact uses two-circle rigid impulses with yaw coupling.

### The Self-Driving System (`src/ai/stack.ts`)

One instance per car, structured like a real autonomy stack, and identical in both modes:

- **Localization**: Frenet frame (s, d, heading error) via incremental nearest-segment search
- **Perception**: world model of nearby vehicles (gap, lateral offset, closing speed), upcoming corners, surface
- **Prediction**: 3-second Frenet-frame rollouts of nearby vehicles (speed relaxing toward the local profile, offset converging to the racing line), consumed by overtake side selection and by a predicted-contact guard that brakes for cars slowing ahead before any closing speed shows it
- **Path planning**: state machine (race / follow / overtake / merge / recovery / grid) producing a receding-horizon rejoin path from the car's true state to the strategic line; overtake side selection scores corridor room, traffic, and the inside of the next corner; one defensive move per straight
- **Speed planning**: profile lookup plus a braking horizon expressed as demand/capacity ratios, a live path-curvature governor (never trust the offline profile more than the geometry you actually plan to drive), traffic following, launch spacing
- **Control**: curvature feedforward from the planned path + Stanley-style lateral/heading feedback, hysteresis-latched threshold braking, trail-braking and corner-exit throttle through the friction ellipse, TC/ABS-like slip guards, understeer and reorientation logic
- **Safety supervisor**: time-to-collision and predicted-contact braking, track-limit governor, off-track/wrong-way/stuck recovery with staged reverse and last-resort reset, plus the pit/debug halt mode commanded by the Vehicle OS
- **Validation**: every metric in the Simulation Lab dashboard

Driver personalities (skill, aggression, consistency) scale pace, braking points, overtake appetite, and line noise.

### Sessions (`src/sim/`)

A `Session` owns the world, stacks, lap/sector/checkpoint timing (direction-safe line crossings), standings with checkpoint-based gaps, the race director (lights, finish classification), overtake tracking, the event log, validation metrics, and a 30 Hz replay ring buffer.

## Notes

- All rendering is procedural Three.js: track ribbons with generated asphalt/grass/crowd/window textures, low-poly F1 cars with liveries, blob shadows, skid marks, distance boards, gantry, grandstands or city blocks.
- Audio is synthesized WebAudio (engine oscillators, skid noise, impacts, countdown beeps). Toggle sound from the main menu.
- Custom tracks persist in localStorage.
- The menu background is a live session: the same stack you race against, lapping Monza on TV cameras.
