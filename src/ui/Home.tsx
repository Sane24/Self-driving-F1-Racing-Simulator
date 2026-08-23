// The landing page: a dark launcher in the same visual language as the
// simulator itself. Every number, terminal block, and screenshot is a real
// output of the software; nothing is decorative fiction.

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

// Real output, pasted from an actual run of this repository (2026-08-23).
const VALIDATE_OUTPUT = `$ autodrome validate monza --runs 10 --workers 6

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
        <span className="lp-wordmark">AUTODROME</span>
        <span className="spacer" />
        <a onClick={nav('autonomy')}>Autonomy</a>
        <a onClick={nav('tracks')}>Tracks</a>
        <a href={GITHUB} target="_blank" rel="noreferrer">GitHub ↗</a>
      </nav>

      {/* ------------------------------------------------ hero */}
      <section className="lp-section" style={{ paddingBottom: 28 }}>
        <div className="lp-hero">
          <h1>Self-driving F1</h1>
          <p className="lede">
            Autonomous Formula agents on real circuits. Watch the driving stack think,
            validate it with deterministic scenarios, then get in a car and race it.
          </p>
          <div style={{ marginTop: 30 }}>
            <button className="lp-cta big" onClick={() => onLaunch('sim')}>Launch simulator</button>
          </div>
          <div className="lp-facts">
            240 Hz physics · 60 Hz autonomy · deterministic seeds
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ the three modes */}
      <section className="lp-section" style={{ paddingTop: 0 }}>
        <div className="lp-modes">
          <button className="lp-mode" onClick={() => onLaunch('sim')}>
            <img src="/shots/hero.png" alt="Simulation Lab: an overtake on Monza with the driving stack inspector open" />
            <div className="body">
              <h4>Simulation Lab</h4>
              <p>Run a scenario and inspect every stage of the stack while it drives.</p>
            </div>
          </button>
          <button className="lp-mode" onClick={() => onLaunch('validation')}>
            <img src="/shots/validation.png" style={{ objectPosition: '0% 12%' }} alt="Track Validation: geometry gates and a seeded dynamic run" />
            <div className="body">
              <h4>Track Validation</h4>
              <p>Geometry gates and seeded runs. Incidents open in the replay.</p>
            </div>
          </button>
          <button className="lp-mode" onClick={() => onLaunch('race-setup')}>
            <img src="/shots/race.png" alt="Race mode: on the grid among the autonomous field" />
            <div className="body">
              <h4>Race</h4>
              <p>Get in a car and race the same field you just validated.</p>
            </div>
          </button>
        </div>
        <button className="lp-mode-wide" onClick={() => onLaunch('editor')}>
          <b>Track Studio</b>
          <span>Trace a circuit or import GeoJSON, KML, SVG, CSV — the racing line, speed profile and geometry checks are derived automatically.</span>
          <span className="arrow">→</span>
        </button>
      </section>

      {/* ------------------------------------------------ autonomy */}
      <section className="lp-section" id="autonomy">
        <div className="lp-split">
          <div>
            <div className="lp-label">Autonomy</div>
            <h2>Every car runs the same seven-stage stack</h2>
            <p className="lede" style={{ fontSize: 15 }}>
              No machine learning. Every stage is a function you can open and read, at 60 Hz
              against 240 Hz vehicle dynamics.
            </p>
            <div className="lp-stages">
              <div className="lp-stage"><span className="i">1</span><b>Localization</b><span>Frenet frame: s, lateral offset, heading error</span></div>
              <div className="lp-stage"><span className="i">2</span><b>Perception</b><span>nearby vehicles, corners ahead, surface</span></div>
              <div className="lp-stage"><span className="i">3</span><b>Prediction</b><span>3 s rollouts of surrounding traffic</span></div>
              <div className="lp-stage"><span className="i">4</span><b>Path planning</b><span>racing line, overtakes, recovery</span></div>
              <div className="lp-stage"><span className="i">5</span><b>Speed planning</b><span>profile, braking horizon, curvature governor</span></div>
              <div className="lp-stage"><span className="i">6</span><b>Control</b><span>curvature feedforward, Stanley feedback, TC/ABS</span></div>
              <div className="lp-stage"><span className="i">7</span><b>Safety</b><span>predicted-contact braking, limits, recovery</span></div>
            </div>
          </div>
          <div>
            <figure className="lp-shot">
              <img src="/shots/autonomy.png" alt="The Self-Driving System inspector showing localization, perception, prediction, planning, control, and safety" />
            </figure>
            <div className="lp-caption">The inspector shows the live state of whichever agent you follow.</div>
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
              The same configuration and seed produce the same run down to the digit, so
              scenario batches give verdicts you can trust and regressions show up as real
              deltas instead of noise.
            </p>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ tracks */}
      <section className="lp-section" id="tracks">
        <div className="lp-label">Tracks</div>
        <h2>Five circuits, thirteen geometry gates</h2>
        <p className="lede" style={{ fontSize: 15 }}>
          Traced from public map references and checked before anyone drives them. The WARN
          badges are the gates flagging their own approximations.
        </p>
        <div style={{ height: 22 }} />
        <div className="lp-tracks">
          {trackRows.map(({ source, length, corners, ideal, verdict }) => (
            <div className="lp-track" key={source.id}>
              <div className="t-h">
                <b>{source.name}</b>
                <span className={`lp-badge ${verdict === 'pass' ? 'pass' : 'warn'}`}>{verdict.toUpperCase()}</span>
              </div>
              <TrackThumb source={source} width={200} height={96} color="#aab2ba" />
              <div className="stat"><span>length</span><span>{(length / 1000).toFixed(3)} km</span></div>
              <div className="stat"><span>corners</span><span>{corners}</span></div>
              <div className="stat"><span>ideal lap</span><span>{lapStr(ideal).slice(0, -2)}</span></div>
              {source.referenceLap && (
                <div className="stat"><span>real reference</span><span>~{lapStr(source.referenceLap).slice(0, -2)}</span></div>
              )}
              <div className="sparkline-label">Curvature</div>
              <TrackSparkline source={source} kind="kappa" width={200} height={26} color="#d81a20" />
              <div className="sparkline-label">Target speed</div>
              <TrackSparkline source={source} kind="speed" width={200} height={26} color="#c9ced4" />
            </div>
          ))}
        </div>
      </section>

      {/* ------------------------------------------------ closing CTA */}
      <section className="lp-section" style={{ textAlign: 'center', paddingTop: 20 }}>
        <button className="lp-cta big" onClick={() => onLaunch('sim')}>Launch simulator</button>
      </section>

      {/* ------------------------------------------------ footer */}
      <footer className="lp-footer">
        <div className="fine">AUTODROME</div>
        <div style={{ display: 'flex', gap: 20, alignItems: 'center' }}>
          <a href={GITHUB} target="_blank" rel="noreferrer">GitHub ↗</a>
          <a onClick={onToggleMute}>sound {muted ? 'off' : 'on'}</a>
        </div>
      </footer>
    </div>
  );
}
