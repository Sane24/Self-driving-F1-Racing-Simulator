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
        <span className="lp-wordmark">AUTO<b>DROME</b></span>
        <a onClick={nav('platform')}>Platform</a>
        <a onClick={nav('autonomy')}>Autonomy</a>
        <a onClick={nav('validation')}>Validation</a>
        <a onClick={nav('tracks')}>Tracks</a>
        <a onClick={nav('engineering')}>Engineering</a>
        <span className="spacer" />
        <a href={GITHUB} target="_blank" rel="noreferrer">GitHub ↗</a>
        <button className="lp-cta" onClick={() => onLaunch('sim')}>Launch Simulator</button>
      </nav>

      {/* ------------------------------------------------ hero */}
      <section className="lp-section" style={{ paddingTop: 'clamp(40px, 6vw, 80px)' }}>
        <div className="lp-hero-grid">
          <div>
            <div className="lp-kicker">Closed-loop autonomy simulator</div>
            <h1>Self-Driving F1<br />Simulation &amp;<br />Track Validation</h1>
            <p className="lede">
              AUTODROME turns Formula circuits into structured simulation environments, runs
              inspectable self-driving agents through a seven-stage driving stack, and validates
              their behavior with deterministic scenario testing, in the browser and in batch.
            </p>
            <div style={{ display: 'flex', gap: 12, marginTop: 26, flexWrap: 'wrap' }}>
              <button className="lp-cta" onClick={() => onLaunch('sim')}>Launch Simulator</button>
              <button className="lp-cta ghost" onClick={() => onLaunch('validation')}>Run a validation</button>
            </div>
            <div style={{ marginTop: 22, fontFamily: 'var(--mono)', fontSize: 11.5, color: '#6a6e76', lineHeight: 1.8 }}>
              240 Hz vehicle dynamics · 60 Hz autonomy loop · deterministic seeds<br />
              headless at 290-630x realtime · Python batch validation
            </div>
          </div>
          <figure className="lp-shot" style={{ margin: 0 }}>
            <img src="/shots/hero.png" alt="Simulation Lab: autonomous agents on Monza with racing line, braking zones, predictions, and the Self-Driving System inspector" />
            <span className="lp-annot" style={{ top: '15%', right: '3.5%' }}>SDS decision loop · 60 Hz</span>
            <span className="lp-annot" style={{ bottom: '26%', left: '20%' }}>braking zone · derived from the speed profile</span>
            <span className="lp-annot" style={{ top: '50%', right: '3.5%' }}>prediction · 3 s rollouts, min gaps</span>
            <figcaption>Simulation Lab · Monza · 6 autonomous agents · seed 42 · real capture</figcaption>
          </figure>
        </div>
      </section>

      <div className="lp-section" style={{ paddingTop: 0, paddingBottom: 0 }}><hr className="lp-rule" /></div>

      {/* ------------------------------------------------ pillars + products */}
      <section className="lp-section" id="platform">
        <div className="lp-pillars">
          <div className="lp-pillar">
            <div className="n">01</div>
            <h3>SIMULATE</h3>
            <p>Closed-loop autonomous Formula agents in structured 3D environments. Fixed-timestep physics, reproducible seeds, 0.25-8x time scale, headless execution for batch work.</p>
          </div>
          <div className="lp-pillar">
            <div className="n">02</div>
            <h3>INSPECT</h3>
            <p>Every simulation tick exposes what each agent perceives, predicts, plans, and commands: eleven debug layers, a live stack inspector, telemetry playback with scrubbing.</p>
          </div>
          <div className="lp-pillar">
            <div className="n">03</div>
            <h3>VALIDATE</h3>
            <p>Deterministic scenarios turn behavior into verdicts: geometry gates, lap consistency, track limits, contacts, racing-line deviation, regression tables across code changes.</p>
          </div>
        </div>

        <div style={{ height: 30 }} />
        <div className="lp-products">
          <button className="lp-product" onClick={() => onLaunch('sim')}>
            <span className="mode">SIMULATE</span>
            <h4>Simulation Lab</h4>
            <p>Configure a scenario, watch the stack drive, inspect every module live.</p>
            <div className="go">Open →</div>
          </button>
          <button className="lp-product" onClick={() => onLaunch('validation')}>
            <span className="mode">VALIDATE</span>
            <h4>Track Validation</h4>
            <p>Geometry gates plus seeded dynamic runs; every incident opens in the replay.</p>
            <div className="go">Open →</div>
          </button>
          <button className="lp-product" onClick={() => onLaunch('editor')}>
            <span className="mode">BUILD</span>
            <h4>Track Studio</h4>
            <p>Trace or import a circuit; the structured environment is derived automatically.</p>
            <div className="go">Open →</div>
          </button>
          <button className="lp-product" onClick={() => onLaunch('race-setup')}>
            <span className="mode">DEMONSTRATE</span>
            <h4>Race</h4>
            <p>Race the same agents you validate. The physics cannot tell you apart.</p>
            <div className="go">Open →</div>
          </button>
        </div>
      </section>

      {/* ------------------------------------------------ autonomy */}
      <section className="lp-section" id="autonomy">
        <div className="lp-split">
          <div>
            <div className="lp-kicker">Closed-loop autonomy</div>
            <h2>A classical, inspectable seven-stage driving stack</h2>
            <p className="lede" style={{ fontSize: 15 }}>
              No learned black box: every decision is a readable function of the world state, which
              is what makes validation meaningful. Each car runs its own Vehicle OS hosting the
              Self-Driving System at 60 Hz against 240 Hz vehicle dynamics.
            </p>
            <div style={{ height: 18 }} />
            <div className="lp-stack-flow">
              <div className="lp-stage"><b>LOCALIZATION</b><span>Frenet frame: s, lateral offset, heading error</span></div>
              <div className="lp-stage"><b>PERCEPTION</b><span>nearby vehicles, corners ahead, surface</span></div>
              <div className="lp-stage hot"><b>PREDICTION</b><span>3 s rollouts of surrounding traffic</span></div>
              <div className="lp-stage"><b>PATH PLANNING</b><span>racing line, overtakes, recovery: receding horizon</span></div>
              <div className="lp-stage"><b>SPEED PLANNING</b><span>profile + braking horizon + curvature governor</span></div>
              <div className="lp-stage"><b>CONTROL</b><span>curvature feedforward + Stanley feedback, TC/ABS</span></div>
              <div className="lp-stage hot"><b>SAFETY</b><span>predicted-contact braking, limits, recovery, halt</span></div>
            </div>
          </div>
          <figure className="lp-shot" style={{ margin: 0 }}>
            <img src="/shots/autonomy.png" alt="Selected agent with the Self-Driving System inspector: localization, perception, prediction, planning, control, safety" />
            <figcaption>Self-Driving System inspector · every value is the live state of the selected agent</figcaption>
          </figure>
        </div>
      </section>

      {/* ------------------------------------------------ validation */}
      <section className="lp-section" id="validation">
        <div className="lp-split rev">
          <div className="lp-terminal">{VALIDATE_OUTPUT}</div>
          <div>
            <div className="lp-kicker">Validate, don't just simulate</div>
            <h2>Deterministic scenarios, honest verdicts</h2>
            <p className="lede" style={{ fontSize: 15 }}>
              Identical configuration and seed reproduce the identical run, to the digit. The
              Python layer orchestrates seeded batches against the same headless TypeScript
              simulator, computes metrics from telemetry, and issues PASS / WARN / FAIL verdicts.
              Re-running a baseline on unchanged code yields a regression table of true zeros;
              change the planner and the deltas are real.
            </p>
            <div style={{ height: 14 }} />
            <div className="lp-terminal" style={{ fontSize: 11.5 }}>{REGRESSION_OUTPUT}</div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ tracks */}
      <section className="lp-section" id="tracks">
        <div className="lp-kicker">Tracks as structured environments</div>
        <h2>Circuits are simulation data, not art</h2>
        <p className="lede" style={{ fontSize: 15 }}>
          Sparse control points become a full environment: spline centerline, boundaries, curbs,
          checkpoints, sectors, corner detection, an optimized racing line, and a physics-derived
          speed profile. Thirteen geometry gates judge every track before an agent ever drives it.
          These five ship in; Track Studio imports GeoJSON, KML, SVG, and CSV centerlines.
        </p>
        <div style={{ height: 22 }} />
        <div className="lp-tracks">
          {trackRows.map(({ source, length, corners, ideal, verdict }) => (
            <div className="lp-track" key={source.id}>
              <div className="t-h">
                <b>{source.name}</b>
                <span className={`lp-badge ${verdict === 'pass' ? 'pass' : 'warn'}`}>{verdict.toUpperCase()}</span>
              </div>
              <TrackThumb source={source} width={200} height={96} />
              <div className="stat"><span>length</span><span>{(length / 1000).toFixed(3)} km</span></div>
              <div className="stat"><span>corners</span><span>{corners}</span></div>
              <div className="stat"><span>ideal lap</span><span>{lapStr(ideal).slice(0, -2)}</span></div>
              {source.referenceLap && (
                <div className="stat"><span>real reference</span><span>~{lapStr(source.referenceLap).slice(0, -2)}</span></div>
              )}
              <div className="sparkline-label">|CURVATURE|</div>
              <TrackSparkline source={source} kind="kappa" width={200} height={26} color="#d81a20" />
              <div className="sparkline-label">TARGET SPEED</div>
              <TrackSparkline source={source} kind="speed" width={200} height={26} color="#16181a" />
            </div>
          ))}
        </div>
        <p style={{ fontSize: 12.5, color: '#6a6e76', marginTop: 14 }}>
          Geometry is recreated from public map references: correct corner sequence, character, and
          lap length, not survey data. The validator says so itself: the WARN badges above are the
          system honestly flagging its own approximations.
        </p>
      </section>

      {/* ------------------------------------------------ race */}
      <section className="lp-section" id="race">
        <div className="lp-split">
          <div>
            <div className="lp-kicker">Demonstration</div>
            <h2>Same agents. Now race them.</h2>
            <p className="lede" style={{ fontSize: 15 }}>
              The field you race is the field you validated: human input and the Self-Driving
              System implement the same Controller interface inside each car's Vehicle OS, so the
              physics engine cannot tell who is driving. Beating the stack is playing against the
              exact behavior the validation reports describe.
            </p>
            <div style={{ height: 16 }} />
            <div className="lp-arch" style={{ fontSize: 12.5 }}>{`      Vehicle physics · 240 Hz
              │
        Controller interface
          /           \\
      Human        Vehicle OS
     (keyboard)        │
                Self-Driving System`}</div>
            <div style={{ marginTop: 18 }}>
              <button className="lp-cta" onClick={() => onLaunch('race-setup')}>Start a race</button>
            </div>
          </div>
          <figure className="lp-shot" style={{ margin: 0 }}>
            <img src="/shots/race.png" alt="Race mode: on the grid among the autonomous field" />
            <figcaption>Race mode · five-light start, timing tower with live intervals, replay with TV cameras</figcaption>
          </figure>
        </div>
      </section>

      {/* ------------------------------------------------ engineering */}
      <section className="lp-section" id="engineering">
        <div className="lp-kicker">Engineering</div>
        <h2>Measured, not claimed</h2>
        <div style={{ height: 16 }} />
        <div className="lp-nums">
          <div className="lp-num"><div className="v">240 <small>Hz</small></div><div className="k">vehicle dynamics: tire saturation, friction ellipse, aero, weight transfer</div></div>
          <div className="lp-num"><div className="v">60 <small>Hz</small></div><div className="k">autonomy decision loop per agent</div></div>
          <div className="lp-num"><div className="v">634<small>x</small></div><div className="k">headless realtime factor, 4 agents on Monza (this machine)</div></div>
          <div className="lp-num"><div className="v">4.5 <small>s</small></div><div className="k">wall time for 10 seeded validation scenarios, 6 workers</div></div>
          <div className="lp-num"><div className="v">232 <small>KB</small></div><div className="k">gzipped browser bundle, three runtime dependencies</div></div>
          <div className="lp-num"><div className="v">0.07 <small>s</small></div><div className="k">lap sigma across a clean 10-run Monza batch</div></div>
        </div>
        <div style={{ height: 26 }} />
        <div className="lp-arch">{ARCH}</div>
        <p style={{ fontSize: 12.5, color: '#6a6e76', marginTop: 16, maxWidth: 720, lineHeight: 1.6 }}>
          Honest limitations: circuits are approximate recreations unless you import precise
          geometry; the vehicle is a single-track model, not multibody; the autonomy is classical
          planning and control, not learned; sensing is geometric, not physically modeled
          camera/lidar; and this is browser-grade simulation, not automotive HIL.
        </p>
      </section>

      {/* ------------------------------------------------ footer */}
      <footer className="lp-footer">
        <div className="fine">
          <b>Run it locally</b><br />
          <code>npm install &amp;&amp; npm run dev</code> · headless: <code>npm run sim -- --track monza --seed 42</code> ·
          batch: <code>python -m autodrome validate monza</code>
        </div>
        <div style={{ display: 'flex', gap: 18, alignItems: 'center' }}>
          <a href={GITHUB} target="_blank" rel="noreferrer" style={{ color: '#16181a', fontWeight: 700, fontSize: 13 }}>GitHub ↗</a>
          <a onClick={onToggleMute} style={{ color: '#6a6e76', fontSize: 12, cursor: 'pointer' }}>sound {muted ? 'off' : 'on'}</a>
          <button className="lp-cta" onClick={() => onLaunch('sim')}>Launch Simulator</button>
        </div>
      </footer>
    </div>
  );
}
