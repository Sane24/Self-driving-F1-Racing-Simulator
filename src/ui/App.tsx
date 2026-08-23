// App shell: landing page + four product surfaces, audio singleton.

import { useEffect, useRef, useState } from 'react';
import { RaceAudio } from '../audio/sound';
import { Home, type LaunchTarget } from './Home';
import { SimLab } from './SimLab';
import { Validation } from './Validation';
import { RaceSetup, type RaceSettings } from './RaceSetup';
import { RaceMode } from './RaceMode';
import { Editor } from './Editor';

type Screen = 'home' | 'sim' | 'validation' | 'race-setup' | 'race' | 'editor';

const SCREENS: Screen[] = ['home', 'sim', 'validation', 'race-setup', 'race', 'editor'];

/** Screen encoded in the URL hash, so browser back/forward and refresh work. */
function screenFromHash(): Screen {
  const h = window.location.hash.replace('#', '') as Screen;
  return SCREENS.includes(h) ? h : 'home';
}

export function App() {
  const [screen, setScreenRaw] = useState<Screen>(() => {
    const s = screenFromHash();
    return s === 'race' ? 'race-setup' : s; // a race can't resume from a bare URL
  });
  const [raceSettings, setRaceSettings] = useState<RaceSettings | null>(null);
  const raceSettingsRef = useRef<RaceSettings | null>(null);
  raceSettingsRef.current = raceSettings;

  // Navigation pushes a history entry; back/forward pop straight to the screen.
  const setScreen = (s: Screen) => {
    setScreenRaw(s);
    const hash = s === 'home' ? '' : `#${s}`;
    if (window.location.hash !== hash) {
      window.history.pushState(null, '', hash === '' ? window.location.pathname : hash);
    }
  };

  useEffect(() => {
    const onPop = () => {
      const s = screenFromHash();
      setScreenRaw(s === 'race' && !raceSettingsRef.current ? 'race-setup' : s);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [focusTrackId, setFocusTrackId] = useState<string | undefined>(undefined);
  const [muted, setMuted] = useState(() => localStorage.getItem('autodrome.muted') !== '0');
  const audioRef = useRef<RaceAudio | null>(null);
  if (!audioRef.current) {
    audioRef.current = new RaceAudio();
    audioRef.current.muted = muted;
  }
  const audio = audioRef.current;

  useEffect(() => {
    const start = () => audio.start();
    window.addEventListener('pointerdown', start, { once: true });
    return () => window.removeEventListener('pointerdown', start);
  }, [audio]);

  const toggleMute = () => {
    setMuted((m) => {
      const next = !m;
      audio.setMuted(next);
      localStorage.setItem('autodrome.muted', next ? '1' : '0');
      return next;
    });
  };

  const goHome = () => setScreen('home');
  const launch = (target: LaunchTarget) => setScreen(target);

  return (
    <>
      {screen === 'home' && <Home onLaunch={launch} muted={muted} onToggleMute={toggleMute} />}
      {screen === 'sim' && <SimLab onExit={goHome} audio={audio} initialTrackId={focusTrackId} />}
      {screen === 'validation' && <Validation onExit={goHome} initialTrackId={focusTrackId} />}
      {screen === 'race-setup' && (
        <RaceSetup
          onBack={goHome}
          onStart={(settings) => {
            setRaceSettings(settings);
            setScreen('race');
          }}
        />
      )}
      {screen === 'race' && raceSettings && (
        <RaceMode
          settings={raceSettings}
          audio={audio}
          muted={muted}
          onToggleMute={toggleMute}
          onExit={goHome}
          onRematch={() => setRaceSettings({ ...raceSettings, seed: Math.floor(Math.random() * 1e6) })}
          onChangeTrack={() => setScreen('race-setup')}
        />
      )}
      {screen === 'editor' && (
        <Editor
          onExit={(trackId) => {
            if (trackId) {
              setFocusTrackId(trackId);
              setScreen('validation');
            } else {
              setScreen('home');
            }
          }}
        />
      )}
    </>
  );
}
