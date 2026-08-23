// Race setup: track, livery, opponents, race options.

import { useMemo, useState } from 'react';
import { PLAYER_LIVERIES } from '../ai/profiles';
import { loadCustomTracks } from '../track/customTracks';
import { BUILTIN_TRACKS } from '../track/tracks';
import type { TrackSource } from '../track/types';
import type { PlayerAssists } from '../sim/session';
import { TrackThumb } from './components';

export interface RaceSettings {
  trackId: string;
  liveryIndex: number;
  playerName: string;
  aiCount: number;
  laps: number;
  difficulty: number;
  grip: number;
  assists: PlayerAssists;
  seed: number;
}

interface Props {
  onBack: () => void;
  onStart: (s: RaceSettings) => void;
}

export function RaceSetup({ onBack, onStart }: Props) {
  const allTracks: TrackSource[] = useMemo(() => [...BUILTIN_TRACKS, ...loadCustomTracks()], []);
  const [trackId, setTrackId] = useState(allTracks[0].id);
  const [liveryIndex, setLiveryIndex] = useState(0);
  const [playerName, setPlayerName] = useState('You');
  const [aiCount, setAiCount] = useState(7);
  const [laps, setLaps] = useState(3);
  const [difficulty, setDifficulty] = useState(0.55);
  const [grip, setGrip] = useState(1);
  const [assists, setAssists] = useState<PlayerAssists>({ tc: true, abs: true, stability: true, drift: false });

  const track = allTracks.find((t) => t.id === trackId)!;

  return (
    <div className="setup-screen fade-in">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="setup-h1">
          RACE <span className="accent">SETUP</span>
        </div>
        <button className="btn" onClick={onBack}>
          ← Menu
        </button>
      </div>

      <div className="label" style={{ marginBottom: 10 }}>
        Circuit
      </div>
      <div className="card-grid">
        {allTracks.map((t) => (
          <div
            key={t.id}
            className={`track-card ${t.id === trackId ? 'selected' : ''}`}
            onClick={() => setTrackId(t.id)}
          >
            <TrackThumb source={t} width={200} height={110} />
            <div className="t-name">
              {t.flag ?? '🏁'} {t.name}
            </div>
            <div className="t-meta">
              {t.location ?? 'Custom circuit'}
              {t.targetLength ? ` · ${(t.targetLength / 1000).toFixed(3)} km` : ''}
              {t.walls ? ' · street circuit' : ''}
            </div>
            <div className="t-meta" style={{ marginTop: 2, opacity: 0.75 }}>
              {t.custom ? 'Your custom track' : t.reference}
            </div>
          </div>
        ))}
      </div>

      <div className="setup-row">
        <div className="setup-block" style={{ flex: 1, minWidth: 300 }}>
          <span className="label">Your car</span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10 }}>
            {PLAYER_LIVERIES.map((l, i) => (
              <div
                key={l.team}
                className={`livery-card ${i === liveryIndex ? 'selected' : ''}`}
                onClick={() => setLiveryIndex(i)}
              >
                <div
                  className="livery-swatch"
                  style={{ background: l.color, ['--swatch-accent' as string]: l.accent }}
                />
                <div>
                  <div style={{ fontWeight: 800, fontSize: 13 }}>{l.team}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>#{i + 1}</div>
                </div>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 12 }}>
            <span className="label">Driver name </span>
            <input
              type="text"
              value={playerName}
              maxLength={16}
              onChange={(e) => setPlayerName(e.target.value)}
              style={{ marginLeft: 8, width: 170 }}
            />
          </div>
        </div>

        <div className="setup-block">
          <span className="label">Race</span>
          <div className="kv">
            <span className="k">Opponents (autonomous)</span>
            <span />
          </div>
          <input type="range" min={3} max={11} value={aiCount} onChange={(e) => setAiCount(Number(e.target.value))} style={{ width: 210 }} />
          <span className="mono"> {aiCount}</span>
          <div className="kv" style={{ marginTop: 8 }}>
            <span className="k">Laps</span>
            <span />
          </div>
          <input type="range" min={2} max={10} value={laps} onChange={(e) => setLaps(Number(e.target.value))} style={{ width: 210 }} />
          <span className="mono"> {laps}</span>
          <div className="kv" style={{ marginTop: 8 }}>
            <span className="k">AI difficulty</span>
            <span className="v">
              {difficulty < 0.35 ? 'Relaxed' : difficulty < 0.6 ? 'Balanced' : difficulty < 0.85 ? 'Fierce' : 'Elite'}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={difficulty}
            onChange={(e) => setDifficulty(Number(e.target.value))}
            style={{ width: 210 }}
          />
          <div className="kv" style={{ marginTop: 8 }}>
            <span className="k">Conditions</span>
            <span />
          </div>
          <select value={grip} onChange={(e) => setGrip(Number(e.target.value))}>
            <option value={1}>Dry</option>
            <option value={0.86}>Damp (less grip)</option>
          </select>
        </div>

        <div className="setup-block">
          <span className="label">Driving assists</span>
          {(
            [
              ['tc', 'Traction control'],
              ['abs', 'ABS'],
              ['stability', 'Stability assist'],
              ['drift', 'Drift mode'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="layer-row" style={{ fontSize: 13.5 }}>
              <input
                type="checkbox"
                checked={assists[key]}
                onChange={(e) => setAssists((a) => ({ ...a, [key]: e.target.checked }))}
              />
              {label}
            </label>
          ))}
          <div style={{ fontSize: 11.5, color: 'var(--text-dim)', marginTop: 6, maxWidth: 220 }}>
            Every opponent is an autonomous vehicle: the same Vehicle OS and Self-Driving System validated in the Simulation Lab.
          </div>
        </div>
      </div>

      <button
        className="btn primary"
        style={{ fontSize: 17, padding: '14px 44px' }}
        onClick={() =>
          onStart({
            trackId,
            liveryIndex,
            playerName: playerName.trim() || 'You',
            aiCount,
            laps,
            difficulty,
            grip,
            assists,
            seed: Math.floor(Math.random() * 1e6),
          })
        }
      >
        Start race · {track.name}
      </button>
      <div className="mono" style={{ marginTop: 14, fontSize: 12, color: 'var(--text-dim)', letterSpacing: '0.03em' }}>
        W / ↑ accelerate · S / ↓ brake · A / D steer · Space handbrake · C camera · Esc pause
      </div>
    </div>
  );
}
