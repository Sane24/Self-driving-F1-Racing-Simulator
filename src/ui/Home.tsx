// The landing page: AUTODROME as a self-driving simulation and validation
// platform. Every number, terminal block, and screenshot on this page is a
// real output of the software; nothing is decorative fiction.

import { useMemo } from 'react';
import { BUILTIN_TRACKS } from '../track/tracks';
import { getTrackModelCached, TrackThumb, TrackSparkline, lapStr } from './components';
import { validateTrackGeometry, idealLapSeconds } from '../track/validation';

export type LaunchTarget = 'sim' | 'validation' | 'editor' | 'race-setup';

interface Props {
  onLaunch: (target: LaunchTarget) => void;
  muted: boolean;
  onToggleMute: () => void;
}

const GITHUB = 'https://github.com/Sane24/Self-driving-F1-Racing-Simulator';

// Real outputs, pasted from actual runs of this repository (2026-08-23).
const VALIDATE_OUTPUT = `$ python -m autodrome validate monza --runs 10 --workers 6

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

10 scenarios in 4.5 s wall (6 workers)`;

const REGRESSION_OUTPUT = `$ python -m autodrome regression artifacts/validate-monza-.../

CONTROL REGRESSION

                        BASELINE     CURRENT         Δ
Completion                100.0%      100.0%    +0.00%
Mean lap                  86.95s      86.95s    +0.00s
Best lap                  86.75s      86.75s    +0.00s
Off-track / lap             0.00        0.00     +0.00
Contacts / 100 km           0.00        0.00     +0.00
Line RMS                   0.51m       0.51m    +0.00m
Lap sigma                  0.07s       0.07s    +0.00s

PASS`;

const ARCH = `                    ┌─────────────────────────┐
                    │        React UI         │
                    │  Simulator · Reports    │
                    └───────────┬─────────────┘
                                │ live visualization
                    ┌───────────▼─────────────┐
                    │  Three.js scene renderer │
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
                    └─────────────────────────┘`;

export function Home({ onLaunch, muted, onToggleMute }: Props) {
  const trackRows = useMemo(
    () =>
      BUILTIN_TRACKS.map((source) => {
        const model = getTrackModelCached(source);
        if (!model) return null;
        const geometry = validateTrackGeometry(model);
        return {
          source,
          length: model.length,
          corners: model.corners.length,
          ideal: idealLapSeconds(model),
          verdict: geometry.verdict,
        };
      }).filter((r): r is NonNullable<typeof r> => r !== null),
    []
  );

  const nav = (id: string) => () =>
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="lp">
      {/* ------------------------------------------------ nav */}
      <nav className="lp-nav">
        <span className="lp-wordmark">Autodrome</span>
        <a onClick={nav('autonomy')}>Autonomy</a>
        <a onClick={nav('validation')}>Validation</a>
        <a onClick={nav('tracks')}>Tracks</a>
        <span className="spacer" />
        <a href={GITHUB} target="_blank" rel="noreferrer">GitHub ↗</a>
        <button className="lp-cta" onClick={() => onLaunch('sim')}>Launch simulator</button>
      </nav>

      {/* ------------------------------------------------ hero */}
      <section className="lp-section" style={{ paddingBottom: 40 }}>
        <div className="lp-hero">
          <h1>Self-driving F1 simulation and track validation</h1>
          <p className="lede">
            AUTODROME compiles Formula circuits into structured simulation environments, drives
            them with a seven-stage autonomy stack, and checks what happens using deterministic
            scenario tests. It runs in the browser and it runs headless.
          </p>
          <div style={{ display: 'flex', gap: 10, marginTop: 26, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="lp-cta" onClick={() => onLaunch('sim')}>Launch simulator</button>
            <button className="lp-link" onClick={() => onLaunch('validation')}>Run a validation →</button>
          </div>
          <div className="lp-facts">
            240 Hz vehicle dynamics · 60 Hz autonomy loop · deterministic seeds · 290–630× realtime headless
          </div>
        </div>
        <div style={{ height: 44 }} />
        <figure className="lp-shot">
          <img src="/shots/hero.png" alt="Simulation Lab: autonomous agents on Monza with racing line, braking zones, predictions, and the Self-Driving System inspector" />
        </figure>
        <div className="lp-caption">Simulation Lab — Monza, six autonomous agents, seed 42. Real capture.</div>
      </section>

      {/* ------------------------------------------------ pillars + products */}
      <section className="lp-section" id="platform" style={{ paddingTop: 40 }}>
        <div className="lp-pillars">
          <div className="lp-pillar">
            <h3>Simulate</h3>
            <p>Closed-loop sessions on structured recreations of real circuits. Physics on a fixed timestep, reproducible seeds, 0.25–8× time scale in the browser and a few hundred times realtime without it.</p>
          </div>
          <div className="lp-pillar">
            <h3>Inspect</h3>
            <p>While a car drives you can read where it thinks it is, what it sees, what it expects the traffic to do, and what it sent to the controls. Playback lets you scrub back through any of it.</p>
          </div>
          <div className="lp-pillar">
            <h3>Validate</h3>
            <p>Geometry gates check a track before anyone drives it. Seeded scenario batches check the agents. Regression runs check your changes against a stored baseline.</p>
          </div>
        </div>

        <div style={{ height: 36 }} />
        <div className="lp-products">
          <button className="lp-product" onClick={() => onLaunch('sim')}>
            <h4>Simulation Lab</h4>
            <p>Configure a scenario, watch the stack drive, inspect every module live.</p>
          </button>
          <button className="lp-product" onClick={() => onLaunch('validation')}>
            <h4>Track Validation</h4>
            <p>Geometry gates plus seeded dynamic runs; incidents open in the replay.</p>
          </button>
          <button className="lp-product" onClick={() => onLaunch('editor')}>
            <h4>Track Studio</h4>
            <p>Trace or import a circuit; the environment is derived automatically.</p>
          </button>
          <button className="lp-product" onClick={() => onLaunch('race-setup')}>
            <h4>Race</h4>
            <p>Get in a car and race the same field you just validated.</p>
          </button>
        </div>
      </section>

      {/* ------------------------------------------------ autonomy */}
      <section className="lp-section" id="autonomy">
        <div className="lp-split">
          <div>
            <div className="lp-label">Autonomy</div>
            <h2>Every car runs the same seven-stage stack</h2>
            <p className="lede" style={{ fontSize: 15 }}>
              There is no machine learning in any of it. Every stage is a function you can open
              and read, which is most of the reason the validation means anything. Each car runs
              its own Vehicle OS hosting the stack at 60 Hz against 240 Hz vehicle dynamics.
            </p>
            <div className="lp-stages">
              <div className="lp-stage"><span className="i">1</span><b>Localization</b><span>Frenet frame: s, lateral offset, heading error</span></div>
              <div className="lp-stage"><span className="i">2</span><b>Perception</b><span>nearby vehicles, corners ahead, surface</span></div>
              <div className="lp-stage"><span className="i">3</span><b>Prediction</b><span>3 s rollouts of surrounding traffic</span></div>
              <div className="lp-stage"><span className="i">4</span><b>Path planning</b><span>racing line, overtakes, recovery — receding horizon</span></div>
              <div className="lp-stage"><span className="i">5</span><b>Speed planning</b><span>profile + braking horizon + curvature governor</span></div>
              <div className="lp-stage"><span className="i">6</span><b>Control</b><span>curvature feedforward + Stanley feedback, TC/ABS</span></div>
              <div className="lp-stage"><span className="i">7</span><b>Safety</b><span>predicted-contact braking, limits, recovery, halt</span></div>
            </div>
          </div>
          <div>
            <figure className="lp-shot">
              <img src="/shots/autonomy.png" alt="Selected agent with the Self-Driving System inspector: localization, perception, prediction, planning, control, safety" />
            </figure>
            <div className="lp-caption">Self-Driving System inspector — every value is the live state of the selected agent.</div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ validation */}
      <section className="lp-section" id="validation">
        <div className="lp-split rev">
          <div className="lp-terminal">{VALIDATE_OUTPUT}</div>
          <div>
            <div className="lp-label">Validation</div>
            <h2>Every run reproduces exactly</h2>
            <p className="lede" style={{ fontSize: 15 }}>
              The same configuration and seed produce the same run down to the digit. Python
              launches seeded batches against the headless TypeScript simulator, computes metrics
              from the telemetry that comes back, and issues PASS, WARN or FAIL. Re-run a stored
              baseline against unchanged code and every delta lands on zero. Touch the planner and
              they stop being zero.
            </p>
            <div style={{ height: 14 }} />
            <div className="lp-terminal" style={{ fontSize: 11.5 }}>{REGRESSION_OUTPUT}</div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ tracks */}
      <section className="lp-section" id="tracks">
        <div className="lp-label">Tracks</div>
        <h2>How a circuit becomes an environment</h2>
        <p className="lede" style={{ fontSize: 15 }}>
          A track starts as sparse control points with widths, elevation and banking. The spline
          centerline, boundaries, curbs, checkpoints, sectors, corner detection, racing line and
          speed profile are all compiled from that, and thirteen geometry gates run over the result
          before an agent is allowed to drive it. These five ship in; Track Studio imports GeoJSON,
          KML, SVG and CSV centerlines.
        </p>
        <div style={{ height: 22 }} />
        <div className="lp-tracks">
          {trackRows.map(({ source, length, corners, ideal, verdict }) => (
            <div className="lp-track" key={source.id}>
              <div className="t-h">
                <b>{source.name}</b>
                <span className={`lp-badge ${verdict === 'pass' ? 'pass' : 'warn'}`}>{verdict.toUpperCase()}</span>
              </div>
              <TrackThumb source={source} width={200} height={96} color="#3a3e44" />
              <div className="stat"><span>length</span><span>{(length / 1000).toFixed(3)} km</span></div>
              <div className="stat"><span>corners</span><span>{corners}</span></div>
              <div className="stat"><span>ideal lap</span><span>{lapStr(ideal).slice(0, -2)}</span></div>
              {source.referenceLap && (
                <div className="stat"><span>real reference</span><span>~{lapStr(source.referenceLap).slice(0, -2)}</span></div>
              )}
              <div className="sparkline-label">Curvature</div>
              <TrackSparkline source={source} kind="kappa" width={200} height={26} color="#d81a20" />
              <div className="sparkline-label">Target speed</div>
              <TrackSparkline source={source} kind="speed" width={200} height={26} color="#14171a" />
            </div>
          ))}
        </div>
        <p className="lp-footnote">
          The circuits are traced from public map references, so the corner sequence, the character
          of each corner and the lap length are right, but none of it is survey data. The WARN badges
          above are the geometry gates flagging that approximation in the source data.
        </p>
      </section>

      {/* ------------------------------------------------ race */}
      <section className="lp-section" id="race">
        <div className="lp-split">
          <div>
            <div className="lp-label">Demonstration</div>
            <h2>Race the same agents</h2>
            <p className="lede" style={{ fontSize: 15 }}>
              Human input and the Self-Driving System implement the same Controller interface
              inside each car's Vehicle OS, so the physics engine has no idea which one is driving.
              The field you race is the same field the validation reports describe, with no
              rubber-banding to flatter you.
            </p>
            <div style={{ marginTop: 22 }}>
              <button className="lp-cta ghost" onClick={() => onLaunch('race-setup')}>Start a race</button>
            </div>
          </div>
          <div>
            <figure className="lp-shot">
              <img src="/shots/race.png" alt="Race mode: on the grid among the autonomous field" />
            </figure>
            <div className="lp-caption">Race mode — five-light start, timing tower with live intervals, replay with TV cameras.</div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ engineering */}
      <section className="lp-section" id="engineering">
        <div className="lp-label">Engineering</div>
        <h2>Performance</h2>
        <div style={{ height: 22 }} />
        <div className="lp-nums">
          <div className="lp-num"><div className="v">240<small>Hz</small></div><div className="k">vehicle dynamics: tire saturation, friction ellipse, aero, weight transfer</div></div>
          <div className="lp-num"><div className="v">60<small>Hz</small></div><div className="k">autonomy decision loop per agent</div></div>
          <div className="lp-num"><div className="v">634<small>×</small></div><div className="k">headless realtime factor, 4 agents on Monza (this machine)</div></div>
          <div className="lp-num"><div className="v">4.5<small>s</small></div><div className="k">wall time for 10 seeded validation scenarios, 6 workers</div></div>
          <div className="lp-num"><div className="v">231<small>KB</small></div><div className="k">gzipped browser bundle, three runtime dependencies</div></div>
          <div className="lp-num"><div className="v">0.07<small>s</small></div><div className="k">lap sigma across a clean 10-run Monza batch</div></div>
        </div>
        <div style={{ height: 30 }} />
        <div className="lp-arch">{ARCH}</div>
        <p className="lp-footnote">
          Some things it does not do. Circuits are approximate unless you import precise geometry.
          The vehicle is a single-track model with no individual wheel loads or tire temperature.
          Sensing is geometric, so there is no modelled camera or lidar. Aero is simplified and has
          no dirty air. This is browser-grade simulation, a long way from automotive HIL.
        </p>
      </section>

      {/* ------------------------------------------------ footer */}
      <footer className="lp-footer">
        <div className="fine">
          <code>npm install &amp;&amp; npm run dev</code> · headless: <code>npm run sim -- --track monza --seed 42</code> ·
          batch: <code>python -m autodrome validate monza</code>
        </div>
        <div style={{ display: 'flex', gap: 20, alignItems: 'center' }}>
          <a href={GITHUB} target="_blank" rel="noreferrer">GitHub ↗</a>
          <a onClick={onToggleMute}>sound {muted ? 'off' : 'on'}</a>
        </div>
      </footer>
    </div>
  );
}
