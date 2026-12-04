import { useEffect, useRef } from 'react';
import { AppData } from '../types';
import { runGoogleAutoSync } from '../utils/googleCloudScheduler';
export function useGoogleCloudAutoSync(data: AppData, ready: boolean) {
  const latest = useRef({ data, ready }); latest.current = { data, ready };
  useEffect(() => {
    const tick = () => { void runGoogleAutoSync(() => latest.current.ready ? latest.current.data : null); };
    const timer = setInterval(tick, 60000); tick();
    const visible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', visible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, []);
}
