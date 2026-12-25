import { DEFAULTS, KNOBS, SWITCH_DEFAULTS, SWITCHES, switches, tuning } from '@/config/tuning';

const KEY = 'lithopod.settings';

/** Puts the sliders and switches where the player left them. */
export function loadSettings(): void {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
  for (const { key, min, max } of KNOBS) {
    const value = saved[key];
    if (typeof value === 'number' && value >= min && value <= max) tuning[key] = value;
  }
  for (const { key, options } of SWITCHES) {
    if (options.some(({ value }) => value === saved[key])) Object.assign(switches, { [key]: saved[key] });
  }
}

/** Keeps only what differs from the defaults, so that a better default still reaches the player. */
export function saveSettings(): void {
  const defaults: Record<string, unknown> = { ...DEFAULTS, ...SWITCH_DEFAULTS };
  const changed = Object.entries({ ...tuning, ...switches }).filter(([key, value]) => value !== defaults[key]);
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(changed)));
}
