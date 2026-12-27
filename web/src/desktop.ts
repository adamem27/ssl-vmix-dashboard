import { useEffect, useState } from 'react';

/** The 3D module as the VANTO program for Mac and Windows tells it. */
export interface Module3d { state: 'off' | 'starting' | 'on'; output: string; popped: boolean; error: string }
export interface Rect { x: number; y: number; width: number; height: number }
/** The bridge of the VANTO program (its preload script). A browser has none, and there the dashboard has no 3D page. */
interface Desktop {
  module3d(): Promise<Module3d>;
  onModule3d(fn: (m: Module3d) => void): () => void;
  setModule3d(on: boolean): Promise<void>;
  /** Where the 3D panel stands in the window; null = not on this page. */
  place3d(rect: Rect | null): void;
  /** A still picture of the panel, for the moments when a menu of the dashboard has to open over it. */
  still3d(): Promise<string | null>;
  popOut3d(out: boolean): void;
}
export const desktop = (window as unknown as { vanto?: Desktop }).vanto ?? null;

const OFF: Module3d = { state: 'off', output: '', popped: false, error: '' };
export function useModule3d(): Module3d {
  const [m, setM] = useState(OFF);
  useEffect(() => {
    if (!desktop) return;
    void desktop.module3d().then(setM);
    return desktop.onModule3d(setM);
  }, []);
  return m;
}
