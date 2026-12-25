import { DEFAULTS, KNOBS, MAP_MODES, type MapMode, tuning } from '@/config/tuning';

const KEY = 'lithopod.settings';
const MAP = 'lithopod.map';

/** Puts the sliders where the player left them. */
export function loadSettings(): void {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
  for (const { key, min, max } of KNOBS) {
    const value = saved[key];
    if (typeof value === 'number' && value >= min && value <= max) tuning[key] = value;
  }
}

/** Keeps only what differs from the defaults, so that a better default still reaches the player. */
export function saveSettings(): void {
  const changed = KNOBS.filter(({ key }) => tuning[key] !== DEFAULTS[key]).map(({ key }) => [key, tuning[key]]);
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(changed)));
}

export function loadMapMode(): MapMode {
  const saved = localStorage.getItem(MAP);
  return (MAP_MODES.find(({ mode }) => mode === saved) ?? MAP_MODES[0]).mode;
}

export function saveMapMode(mode: MapMode): void {
  localStorage.setItem(MAP, mode);
}
