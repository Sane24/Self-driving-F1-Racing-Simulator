// Simulation Lab: the Tools for Vehicle Intelligence layer. Scenario control,
// Self-Driving System inspection, Vehicle OS status and commands, telemetry
// with playback, validation metrics, events.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { CameraMode } from '../render/engine';
import { DEFAULT_LAYERS, type LayerName } from '../render/overlays';
import { Session } from '../sim/session';
import { BUILTIN_TRACKS } from '../track/tracks';
import { loadCustomTracks } from '../track/customTracks';
import type { TrackSource } from '../track/types';
import { Bar, KV, Minimap, SpeedChart, VerdictChip, lapStr, useUiTick } from './components';
import { formatTime } from '../core/math';
import { SessionView } from './SessionView';
import type { RaceAudio } from '../audio/sound';

interface Props {
  onExit: () => void;
  audio: RaceAudio;
  initialTrackId?: string;
}

interface ScenarioCfg {
  trackId: string;
  aiCount: number;
  seed: number;
  grip: number;
  aggression: number;
  validationLaps: number;
  start: 'rolling' | 'grid';
}

const LAYER_LABELS: [LayerName, string][] = [
  ['racingLine', 'Racing line'],
  ['brakingZones', 'Braking zones'],
  ['apexes', 'Apexes'],
  ['corners', 'Corner labels'],
  ['centerline', 'Centerline'],
  ['boundaries', 'Track limits'],
  ['checkpoints', 'Checkpoints'],
  ['plannedPath', 'SDS planned path'],
  ['prediction', 'SDS prediction'],
  ['perception', 'Perception range'],
  ['trails', 'Trajectories'],
  ['tags', 'Car tags'],
];

export function SimLab({ onExit, audio, initialTrackId }: Props) {
  const customTracks = useMemo(() => loadCustomTracks(), []);
  const allTracks: TrackSource[] = useMemo(() => [...BUILTIN_TRACKS, ...customTracks], [customTracks]);

  const [cfg, setCfg] = useState<ScenarioCfg>({
    trackId: initialTrackId && allTracks.some((t) => t.id === initialTrackId) ? initialTrackId : allTracks[0].id,
    aiCount: 6,
    seed: 42,
    grip: 1,
    aggression: 1,
    validationLaps: 3,
    start: 'rolling',
  });
  const [resetCount, setResetCount] = useState(0);
  const [validationRun, setValidationRun] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);

  const session = useMemo(() => {
    const track = allTracks.find((t) => t.id === cfg.trackId) ?? allTracks[0];
    return new Session({
      mode: 'sim',
      track,
      aiCount: cfg.aiCount,
      laps: cfg.validationLaps,
      seed: cfg.seed,
      grip: cfg.grip,
      difficulty: 0.75,
      aggression: cfg.aggression,
      player: null,
      rollingStart: cfg.start === 'rolling',
      validation: validationRun,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg, resetCount, validationRun, allTracks]);

  const [layers, setLayers] = useState({ ...DEFAULT_LAYERS });
  const [camera, setCamera] = useState<CameraMode>('chase');
  const [focusId, setFocusId] = useState(0);
  const [tab, setTab] = useState<'sds' | 'os' | 'telemetry' | 'metrics' | 'events'>('sds');
  const [showChart, setShowChart] = useState(true);
  const [playback, setPlayback] = useState(false);
  const [playT, setPlayT] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [playSpeed, setPlaySpeed] = useState(1);
  const [reportDismissed, setReportDismissed] = useState(false);
  const [, setPulse] = useState(0);
  const tick = useUiTick(9);
  const speedRef = useRef(1);

  // Telemetry playback clock.
  useEffect(() => {
    if (!playback || !playing) return;
    let raf = 0;
    let last = performance.now();
    const step = () => {
      raf = requestAnimationFrame(step);
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      setPlayT((t) => {
        const { start, end } = session.replay.duration;
        let next = t + dt * playSpeed;
        if (next > end) next = start;
        return Math.max(start, next);
      });
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playback, playing, playSpeed, session]);

  const enterPlayback = () => {
    session.paused = true;
    setPlayT(session.replay.duration.end);
    setPlaying(false);
    setPlayback(true);
  };
  const exitPlayback = () => {
    setPlayback(false);
    session.paused = false;
  };

  const cars = session.world.cars;
  const focusCar = cars[Math.min(focusId, cars.length - 1)];
  const stack = focusCar ? session.stackDebug(focusCar.id) : null;

  const setLayer = (name: LayerName, on: boolean) => setLayers((l) => ({ ...l, [name]: on }));

  const applyCfg = (partial: Partial<ScenarioCfg>) => {
    setValidationRun(false);
    setReportDismissed(false);
    setPlayback(false);
    setCfg((c) => ({ ...c, ...partial }));
  };

  const showReport = validationRun && session.validationComplete && !reportDismissed;

  return (
    <div className="app">
      <SessionView
        session={session}
        cameraMode={camera}
        focusId={focusId}
        layers={layers}
        audio={audio}
        replayT={playback ? playT : null}
      />

      {/* Top bar: scenario controls. Rarely-touched settings live behind Setup. */}
      <div className="sim-topbar panel" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
        <button className="btn small" onClick={onExit}>
          ← Autodrome
        </button>
        <select value={cfg.trackId} onChange={(e) => applyCfg({ trackId: e.target.value })}>
          {allTracks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
              {t.custom ? ' (custom)' : ''}
            </option>
          ))}
        </select>
        <span className="label">Cars</span>
        <select value={cfg.aiCount} onChange={(e) => applyCfg({ aiCount: Number(e.target.value) })}>
          {[1, 2, 4, 6, 8, 10, 12].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <input
          type="range"
          min={0}
          max={5}
          step={1}
          defaultValue={2}
          style={{ width: 90 }}
          title="Time scale"
          onChange={(e) => {
            const scale = [0.25, 0.5, 1, 2, 4, 8][Number(e.target.value)];
            speedRef.current = scale;
            session.timeScale = scale;
            setPulse((p) => p + 1);
          }}
        />
        <span className="mono" style={{ width: 38 }}>
          {session.timeScale}x
        </span>
        <button
          className="btn small"
          onClick={() => {
            session.paused = !session.paused;
            setPulse((p) => p + 1);
          }}
        >
          {session.paused ? '▶ Run' : '❚❚ Pause'}
        </button>
        <button className="btn small" onClick={() => setResetCount((c) => c + 1)}>
          ↺ Reset
        </button>
        <button className={`btn small ${setupOpen ? 'active' : ''}`} onClick={() => setSetupOpen((o) => !o)}>
          Setup {setupOpen ? '▴' : '▾'}
        </button>
        <button
          className="btn small primary"
          onClick={() => {
            setReportDismissed(false);
            setValidationRun(true);
            setResetCount((c) => c + 1);
          }}
        >
          Run Validation
        </button>
        <button
          className={`btn small ${playback ? 'active' : ''}`}
          title="Telemetry playback: scrub through everything recorded this session"
          onClick={() => (playback ? exitPlayback() : enterPlayback())}
        >
          ⏮ Playback
        </button>
        </div>
        {setupOpen && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            <span className="label">Start</span>
            <select value={cfg.start} onChange={(e) => applyCfg({ start: e.target.value as 'rolling' | 'grid' })}>
              <option value="rolling">rolling</option>
              <option value="grid">grid</option>
            </select>
            <span className="label">Grip</span>
            <select value={cfg.grip} onChange={(e) => applyCfg({ grip: Number(e.target.value) })}>
              <option value={1}>Dry</option>
              <option value={0.86}>Damp</option>
            </select>
            <span className="label">Seed</span>
            <input
              type="number"
              style={{ width: 76 }}
              value={cfg.seed}
              onChange={(e) => applyCfg({ seed: Number(e.target.value) || 0 })}
            />
            <span className="label">Validation laps</span>
            <select
              value={cfg.validationLaps}
              onChange={(e) => setCfg((c) => ({ ...c, validationLaps: Number(e.target.value) }))}
            >
              {[2, 3, 5, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Layer branding */}
      <div
        className="panel"
        style={{
          position: 'absolute',
          left: 14,
          top: 14,
          zIndex: 6,
          padding: '7px 12px',
          fontSize: 10.5,
          fontWeight: 800,
          letterSpacing: '0.13em',
          color: 'var(--text-dim)',
        }}
      >
        TOOLS FOR VEHICLE INTELLIGENCE
      </div>

      {/* Camera switcher: always visible at the bottom of the viewport */}
      <div
        className="panel"
        style={{
          position: 'absolute',
          bottom: 14,
          left: 'calc(50% + 170px)',
          transform: 'translateX(-50%)',
          zIndex: 7,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '7px 10px',
        }}
      >
        <span className="label" style={{ marginRight: 2 }}>Camera</span>
        {(['chase', 'tv', 'orbit', 'top'] as CameraMode[]).map((c) => (
          <button key={c} className={`btn small ${camera === c ? 'active' : ''}`} onClick={() => setCamera(c)}>
            {c.toUpperCase()}
          </button>
        ))}
      </div>

      {/* Layers + focus */}
      <div className="layers-panel panel">
        <div className="section-title">Layers</div>
        {LAYER_LABELS.map(([name, label]) => (
          <label key={name} className="layer-row">
            <input type="checkbox" checked={layers[name]} onChange={(e) => setLayer(name, e.target.checked)} />
            {label}
          </label>
        ))}
        <div className="section-title">Follow</div>
        <select
          style={{ width: '100%' }}
          value={focusCar?.id ?? 0}
          onChange={(e) => setFocusId(Number(e.target.value))}
        >
          {cars.map((c) => (
            <option key={c.id} value={c.id}>
              {c.short} · {c.name}
            </option>
          ))}
        </select>
        <div style={{ marginTop: 10 }}>
          <Minimap session={session} focusId={focusCar?.id ?? -1} tick={tick} size={164} onPickCar={setFocusId} />
        </div>
      </div>

      {/* Right side panel */}
      <div className="side-panel panel">
        <div className="side-tabs">
          {(['sds', 'os', 'telemetry', 'metrics', 'events'] as const).map((t) => (
            <div key={t} className={`side-tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
              {t === 'sds' ? 'SDS' : t === 'os' ? 'Vehicle OS' : t}
            </div>
          ))}
        </div>
        <div className="side-body">
          {tab === 'sds' && stack && focusCar && <StackTab stack={stack} car={focusCar} session={session} />}
          {tab === 'sds' && !stack && focusCar && (
            <div style={{ color: 'var(--text-dim)', fontSize: 12.5 }}>
              This car is driven manually; there is no Self-Driving System to inspect. Pick an autonomous car.
            </div>
          )}
          {tab === 'os' && focusCar && <OSTab session={session} carId={focusCar.id} tick={tick} />}
          {tab === 'telemetry' && focusCar && <TelemetryTab session={session} carId={focusCar.id} tick={tick} />}
          {tab === 'metrics' && <MetricsTab session={session} />}
          {tab === 'events' && <EventsTab session={session} />}
        </div>
      </div>

      {/* Bottom chart */}
      {showChart && focusCar && (
        <div className="hud-bottom-left panel" style={{ padding: 8, left: 220 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
            <span className="label">Speed trace · {focusCar.short}</span>
            <button className="btn small" onClick={() => setShowChart(false)}>
              hide
            </button>
          </div>
          <SpeedChart session={session} carId={focusCar.id} width={520} height={150} tick={tick} />
        </div>
      )}
      {!showChart && (
        <div className="hud-bottom-left" style={{ left: 220 }}>
          <button className="btn small" onClick={() => setShowChart(true)}>
            Speed trace
          </button>
        </div>
      )}

      {/* Telemetry playback controls */}
      {playback && (
        <div
          className="panel"
          style={{
            position: 'absolute',
            bottom: 16,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 9,
            padding: '10px 16px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            width: 'min(760px, 88vw)',
          }}
        >
          <span className="label">Playback</span>
          <button className="btn small" onClick={() => setPlaying((pl) => !pl)}>
            {playing ? '❚❚' : '▶'}
          </button>
          <input
            type="range"
            style={{ flex: 1 }}
            min={session.replay.duration.start}
            max={session.replay.duration.end}
            step={0.05}
            value={playT}
            onChange={(e) => setPlayT(Number(e.target.value))}
          />
          <span className="mono" style={{ width: 70 }}>
            {formatTime(Math.max(0, playT - session.replay.duration.start)).slice(0, -4)}
          </span>
          <select value={playSpeed} onChange={(e) => setPlaySpeed(Number(e.target.value))}>
            {[0.25, 0.5, 1, 2, 4].map((sp) => (
              <option key={sp} value={sp}>
                {sp}x
              </option>
            ))}
          </select>
          <button className="btn small primary" onClick={exitPlayback}>
            ← Live
          </button>
        </div>
      )}

      {/* Validation report modal */}
      {showReport && (
        <div className="modal-overlay fade-in">
          <div className="modal-box panel">
            <ValidationReport session={session} onClose={() => setReportDismissed(true)} />
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ tabs

function StackTab({ stack, car, session }: { stack: NonNullable<ReturnType<Session['stackDebug']>>; car: import('../physics/world').Car; session: Session }) {
  const loc = stack.localization;
  const per = stack.perception;
  const pred = stack.prediction;
  const plan = stack.planning;
  const spd = stack.speed;
  const ctl = stack.control;
  const safe = stack.safety;
  const stage = (label: string, value: string, hot = false) => (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        textAlign: 'center',
        padding: '5px 2px',
        borderRadius: 6,
        background: hot ? 'rgba(225,6,0,0.16)' : 'rgba(255,255,255,0.05)',
        border: `1px solid ${hot ? 'rgba(225,6,0,0.5)' : 'var(--border)'}`,
      }}
    >
      <div style={{ fontSize: 8.5, letterSpacing: '0.08em', color: 'var(--text-dim)', fontWeight: 800 }}>{label}</div>
      <div className="mono" style={{ fontSize: 10, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {value}
      </div>
    </div>
  );
  return (
    <div>
      <div className="section-title">Decision loop · 60 Hz</div>
      <div style={{ display: 'flex', gap: 4, alignItems: 'stretch', marginBottom: 4 }}>
        {stage('SENSE', `${per.detected.length} veh`)}
        {stage('PREDICT', `${pred.tracks.length} trk`)}
        {stage('PLAN', plan.state.toUpperCase(), plan.state === 'recovery' || plan.state === 'pit')}
        {stage('SPEED', `${(spd.vTarget * 3.6).toFixed(0)}`, !!safe.intervention)}
        {stage('ACT', ctl.brake > 0.05 ? 'BRK' : ctl.throttle > 0.05 ? 'THR' : 'COAST')}
      </div>

      <div className="section-title">Localization</div>
      <KV k="track position s" v={`${loc.s.toFixed(1)} m`} />
      <KV k="lateral offset d" v={`${loc.d.toFixed(2)} m`} />
      <KV k="heading error" v={`${((loc.headingErr * 180) / Math.PI).toFixed(1)}°`} />
      <KV k="speed" v={`${(loc.speed * 3.6).toFixed(0)} km/h`} />

      <div className="section-title">Perception</div>
      <KV k="vehicles detected" v={per.detected.length} />
      {per.detected.slice(0, 4).map((d) => (
        <div key={d.id} className="kv" style={{ paddingLeft: 10 }}>
          <span className="k">
            #{d.id} {session.world.cars[d.id]?.short}
          </span>
          <span className="v">
            {d.gap > 0 ? '+' : ''}
            {d.gap.toFixed(1)} m · {(d.closing * 3.6).toFixed(0)} km/h cl.
          </span>
        </div>
      ))}
      <KV
        k="next corner"
        v={per.nextCorner ? `${per.nextCorner.name} in ${per.nextCorner.dist.toFixed(0)} m (${(per.nextCorner.vApex * 3.6).toFixed(0)} km/h)` : '-'}
      />
      <KV k="surface" v={per.surface} />

      <div className="section-title">Prediction · {stack.prediction.horizon.toFixed(1)} s horizon</div>
      {pred.tracks.length === 0 && <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>no vehicles in range</div>}
      {pred.tracks.slice(0, 4).map((tr) => {
        const last = tr.pts[tr.pts.length - 1];
        return (
          <div key={tr.id} className="kv" style={{ paddingLeft: 10 }}>
            <span className="k">
              #{tr.id} {session.world.cars[tr.id]?.short}
            </span>
            <span className="v">
              {last ? `${(last.v * 3.6).toFixed(0)} km/h @${stack.prediction.horizon.toFixed(0)}s` : '-'}
              {tr.minGap != null ? ` · min gap ${tr.minGap.toFixed(1)} m` : ''}
            </span>
          </div>
        );
      })}

      <div className="section-title">Path planning</div>
      <KV k="state" v={plan.state.toUpperCase()} />
      <KV k="target offset" v={`${plan.targetOffset.toFixed(2)} m`} />
      <KV k="reason" v={plan.reason} />

      <div className="section-title">Speed planning</div>
      <KV k="target speed" v={`${(spd.vTarget * 3.6).toFixed(0)} km/h`} />
      <KV k="profile speed" v={`${(spd.vProfile * 3.6).toFixed(0)} km/h`} />
      <KV k="mode" v={spd.mode} />

      <div className="section-title">Control</div>
      <Bar label="throttle" value={ctl.throttle} color="var(--green)" />
      <Bar label="brake" value={ctl.brake} color="var(--red)" />
      <Bar
        label="steer"
        value={Math.abs(ctl.steer) / 0.42}
        color="var(--accent)"
        format={`${((ctl.steer * 180) / Math.PI).toFixed(1)}°`}
      />

      <div className="section-title">Safety supervisor</div>
      <KV k="intervention" v={safe.intervention ?? 'none'} />
      <KV k="total interventions" v={safe.interventions} />
      <KV k="off track" v={car.offTrack ? 'YES' : 'no'} />
    </div>
  );
}

function OSTab({ session, carId, tick }: { session: Session; carId: number; tick: number }) {
  const car = session.world.cars[carId];
  const os = session.os.get(carId);
  const [, force] = useState(0);
  if (!car || !os) return null;
  const st = car.st;
  const modeColor =
    os.mode === 'manual'
      ? 'var(--yellow)'
      : os.mode === 'recovery' || os.mode === 'pit'
        ? '#ff6b66'
        : os.mode === 'overtake'
          ? 'var(--accent)'
          : 'var(--green)';
  return (
    <div>
      <div className="section-title">Onboard runtime</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span
          className="chip"
          style={{ background: 'rgba(255,255,255,0.07)', color: modeColor, fontSize: 12, padding: '4px 10px' }}
        >
          {os.mode.toUpperCase()}
        </span>
        <span style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
          {os.sds ? 'autonomous · Self-Driving System' : 'manual · human driver'}
        </span>
      </div>
      <KV k="uptime" v={`${os.uptime.toFixed(1)} s`} />
      <KV k="decision loop" v={os.sds ? `${Math.round(os.loopHz)} Hz` : `${Math.round(os.loopHz)} Hz (input)`} />

      <div className="section-title">Vehicle state</div>
      <KV k="speed" v={`${(st.vx * 3.6).toFixed(0)} km/h`} />
      <KV k="gear" v={st.reversing ? 'R' : st.gear} />
      <KV k="track position" v={`s ${car.frenet.s.toFixed(0)} m · lap ${Math.max(1, car.lap + 1)}`} />
      <KV k="lateral offset" v={`${car.frenet.d.toFixed(2)} m`} />
      <KV k="surface" v={car.surface} />
      <KV k="grip condition" v={`${Math.round(st.surfaceMu * 100)}%`} />

      <div className="section-title">Health</div>
      <Bar label="aero" value={os.health.aero} color={os.health.aero > 0.95 ? 'var(--green)' : os.health.aero > 0.88 ? 'var(--yellow)' : '#ff6b66'} />
      <Bar label="power" value={os.health.power} color={os.health.power > 0.98 ? 'var(--green)' : 'var(--yellow)'} />
      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
        impacts shed downforce and peak power; damage is applied to the physics model
      </div>

      <div className="section-title">Control outputs</div>
      <Bar label="throttle" value={st.throttle} color="var(--green)" />
      <Bar label="brake" value={st.brake} color="var(--red)" />
      <Bar
        label="steer"
        value={Math.abs(st.steer) / 0.42}
        color="var(--accent)"
        format={`${((st.steer * 180) / Math.PI).toFixed(1)}°`}
      />

      {os.sds && (
        <>
          <div className="section-title">Operator commands</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className={`btn small ${os.halted ? '' : 'active'}`}
              disabled={!os.halted}
              onClick={() => {
                os.commandHalt(false);
                force((n) => n + 1);
              }}
            >
              ▶ Resume
            </button>
            <button
              className={`btn small ${os.halted ? 'active' : ''}`}
              disabled={os.halted}
              onClick={() => {
                os.commandHalt(true);
                force((n) => n + 1);
              }}
            >
              ⏸ Halt at edge
            </button>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
            halt sends the SDS into pit/debug mode: it pulls off the racing line and stops safely
          </div>
        </>
      )}

      <div className="section-title">Onboard event log</div>
      {os.events.length === 0 && <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>no events recorded</div>}
      {[...os.events]
        .reverse()
        .slice(0, 14)
        .map((e, i) => (
          <div key={i} className="event-row">
            <span className="event-t">{e.t.toFixed(1)}s</span>
            <span style={{ color: e.type === 'damage' ? '#ff6b66' : e.type === 'command' ? 'var(--accent)' : 'var(--text-dim)', minWidth: 62 }}>
              {e.type}
            </span>
            <span>{e.text}</span>
          </div>
        ))}
    </div>
  );
}

function TelemetryTab({ session, carId, tick }: { session: Session; carId: number; tick: number }) {
  const car = session.world.cars[carId];
  if (!car) return null;
  const st = car.st;
  const book = session.lapTable().find((r) => r.car.id === carId);
  return (
    <div>
      <div className="section-title">Vehicle</div>
      <KV k="speed" v={`${(st.vx * 3.6).toFixed(1)} km/h`} />
      <KV k="gear" v={st.gear} />
      <KV k="rpm" v={`${Math.round(st.rpm * 11000)}`} />
      <KV k="slip front" v={`${((st.slipF * 180) / Math.PI).toFixed(1)}°`} />
      <KV k="slip rear" v={`${((st.slipR * 180) / Math.PI).toFixed(1)}°`} />
      <KV k="long. accel" v={`${(st.axSmooth / 9.81).toFixed(2)} g`} />
      <KV k="lat. accel" v={`${(st.aySmooth / 9.81).toFixed(2)} g`} />
      <KV k="surface" v={car.surface} />
      <div className="section-title">Inputs</div>
      <Bar label="throttle" value={st.throttle} color="var(--green)" />
      <Bar label="brake" value={st.brake} color="var(--red)" />
      <Bar
        label="steer"
        value={Math.abs(st.steer) / 0.42}
        color="var(--accent)"
        format={`${((st.steer * 180) / Math.PI).toFixed(1)}°`}
      />
      <div className="section-title">Laps</div>
      <table className="table">
        <thead>
          <tr>
            <th>Lap</th>
            <th>Time</th>
            <th>Avg</th>
            <th>Dev</th>
            <th>Ok</th>
          </tr>
        </thead>
        <tbody>
          {(book?.laps ?? [])
            .slice(-8)
            .reverse()
            .map((l) => (
              <tr key={l.lap}>
                <td>{l.lap}</td>
                <td>{lapStr(l.time)}</td>
                <td>{(l.avgSpeed * 3.6).toFixed(0)}</td>
                <td>{l.deviationRms.toFixed(2)}m</td>
                <td>{l.valid ? '✓' : '✗'}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

function MetricsTab({ session }: { session: Session }) {
  const snaps = session.metricsSnapshots();
  return (
    <div>
      <div className="section-title">Validation metrics</div>
      {snaps.map((s) => {
        const car = session.world.cars[s.carId];
        return (
          <div key={s.carId} style={{ marginBottom: 12, paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span style={{ fontWeight: 800 }}>
                <span style={{ color: car.color }}>■</span> {car.short} · {car.name}
              </span>
              <VerdictChip verdict={s.verdict} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 12 }}>
              <KV k="laps (valid)" v={s.lapsDone} />
              <KV k="best lap" v={lapStr(s.best)} />
              <KV k="consistency" v={s.stdPct != null ? `±${s.stdPct.toFixed(2)}%` : '-'} />
              <KV k="line RMS" v={s.deviationRms != null ? `${s.deviationRms.toFixed(2)} m` : '-'} />
              <KV k="off-tracks" v={s.offTracks} />
              <KV k="contacts" v={s.collisions + s.walls} />
              <KV k="overtakes" v={`${s.overtakesDone}/${s.overtakesAttempted}`} />
              <KV k="interventions" v={s.interventions} />
              <KV k="apex speed" v={s.apexRatio != null ? `${(s.apexRatio * 100).toFixed(0)}%` : '-'} />
              <KV k="brake point" v={s.brakeDelta != null ? `${s.brakeDelta > 0 ? '+' : ''}${s.brakeDelta.toFixed(0)} m` : '-'} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function EventsTab({ session }: { session: Session }) {
  const events = [...session.events].reverse().slice(0, 120);
  const color = (type: string) =>
    type === 'collision' || type === 'wall' || type === 'reset'
      ? '#ff6b66'
      : type === 'offtrack' || type === 'safety' || type === 'recovery'
        ? 'var(--yellow)'
        : type === 'overtake' || type === 'pass'
          ? 'var(--accent)'
          : type === 'fastlap'
            ? 'var(--purple)'
            : 'var(--text-dim)';
  return (
    <div>
      {events.map((e, i) => (
        <div key={i} className="event-row">
          <span className="event-t">{e.t.toFixed(1)}s</span>
          <span style={{ color: color(e.type), minWidth: 64 }}>{e.type}</span>
          <span>{e.text}</span>
        </div>
      ))}
      {events.length === 0 && <div style={{ color: 'var(--text-dim)' }}>No events yet.</div>}
    </div>
  );
}

function ValidationReport({ session, onClose }: { session: Session; onClose: () => void }) {
  const snaps = session.metricsSnapshots();
  const overall = snaps.every((s) => s.verdict === 'PASS')
    ? 'PASS'
    : snaps.some((s) => s.verdict === 'FAIL')
      ? 'FAIL'
      : 'WARN';
  const download = () => {
    const report = {
      generated: new Date().toISOString(),
      track: session.cfg.track.name,
      seed: session.cfg.seed,
      grip: session.cfg.grip,
      lapsTarget: session.cfg.laps,
      overall,
      cars: snaps.map((s) => ({ ...s, driver: session.world.cars[s.carId]?.name })),
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `validation-${session.cfg.track.id}-seed${session.cfg.seed}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 22, fontWeight: 900, fontStyle: 'italic' }}>
            VALIDATION REPORT <VerdictChip verdict={overall as 'PASS'} />
          </div>
          <div style={{ color: 'var(--text-dim)', fontSize: 12.5 }}>
            {session.cfg.track.name} · {session.cfg.laps} laps per agent · seed {session.cfg.seed} ·{' '}
            {session.cfg.grip === 1 ? 'dry' : 'damp'} · deterministic replay available with same seed
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn small" onClick={download}>
            Export JSON
          </button>
          <button className="btn small primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Agent</th>
            <th>Best</th>
            <th>Mean</th>
            <th>Consist.</th>
            <th>Line RMS</th>
            <th>Off</th>
            <th>Contact</th>
            <th>Resets</th>
            <th>OT</th>
            <th>Verdict</th>
          </tr>
        </thead>
        <tbody>
          {snaps.map((s) => (
            <tr key={s.carId}>
              <td>
                <span style={{ color: session.world.cars[s.carId].color }}>■</span> {session.world.cars[s.carId].short}
              </td>
              <td>{lapStr(s.best)}</td>
              <td>{lapStr(s.mean)}</td>
              <td>{s.stdPct != null ? `±${s.stdPct.toFixed(2)}%` : '-'}</td>
              <td>{s.deviationRms?.toFixed(2) ?? '-'} m</td>
              <td>{s.offTracks}</td>
              <td>{s.collisions + s.walls}</td>
              <td>{s.resets}</td>
              <td>
                {s.overtakesDone}/{s.overtakesAttempted}
              </td>
              <td>
                <VerdictChip verdict={s.verdict} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ marginTop: 10, fontSize: 12, color: 'var(--text-dim)' }}>
        {snaps.flatMap((s) => s.notes.map((n) => `${session.world.cars[s.carId].short}: ${n}`)).join(' · ')}
      </div>
    </div>
  );
}
