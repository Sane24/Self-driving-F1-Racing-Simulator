// Track Validation: the VALIDATE pillar.
//
// Geometry gates run instantly against the structured track model; dynamic
// validation steps a full deterministic session in the background (the same
// Session class the Lab and Race use), then reports verdicts, persists a
// local history, and lets every incident be opened in the replay at its
// timestamp with the affected car focused.

import { useEffect, useMemo, useRef, useState } from 'react';
import { buildTrackModel } from '../track/builder';
import { validateTrackGeometry, idealLapSeconds, type GeometryReport } from '../track/validation';
import { BUILTIN_TRACKS } from '../track/tracks';
import { loadCustomTracks } from '../track/customTracks';
import type { TrackSource } from '../track/types';
import { Session, type SessionEvent } from '../sim/session';
import type { CameraMode } from '../render/engine';
import { SessionView } from './SessionView';
import { KV, Minimap, VerdictChip, lapStr } from './components';
import { formatTime } from '../core/math';

interface Props {
  onExit: () => void;
  initialTrackId?: string;
}

interface DynConfig {
  agents: number;
  laps: number;
  seed: number;
  start: 'rolling' | 'grid';
}

interface HistoryRow {
  ts: number;
  trackId: string;
  trackName: string;
  cfg: DynConfig;
  verdict: 'PASS' | 'WARN' | 'FAIL';
  bestLap: number | null;
  meanLap: number | null;
  offTracks: number;
  contacts: number;
  resets: number;
}

const HISTORY_KEY = 'autodrome.validationHistory.v1';

function loadHistory(): HistoryRow[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as HistoryRow[];
  } catch {
    return [];
  }
}

function saveHistory(rows: HistoryRow[]): void {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(rows.slice(0, 24)));
}

export function Validation({ onExit, initialTrackId }: Props) {
  const allTracks: TrackSource[] = useMemo(() => [...BUILTIN_TRACKS, ...loadCustomTracks()], []);
  const [trackId, setTrackId] = useState(
    initialTrackId && allTracks.some((t) => t.id === initialTrackId) ? initialTrackId : allTracks[0].id
  );
  const source = allTracks.find((t) => t.id === trackId) ?? allTracks[0];

  // Geometry report: instant, purely from the structured model.
  const geometry = useMemo(() => {
    const model = buildTrackModel(source, 1);
    return {
      report: validateTrackGeometry(model) as GeometryReport,
      length: model.length,
      corners: model.corners.length,
      ideal: idealLapSeconds(model),
    };
  }, [source]);

  const [cfg, setCfg] = useState<DynConfig>({ agents: 6, laps: 3, seed: 42, start: 'grid' });
  const [phase, setPhase] = useState<'idle' | 'running' | 'done'>('idle');
  const [progress, setProgress] = useState(0);
  const [session, setSession] = useState<Session | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>(loadHistory);
  const [inspect, setInspect] = useState<{ t: number; carId: number } | null>(null);
  const [playT, setPlayT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const cancelRef = useRef(false);
  const [, force] = useState(0);

  // Background stepping driver.
  useEffect(() => {
    if (phase !== 'running' || !session) return;
    cancelRef.current = false;
    const DT = 1 / 120;
    let handle: number;
    const slice = () => {
      if (cancelRef.current) return;
      const t0 = performance.now();
      while (performance.now() - t0 < 36) {
        for (let i = 0; i < 24; i++) session.advance(DT);
        if (session.validationComplete) break;
      }
      const minLaps = Math.min(
        ...[...session.metrics.entries()].map(([, m]) => m.laps.filter((l) => l.valid).length)
      );
      setProgress(Math.min(1, minLaps / cfg.laps + (session.world.time % 90) / 90 / cfg.laps * 0.9));
      if (session.validationComplete) {
        finish(session);
      } else if (session.world.time > cfg.laps * 6 * (source.referenceLap ?? 100) + 240) {
        session.paused = true;
        finish(session);
      } else {
        handle = window.setTimeout(slice, 0);
      }
    };
    handle = window.setTimeout(slice, 0);
    return () => {
      cancelRef.current = true;
      window.clearTimeout(handle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, session]);

  const start = () => {
    const s = new Session({
      mode: 'sim',
      track: source,
      aiCount: cfg.agents,
      laps: cfg.laps,
      seed: cfg.seed,
      grip: 1,
      difficulty: 0.7,
      aggression: 1,
      player: null,
      rollingStart: cfg.start === 'rolling',
      validation: true,
    });
    setSession(s);
    setInspect(null);
    setProgress(0);
    setPhase('running');
  };

  const aggregate = useMemo(() => {
    if (!session || phase !== 'done') return null;
    const snaps = session.metricsSnapshots();
    const times = snaps.map((s) => s.best).filter((b): b is number => b != null);
    const offTracks = snaps.reduce((a, s) => a + s.offTracks, 0);
    const contacts = snaps.reduce((a, s) => a + s.collisions + s.walls, 0);
    const resets = snaps.reduce((a, s) => a + s.resets, 0);
    const lapsDone = snaps.reduce((a, s) => a + s.lapsDone, 0);
    const completion = snaps.filter((s) => s.lapsDone >= cfg.laps).length / Math.max(1, snaps.length);
    const means = snaps.map((s) => s.mean).filter((m): m is number => m != null);
    let verdict: 'PASS' | 'WARN' | 'FAIL' = 'PASS';
    if (resets > 0 || completion < 0.99) verdict = 'FAIL';
    else if (contacts > 0 || offTracks / Math.max(1, lapsDone) > 0.15) verdict = 'WARN';
    if (geometry.report.verdict === 'fail') verdict = 'FAIL';
    else if (geometry.report.verdict === 'warn' && verdict === 'PASS') verdict = 'WARN';
    return {
      snaps,
      completion,
      offTracks,
      contacts,
      resets,
      lapsDone,
      bestLap: times.length ? Math.min(...times) : null,
      meanLap: means.length ? means.reduce((a, b) => a + b, 0) / means.length : null,
      verdict,
    };
  }, [session, phase, cfg.laps, geometry.report.verdict]);

  function finish(s: Session): void {
    s.paused = true;
    setPhase('done');
    window.setTimeout(() => {
      // aggregate computes lazily; push into history on next tick
      force((n) => n + 1);
    }, 0);
  }

  // Persist to history once aggregate exists.
  const savedRef = useRef<Session | null>(null);
  useEffect(() => {
    if (!aggregate || !session || savedRef.current === session) return;
    savedRef.current = session;
    const row: HistoryRow = {
      ts: Date.now(),
      trackId: source.id,
      trackName: source.name,
      cfg,
      verdict: aggregate.verdict,
      bestLap: aggregate.bestLap,
      meanLap: aggregate.meanLap,
      offTracks: aggregate.offTracks,
      contacts: aggregate.contacts,
      resets: aggregate.resets,
    };
    const next = [row, ...history];
    setHistory(next);
    saveHistory(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aggregate, session]);

  // Replay clock while inspecting.
  useEffect(() => {
    if (!inspect || !playing || !session) return;
    let raf = 0;
    let last = performance.now();
    const step = () => {
      raf = requestAnimationFrame(step);
      const now = performance.now();
      setPlayT((t) => Math.min(session.replay.duration.end, t + (now - last) / 1000));
      last = now;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [inspect, playing, session]);

  const incidents: SessionEvent[] = useMemo(() => {
    if (!session || phase !== 'done') return [];
    return session.events.filter((e) =>
      ['offtrack', 'collision', 'wall', 'reset', 'recovery', 'overtake'].includes(e.type)
    );
  }, [session, phase]);

  const exportJson = () => {
    if (!session || !aggregate) return;
    const payload = {
      schema: 'autodrome.validation/1',
      generated: new Date().toISOString(),
      track: source.id,
      scenarios: { count: 1, config: { ...cfg, track: source.id }, seeds: [cfg.seed] },
      metrics: {
        completionRate: aggregate.completion,
        offTracksPerLap: aggregate.offTracks / Math.max(1, aggregate.lapsDone),
        collisionRate: aggregate.contacts > 0 ? 1 : 0,
        resets: aggregate.resets,
        meanLapS: aggregate.meanLap,
        bestLapS: aggregate.bestLap,
      },
      geometry: geometry.report.gates,
      verdict: aggregate.verdict,
      agents: aggregate.snaps,
      events: session.events,
    };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `validation-${source.id}-seed${cfg.seed}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const camera: CameraMode = 'tv';

  return (
    <div className="app">
      {/* 3D pane: replay inspection when active, otherwise a dark backdrop */}
      {session && inspect ? (
        <SessionView
          session={session}
          cameraMode={camera}
          focusId={inspect.carId}
          replayT={playT}
          layers={{ racingLine: true, brakingZones: true, apexes: false, corners: true, plannedPath: false, prediction: true, tags: true, trails: false }}
        />
      ) : (
        <div className="viewport" style={{ background: 'linear-gradient(165deg, #101318 0%, #16191f 100%)' }}>
          {/* Live overview of the validation run: track map with every agent. */}
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {session ? (
              <div className="panel" style={{ padding: '20px 24px', textAlign: 'center' }}>
                <Minimap session={session} focusId={-1} size={Math.min(520, window.innerHeight - 320)} tick={Math.round(progress * 4000) + session.world.cars.length} />
                <div style={{ marginTop: 12, width: '100%', height: 5, borderRadius: 3, background: 'rgba(255,255,255,0.08)' }}>
                  <div style={{ width: `${Math.round(progress * 100)}%`, height: '100%', borderRadius: 3, background: phase === 'done' ? 'var(--green)' : 'var(--accent)' }} />
                </div>
                <div className="mono" style={{ marginTop: 8, fontSize: 11.5, color: 'var(--text-dim)' }}>
                  {phase === 'running'
                    ? `running · sim ${formatTime(session.world.time)} · ${session.events.length} events`
                    : `complete · ${session.events.length} events · click a row on the right to open its replay`}
                </div>
              </div>
            ) : (
              <div className="mono" style={{ fontSize: 12.5, color: 'var(--text-dim)' }}>
                Geometry gates are on the left · press ▶ Run validation for the dynamic pass
              </div>
            )}
          </div>
        </div>
      )}

      {/* Header */}
      <div className="sim-topbar panel">
        <button className="btn small" onClick={onExit}>← AUTODROME</button>
        <span className="label">Track validation</span>
        <select value={trackId} onChange={(e) => { setTrackId(e.target.value); setPhase('idle'); setSession(null); setInspect(null); }}>
          {allTracks.map((t) => (
            <option key={t.id} value={t.id}>{t.name}{t.custom ? ' (custom)' : ''}</option>
          ))}
        </select>
        <span className="label">Agents</span>
        <select value={cfg.agents} onChange={(e) => setCfg((c) => ({ ...c, agents: Number(e.target.value) }))}>
          {[2, 4, 6, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <span className="label">Laps</span>
        <select value={cfg.laps} onChange={(e) => setCfg((c) => ({ ...c, laps: Number(e.target.value) }))}>
          {[2, 3, 5].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <span className="label">Seed</span>
        <input type="number" style={{ width: 70 }} value={cfg.seed}
          onChange={(e) => setCfg((c) => ({ ...c, seed: Number(e.target.value) || 0 }))} />
        <span className="label">Start</span>
        <select value={cfg.start} onChange={(e) => setCfg((c) => ({ ...c, start: e.target.value as 'grid' | 'rolling' }))}>
          <option value="grid">grid (traffic)</option>
          <option value="rolling">rolling (pace)</option>
        </select>
        <button className="btn small primary" disabled={phase === 'running'} onClick={start}>
          {phase === 'running' ? `Running · ${(progress * 100).toFixed(0)}%` : '▶ Run validation'}
        </button>
        {phase === 'done' && (
          <button className="btn small" onClick={exportJson}>Export JSON</button>
        )}
      </div>

      {/* Left: geometry report */}
      <div className="layers-panel panel" style={{ width: 300, maxHeight: 'calc(100% - 96px)', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div className="section-title" style={{ margin: 0, border: 0 }}>Geometry · {source.name}</div>
          <VerdictChip verdict={geometry.report.verdict.toUpperCase() as 'PASS'} />
        </div>
        <KV k="length" v={`${(geometry.length / 1000).toFixed(3)} km`} />
        <KV k="corners" v={geometry.corners} />
        <KV k="predicted ideal lap" v={lapStr(geometry.ideal)} />
        {source.referenceLap && <KV k="real-world reference" v={`~${lapStr(source.referenceLap)}`} />}
        <div className="section-title">Gates</div>
        {geometry.report.gates.map((g) => (
          <div key={g.id} style={{ padding: '4px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
              <span>{g.label}</span>
              <span style={{ display: 'flex', gap: 8 }}>
                <span className="mono" style={{ color: 'var(--text-dim)' }}>{g.value}</span>
                <span className={`chip ${g.status === 'pass' ? 'pass' : g.status === 'warn' ? 'warn' : 'fail'}`}>
                  {g.status.toUpperCase()}
                </span>
              </span>
            </div>
            {g.status !== 'pass' && (
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{g.detail}</div>
            )}
          </div>
        ))}
        <div className="section-title">Validation history</div>
        {history.length === 0 && <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>no runs yet</div>}
        {history.slice(0, 8).map((h, i) => (
          <div key={i} className="kv" style={{ fontSize: 12 }}>
            <span className="k">{h.trackName} · {h.cfg.agents}x{h.cfg.laps} · s{h.cfg.seed}</span>
            <span className="v" style={{ display: 'flex', gap: 6 }}>
              {h.bestLap ? lapStr(h.bestLap) : '--'}
              <VerdictChip verdict={h.verdict} />
            </span>
          </div>
        ))}
      </div>

      {/* Right: dynamic results */}
      <div className="side-panel panel" style={{ width: 400 }}>
        <div className="side-tabs">
          <div className="side-tab active">Dynamic validation</div>
        </div>
        <div className="side-body">
          {phase === 'idle' && (
            <div style={{ fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.6 }}>
              Runs a deterministic scenario to completion in the background: {cfg.agents} autonomous agents,
              {' '}{cfg.laps} valid laps each, seed {cfg.seed}, {cfg.start} start. Verdicts come from the same
              metrics pipeline the Python layer uses; nothing is invented. Identical seed reproduces the
              identical run, so any failure here is replayable below.
            </div>
          )}
          {phase === 'running' && (
            <div>
              <div className="label" style={{ marginBottom: 8 }}>Simulating…</div>
              <div style={{ height: 8, borderRadius: 4, background: 'rgba(255,255,255,0.08)' }}>
                <div style={{ width: `${progress * 100}%`, height: '100%', borderRadius: 4, background: 'var(--red)', transition: 'width 0.2s' }} />
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 8 }} className="mono">
                sim t = {session?.world.time.toFixed(0)} s · incidents so far: {session?.events.filter((e) => ['offtrack', 'collision', 'wall'].includes(e.type)).length ?? 0}
              </div>
            </div>
          )}
          {phase === 'done' && aggregate && session && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 18, fontWeight: 900, fontStyle: 'italic' }}>RESULT</span>
                <VerdictChip verdict={aggregate.verdict} />
              </div>
              <KV k="agents completing target" v={`${(aggregate.completion * 100).toFixed(0)}%`} />
              <KV k="valid laps" v={aggregate.lapsDone} />
              <KV k="best lap" v={lapStr(aggregate.bestLap)} />
              <KV k="mean lap" v={lapStr(aggregate.meanLap)} />
              <KV k="track-limit violations" v={aggregate.offTracks} />
              <KV k="contacts" v={aggregate.contacts} />
              <KV k="resets" v={aggregate.resets} />
              <KV k="sim time" v={`${session.world.time.toFixed(0)} s`} />

              <div className="section-title">Per agent</div>
              <table className="table">
                <thead><tr><th>Agent</th><th>Laps</th><th>Best</th><th>Off</th><th>Contact</th><th>Verdict</th></tr></thead>
                <tbody>
                  {aggregate.snaps.map((s) => (
                    <tr key={s.carId}>
                      <td><span style={{ color: session.world.cars[s.carId].color }}>■</span> {session.world.cars[s.carId].short}</td>
                      <td>{s.lapsDone}</td>
                      <td>{lapStr(s.best)}</td>
                      <td>{s.offTracks}</td>
                      <td>{s.collisions + s.walls}</td>
                      <td><VerdictChip verdict={s.verdict} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="section-title">Events · click to open in replay</div>
              {incidents.length === 0 && <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>clean run: no incidents</div>}
              {incidents.slice(0, 40).map((e, i) => (
                <div
                  key={i}
                  className="event-row"
                  style={{ cursor: e.carId != null ? 'pointer' : 'default' }}
                  onClick={() => {
                    if (e.carId == null) return;
                    setInspect({ t: e.t, carId: e.carId });
                    setPlayT(Math.max(session.replay.duration.start, e.t - 4));
                    setPlaying(true);
                  }}
                >
                  <span className="event-t">{e.t.toFixed(1)}s</span>
                  <span style={{ color: e.type === 'collision' || e.type === 'wall' || e.type === 'reset' ? '#ff6b66' : e.type === 'overtake' ? 'var(--accent)' : 'var(--yellow)', minWidth: 62 }}>{e.type}</span>
                  <span>{e.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Replay scrubber while inspecting */}
      {session && inspect && (
        <div className="panel" style={{ position: 'absolute', bottom: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 9, padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, width: 'min(700px, 80vw)' }}>
          <span className="label">Replay</span>
          <button className="btn small" onClick={() => setPlaying((p) => !p)}>{playing ? '❚❚' : '▶'}</button>
          <input type="range" style={{ flex: 1 }} min={session.replay.duration.start} max={session.replay.duration.end} step={0.05} value={playT} onChange={(e) => setPlayT(Number(e.target.value))} />
          <span className="mono" style={{ width: 64 }}>{formatTime(playT).slice(0, -4)}</span>
          <button className="btn small" onClick={() => { setInspect(null); setPlaying(false); }}>Close</button>
        </div>
      )}
    </div>
  );
}
