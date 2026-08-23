// App shell: screen routing, audio singleton, persisted settings.

import { useEffect, useRef, useState } from 'react';
import { RaceAudio } from '../audio/sound';
import { MainMenu } from './MainMenu';
import { SimLab } from './SimLab';
import { RaceSetup, type RaceSettings } from './RaceSetup';
import { RaceMode } from './RaceMode';
import { Editor } from './Editor';

type Screen = 'menu' | 'sim' | 'race-setup' | 'race' | 'editor';

export function App() {
  const [screen, setScreen] = useState<Screen>('menu');
  const [raceSettings, setRaceSettings] = useState<RaceSettings | null>(null);
  const [simTrackId, setSimTrackId] = useState<string | undefined>(undefined);
  // Sound defaults OFF; it only plays once the user opts in (persisted).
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

  return (
    <>
      {screen === 'menu' && (
        <MainMenu onNavigate={(s) => setScreen(s)} muted={muted} onToggleMute={toggleMute} />
      )}
      {screen === 'sim' && (
        <SimLab onExit={() => setScreen('menu')} audio={audio} initialTrackId={simTrackId} />
      )}
      {screen === 'race-setup' && (
        <RaceSetup
          onBack={() => setScreen('menu')}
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
          onExit={() => setScreen('menu')}
          onRematch={() => {
            setRaceSettings({ ...raceSettings, seed: Math.floor(Math.random() * 1e6) });
          }}
          onChangeTrack={() => setScreen('race-setup')}
        />
      )}
      {screen === 'editor' && (
        <Editor
          onExit={(trackId) => {
            if (trackId) {
              setSimTrackId(trackId);
              setScreen('sim');
            } else {
              setScreen('menu');
            }
          }}
        />
      )}
    </>
  );
}
