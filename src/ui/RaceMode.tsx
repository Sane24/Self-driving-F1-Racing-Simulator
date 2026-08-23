// Race mode: countdown, HUD, timing tower, minimap, results, replay.

import { useEffect, useMemo, useRef, useState } from 'react';
import { PLAYER_LIVERIES } from '../ai/profiles';
import type { RaceAudio } from '../audio/sound';
import { formatTime } from '../core/math';
import type { CameraMode } from '../render/engine';
import { Session } from '../sim/session';
import { loadCustomTracks } from '../track/customTracks';
import { BUILTIN_TRACKS } from '../track/tracks';
import { KeyInput } from './input';
import { Minimap, useUiTick } from './components';
import { SessionView } from './SessionView';
import type { RaceSettings } from './RaceSetup';

interface Props {
  settings: RaceSettings;
  audio: RaceAudio;
  onExit: () => void;
  onRematch: () => void;
  onChangeTrack: () => void;
  muted: boolean;
  onToggleMute: () => void;
}

const CAMERA_CYCLE: CameraMode[] = ['chase', 'nose', 'tv', 'top'];

export function RaceMode({ settings, audio, onExit, onRematch, onChangeTrack, muted, onToggleMute }: Props) {
  const session = useMemo(() => {
    const tracks = [...BUILTIN_TRACKS, ...loadCustomTracks()];
    const track = tracks.find((t) => t.id === settings.trackId) ?? tracks[0];
    const livery = PLAYER_LIVERIES[settings.liveryIndex] ?? PLAYER_LIVERIES[0];
    return new Session({
      mode: 'race',
      track,
      aiCount: settings.aiCount,
      laps: settings.laps,
      seed: settings.seed,
      grip: settings.grip,
      difficulty: settings.difficulty,
      aggression: 0.9 + settings.difficulty * 0.35,
      player: {
        name: settings.playerName,
        color: livery.color,
        accent: livery.accent,
        assists: settings.assists,
      },
      rollingStart: false,
      validation: false,
    });
  }, [settings]);

  const input = useMemo(() => new KeyInput(), []);
  const [camera, setCamera] = useState<CameraMode>('chase');
  const [paused, setPaused] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [replayMode, setReplayMode] = useState(false);
  const [replayT, setReplayT] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(true);
  const [replaySpeed, setReplaySpeed] = useState(1);
  const [replayFocus, setReplayFocus] = useState(0);
  const tick = useUiTick(10);
  const toastsRef = useRef<{ id: number; text: string; until: number }[]>([]);
  const lastEventIdx = useRef(0);

  const playerId = session.playerCarId ?? 0;
  const player = session.playerCar();

  // Input + hotkeys.
  useEffect(() => {
    input.attach();
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        setPaused((p) => {
          const next = !p;
          session.paused = next;
          return next;
        });
      } else if (e.code === 'KeyC') {
        setCamera((c) => CAMERA_CYCLE[(CAMERA_CYCLE.indexOf(c) + 1) % CAMERA_CYCLE.length]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      input.detach();
      window.removeEventListener('keydown', onKey);
    };
  }, [input, session]);

  // Race finish -> results (delay via timestamp; effect re-runs each tick).
  const finishSeenAt = useRef<number | null>(null);
  useEffect(() => {
    if (session.phase === 'finished' && !showResults && !replayMode) {
      const now = performance.now();
      if (finishSeenAt.current == null) finishSeenAt.current = now;
      else if (now - finishSeenAt.current > 1300) setShowResults(true);
    }
  }, [session.phase, tick, showResults, replayMode]);

  // Toasts from events.
  useEffect(() => {
    const events = session.events;
    for (; lastEventIdx.current < events.length; lastEventIdx.current++) {
      const e = events[lastEventIdx.current];
      const involvesPlayer = e.carId === playerId || e.otherId === playerId;
      if (
        e.type === 'go' ||
        e.type === 'fastlap' ||
        (e.type === 'pass' && involvesPlayer) ||
        (e.type === 'collision' && involvesPlayer) ||
        e.type === 'finish'
      ) {
        toastsRef.current.push({ id: lastEventIdx.current, text: e.text, until: performance.now() + 3400 });
      }
    }
    toastsRef.current = toastsRef.current.filter((t) => t.until > performance.now()).slice(-4);
  }, [tick, session, playerId]);

  // Replay playback clock.
  useEffect(() => {
    if (!replayMode || !replayPlaying) return;
    let raf = 0;
    let last = performance.now();
    const step = () => {
      raf = requestAnimationFrame(step);
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      setReplayT((t) => {
        const { start, end } = session.replay.duration;
        let next = t + dt * replaySpeed;
        if (next > end) next = start;
        return next;
      });
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [replayMode, replayPlaying, replaySpeed, session]);

  const standings = session.standings;
  const me = standings.find((s) => s.carId === playerId);
  const lights = session.lights;
  const st = player?.st;

  // Tower rows: top 3 + around player.
  const towerRows = useMemo(() => {
    if (standings.length <= 7) return standings;
    const myPos = me?.pos ?? 1;
    const around = standings.filter((s) => Math.abs(s.pos - myPos) <= 1 && s.pos > 3);
    const top = standings.slice(0, 3);
    const rows = [...top];
    if (around.length && around[0].pos > 4) rows.push({ ...around[0], name: '···', carId: -99 } as never);
    for (const r of around) if (!rows.includes(r)) rows.push(r);
    return rows;
  }, [standings, me]);

  const replayDur = session.replay.duration;

  return (
    <div className="app">
      <SessionView
        session={session}
        cameraMode={replayMode ? camera : camera}
        focusId={replayMode ? replayFocus : playerId}
        input={replayMode ? null : input}
        audio={audio}
        replayT={replayMode ? replayT : null}
        layers={{
          racingLine: false,
          brakingZones: false,
          apexes: false,
          corners: false,
          centerline: false,
          boundaries: false,
          checkpoints: false,
          plannedPath: false,
          prediction: false,
          perception: false,
          trails: false,
          tags: replayMode,
        }}
      />

      {/* Controls hint: visible through the start, fades once you're driving */}
      {!replayMode && session.phase !== 'finished' && session.world.time < 12 && (
        <div
          className="panel mono"
          style={{
            position: 'absolute',
            bottom: 86,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 8,
            padding: '8px 16px',
            fontSize: 12.5,
            color: 'var(--text-dim)',
            letterSpacing: '0.04em',
            opacity: session.world.time > 9 ? Math.max(0, (12 - session.world.time) / 3) : 1,
          }}
        >
          W accelerate · S brake · A / D steer · Space handbrake · C camera
        </div>
      )}

      {/* Countdown lights */}
      {session.phase === 'lights' && (
        <>
          <div className="countdown-lights panel">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className={`cd-light ${lights.count >= i ? 'on' : ''}`} />
            ))}
          </div>
          <div className="center-banner" style={{ top: '24%', fontSize: 20, letterSpacing: '0.3em', color: 'var(--text-dim)' }}>
            {settings.playerName} · P{me?.pos ?? '-'} · {session.cfg.track.name}
          </div>
        </>
      )}
      {session.phase === 'racing' && session.world.time - 0 < 2.5 && lights.go && (
        <div className="center-banner" style={{ color: 'var(--green)' }}>
          GO
        </div>
      )}

      {/* Warnings */}
      {player?.wrongWay && !replayMode && <div className="warning-banner">WRONG WAY</div>}
      {player?.offTrack && !player?.wrongWay && !replayMode && (
        <div className="warning-banner" style={{ color: 'var(--text-dim)', borderColor: 'var(--border)' }}>
          OFF TRACK
        </div>
      )}

      {/* HUD: position + tower */}
      {!replayMode && (
        <div className="hud-top-left">
          <div className="panel" style={{ padding: '10px 14px', display: 'flex', gap: 16, alignItems: 'baseline' }}>
            <span style={{ fontSize: 30, fontWeight: 900, fontStyle: 'italic' }} className="mono">
              P{me?.pos ?? '-'}
            </span>
            <span className="mono" style={{ color: 'var(--text-dim)' }}>
              LAP {Math.min(me?.lapDisplay ?? 1, settings.laps)}/{settings.laps}
            </span>
          </div>
          <div className="tower panel">
            {towerRows.map((s) =>
              (s as { carId: number }).carId === -99 ? (
                <div key="gap" className="tower-row" style={{ opacity: 0.5, justifyContent: 'center' }}>
                  ···
                </div>
              ) : (
                <div key={s.carId} className={`tower-row ${s.carId === playerId ? 'me' : ''}`}>
                  <span className="pos">{s.pos}</span>
                  <span className="team-bar" style={{ background: s.color }} />
                  <span className="name">{s.short}</span>
                  <span className="gap">
                    {s.finished
                      ? 'FIN'
                      : s.pos === 1
                        ? formatTime(s.bestLap) === '--:--.---'
                          ? 'leader'
                          : formatTime(s.bestLap)
                        : s.interval != null
                          ? `+${s.interval.toFixed(1)}`
                          : '-'}
                  </span>
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* HUD: timing */}
      {!replayMode && me && (
        <div className="hud-top-right">
          <div className="panel" style={{ padding: '10px 14px', textAlign: 'right' }}>
            <div className="mono" style={{ fontSize: 13, color: 'var(--text-dim)' }}>
              LAST {formatTime(me.lastLap)}
            </div>
            <div className="mono" style={{ fontSize: 13, color: 'var(--purple)' }}>
              BEST {formatTime(me.bestLap)}
            </div>
            {session.sessionBest && (
              <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 3 }}>
                overall {session.world.cars[session.sessionBest.carId].short} {formatTime(session.sessionBest.time)}
              </div>
            )}
          </div>
          <div className="panel" style={{ padding: '6px 8px', display: 'flex', gap: 6, alignItems: 'center' }}>
            <button
              className="btn small"
              title="Pause / exit to menu (Esc)"
              onClick={() => {
                setPaused(true);
                session.paused = true;
              }}
            >
              ❚❚ Menu
            </button>
            <button className="btn small" title="Toggle engine sound" onClick={onToggleMute}>
              {muted ? '🔇' : '🔊'}
            </button>
            <button
              className="btn small"
              title="Change camera (C)"
              onClick={() => setCamera((c) => CAMERA_CYCLE[(CAMERA_CYCLE.indexOf(c) + 1) % CAMERA_CYCLE.length])}
            >
              📷 {camera}
            </button>
          </div>
        </div>
      )}

      {/* HUD: speed + inputs */}
      {!replayMode && st && (
        <div className="hud-bottom-left panel speedo">
          <div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
              <span className="speed">{Math.max(0, Math.round(st.vx * 3.6))}</span>
              <span className="unit">KM/H</span>
              <span className="gear">{st.reversing ? 'R' : st.gear}</span>
              {st.drifting && (
                <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.1em', color: 'var(--accent, #ff5f5f)' }}>
                  DRIFT {Math.round(Math.abs(Math.atan2(st.vn, Math.max(Math.abs(st.vx), 1))) * 57.3)}°
                </span>
              )}
            </div>
            <div className="rpm-strip">
              {Array.from({ length: 14 }, (_, i) => {
                const on = st.rpm * 14 > i + 0.5;
                const cls = i < 6 ? 'on-g' : i < 11 ? 'on-r' : 'on-b';
                return <div key={i} className={`rpm-led ${on ? cls : ''}`} />;
              })}
            </div>
            <div style={{ display: 'flex', gap: 5, marginTop: 7 }}>
              <div style={{ flex: 1, height: 5, borderRadius: 3, background: 'rgba(255,255,255,0.08)' }}>
                <div style={{ width: `${st.throttle * 100}%`, height: '100%', background: 'var(--green)', borderRadius: 3 }} />
              </div>
              <div style={{ flex: 1, height: 5, borderRadius: 3, background: 'rgba(255,255,255,0.08)' }}>
                <div style={{ width: `${st.brake * 100}%`, height: '100%', background: 'var(--red)', borderRadius: 3 }} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Minimap */}
      {!replayMode && (
        <div className="hud-bottom-right panel" style={{ padding: 8 }}>
          <Minimap session={session} focusId={playerId} tick={tick} size={170} />
        </div>
      )}

      {/* Toasts */}
      <div className="toast-stack">
        {toastsRef.current.map((t) => (
          <div key={t.id} className="toast">
            {t.text}
          </div>
        ))}
      </div>

      {/* Pause menu */}
      {paused && !showResults && (
        <div className="pause-menu">
          <div className="panel" style={{ padding: 30, width: 320, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 24, fontWeight: 900, fontStyle: 'italic', marginBottom: 8 }}>PAUSED</div>
            <button
              className="btn primary"
              onClick={() => {
                setPaused(false);
                session.paused = false;
              }}
            >
              Resume
            </button>
            <button className="btn" onClick={onRematch}>
              Restart race
            </button>
            <button className="btn" onClick={onToggleMute}>
              Sound: {muted ? 'off' : 'on'}
            </button>
            <button className="btn" onClick={onExit}>
              Quit race · back to main menu
            </button>
            <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 8 }}>
              WASD / arrows to drive · Space handbrake · hold brake at standstill to reverse · C camera
            </div>
          </div>
        </div>
      )}

      {/* Results */}
      {showResults && !replayMode && (
        <div className="results-overlay fade-in">
          <div className="results-box panel">
            <ResultsTable session={session} playerId={playerId} laps={settings.laps} />
            <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
              <button
                className="btn"
                onClick={() => {
                  setShowResults(false);
                  setReplayMode(true);
                  setReplayT(session.replay.duration.start);
                  setCamera('tv');
                  setReplayFocus(standings[0]?.carId ?? 0);
                }}
              >
                ▶ Watch replay
              </button>
              <button className="btn primary" onClick={onRematch}>
                Rematch
              </button>
              <button className="btn" onClick={onChangeTrack}>
                Change track
              </button>
              <button className="btn" onClick={onExit}>
                Menu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Replay controls */}
      {replayMode && (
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
            width: 'min(860px, 92vw)',
          }}
        >
          <span className="label">Replay</span>
          <button className="btn small" onClick={() => setReplayPlaying((p) => !p)}>
            {replayPlaying ? '❚❚' : '▶'}
          </button>
          <input
            type="range"
            style={{ flex: 1 }}
            min={replayDur.start}
            max={replayDur.end}
            step={0.05}
            value={replayT}
            onChange={(e) => setReplayT(Number(e.target.value))}
          />
          <span className="mono" style={{ width: 64 }}>
            {formatTime(replayT - replayDur.start).slice(0, -4)}
          </span>
          <select value={replaySpeed} onChange={(e) => setReplaySpeed(Number(e.target.value))}>
            {[0.25, 0.5, 1, 2, 4].map((s) => (
              <option key={s} value={s}>
                {s}x
              </option>
            ))}
          </select>
          <select value={camera} onChange={(e) => setCamera(e.target.value as CameraMode)}>
            {['tv', 'chase', 'nose', 'top'].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select value={replayFocus} onChange={(e) => setReplayFocus(Number(e.target.value))}>
            {session.world.cars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.short}
              </option>
            ))}
          </select>
          <button
            className="btn small"
            onClick={() => {
              setReplayMode(false);
              setShowResults(true);
            }}
          >
            Results
          </button>
        </div>
      )}
    </div>
  );
}

function ResultsTable({ session, playerId, laps }: { session: Session; playerId: number; laps: number }) {
  const results = session.raceResults ?? session.standings;
  const podium = results.slice(0, 3);
  const fastest = session.sessionBest;
  return (
    <div>
      <div style={{ fontSize: 30, fontWeight: 900, fontStyle: 'italic', marginBottom: 4 }}>
        RACE <span style={{ color: 'var(--red)' }}>RESULTS</span>
      </div>
      <div style={{ color: 'var(--text-dim)', fontSize: 13, marginBottom: 16 }}>
        {session.cfg.track.name} · {laps} laps
      </div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 18, alignItems: 'flex-end' }}>
        {[1, 0, 2].map((slot) => {
          const r = podium[slot];
          if (!r) return <div key={slot} style={{ flex: 1 }} />;
          const heights = [92, 66, 50];
          return (
            <div key={slot} style={{ flex: 1, textAlign: 'center' }}>
              <div style={{ fontWeight: 900, marginBottom: 6 }}>
                {r.short}
                {r.carId === playerId ? ' (you)' : ''}
              </div>
              <div
                style={{
                  height: heights[slot],
                  borderRadius: '8px 8px 0 0',
                  background: `linear-gradient(180deg, ${r.color} 0%, rgba(20,22,28,0.9) 130%)`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 30,
                  fontWeight: 900,
                  fontStyle: 'italic',
                  textShadow: '0 2px 8px rgba(0,0,0,0.6)',
                }}
              >
                {slot + 1}
              </div>
            </div>
          );
        })}
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Pos</th>
            <th>Driver</th>
            <th>Best lap</th>
            <th>Gap</th>
            <th>State</th>
          </tr>
        </thead>
        <tbody>
          {results.map((r) => (
            <tr key={r.carId} style={r.carId === playerId ? { background: 'rgba(255,209,46,0.08)' } : undefined}>
              <td>{r.pos}</td>
              <td>
                <span style={{ color: r.color }}>■</span> {r.name}
                {fastest?.carId === r.carId && (
                  <span className="chip" style={{ background: 'rgba(178,107,255,0.16)', color: 'var(--purple)', marginLeft: 6 }}>
                    FL
                  </span>
                )}
              </td>
              <td>{formatTime(r.bestLap)}</td>
              <td>{r.pos === 1 ? '-' : r.gapLeader != null ? `+${r.gapLeader.toFixed(1)}s` : '-'}</td>
              <td>{r.finished ? 'Finished' : 'Running'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
