import { useEffect, useState } from 'react';

export type MotionPreference = 'system' | 'reduce' | 'full';
export type DisplayPreference = 'comfortable' | 'compact';

export function usePreferences() {
  const [motion, setMotion] = useState<MotionPreference>(() => {
    try {
      const value = localStorage.getItem('gear-life-motion');
      return value === 'reduce' || value === 'full' ? value : 'system';
    } catch { return 'system'; }
  });
  const [display, setDisplay] = useState<DisplayPreference>(() => {
    try { return localStorage.getItem('gear-life-display') === 'compact' ? 'compact' : 'comfortable'; }
    catch { return 'comfortable'; }
  });
  const [storageError, setStorageError] = useState(() => {
    try { localStorage.getItem('gear-life-motion'); return false; }
    catch { return true; }
  });
  const [systemReduced, setSystemReduced] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setSystemReduced(query.matches);
    update(); query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  function updatePreferences(nextMotion: MotionPreference, nextDisplay: DisplayPreference) {
    setMotion(nextMotion); setDisplay(nextDisplay);
    try {
      localStorage.setItem('gear-life-motion', nextMotion);
      localStorage.setItem('gear-life-display', nextDisplay);
      setStorageError(false);
    } catch { setStorageError(true); }
  }
  return { motion, display, reduced: motion === 'reduce' || (motion === 'system' && systemReduced), storageError, updatePreferences };
}
