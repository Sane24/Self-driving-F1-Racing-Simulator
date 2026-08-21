// Main menu with a live autonomous demo running behind it.

import { useMemo } from 'react';
import { Session } from '../sim/session';
import { BUILTIN_TRACKS } from '../track/tracks';
import { SessionView } from './SessionView';

interface Props {
  onNavigate: (screen: 'race-setup' | 'sim' | 'editor') => void;
  muted: boolean;
  onToggleMute: () => void;
}

export function MainMenu({ onNavigate, muted, onToggleMute }: Props) {
  const demo = useMemo(
    () =>
      new Session({
        mode: 'sim',
        track: BUILTIN_TRACKS[0],
        aiCount: 8,
        laps: 99,
        seed: Math.floor(Math.random() * 100000),
        grip: 1,
        difficulty: 0.75,
        aggression: 1,
        player: null,
        rollingStart: true,
        validation: false,
      }),
    []
  );

  return (
    <div className="app">
      <SessionView
        session={demo}
        cameraMode="tv"
        focusId={-1}
        demo
        layers={{ racingLine: false, brakingZones: false, apexes: false, corners: false, plannedPath: false, prediction: false, tags: false }}
      />
      <div className="menu-overlay">
        <div className="menu-title">
          AUTO<span className="accent">DROME</span>
        </div>
        <div className="menu-sub">Self-Driving Racing Laboratory</div>
        <div className="menu-buttons">
          <button className="menu-btn" onClick={() => onNavigate('race-setup')}>
            Race
            <small>Beat a field of cars running the full Vehicle OS and Self-Driving System</small>
          </button>
          <button className="menu-btn" onClick={() => onNavigate('sim')}>
            Simulation Lab
            <small>Tools for vehicle intelligence: test, debug and validate the autonomy stack</small>
          </button>
          <button className="menu-btn" onClick={() => onNavigate('editor')}>
            Track Studio
            <small>Trace or import real circuits as simulation environments</small>
          </button>
        </div>
        <div className="menu-footer">
          drive with WASD or arrows · C camera · Esc pause ·{' '}
          <a
            style={{ color: 'var(--text-dim)', cursor: 'pointer', textDecoration: 'underline' }}
            onClick={onToggleMute}
          >
            sound {muted ? 'off' : 'on'}
          </a>
          <div style={{ marginTop: 4, opacity: 0.7 }}>
            live feed: the same autonomy stack you will race against is lapping in the background
          </div>
        </div>
      </div>
    </div>
  );
}
