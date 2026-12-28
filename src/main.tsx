// Temporary check page: confirms the mic works on real devices.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Mic, MicFailure, type MicInfo } from './audio/mic';
import type { StopReason } from './types';

function Check() {
  const [info, setInfo] = useState<MicInfo | null>(null);
  const [level, setLevel] = useState(0);
  const [stopped, setStopped] = useState<StopReason | null>(null);
  const [failure, setFailure] = useState('');
  const [mic] = useState(
    () =>
      new Mic({
        onSamples: (samples) => setLevel(Math.hypot(...samples) / Math.sqrt(samples.length)),
        onStop: setStopped,
      }),
  );

  useEffect(() => {
    const leave = () => {
      if (document.visibilityState === 'hidden') mic.stop('hidden');
    };
    const unload = () => mic.stop('hidden');
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('pagehide', unload);
    return () => {
      document.removeEventListener('visibilitychange', leave);
      window.removeEventListener('pagehide', unload);
      mic.stop();
    };
  }, [mic]);

  const start = () => {
    setStopped(null);
    setFailure('');
    mic.start().then(
      (opened) => opened && setInfo(opened),
      (error) => setFailure(error instanceof MicFailure ? `${error.kind}: ${String(error.cause ?? '')}` : String(error)),
    );
  };

  return (
    <main>
      <h1>Mic check</h1>
      <button onClick={start}>Start</button> <button onClick={() => mic.stop()}>Stop</button>
      <p>Level: <output id="level">{level.toFixed(4)}</output></p>
      <p>Sample rate: <output id="rate">{info?.sampleRate ?? '-'}</output></p>
      <pre id="settings">{info ? JSON.stringify(info.settings, null, 2) : '-'}</pre>
      <p>Last stop reason: <output id="stopped">{stopped ?? '-'}</output></p>
      <p id="failure">{failure}</p>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Check />);
