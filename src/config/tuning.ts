/** Numbers that decide how the demo feels. */
export const DEFAULTS = {
  speed: 6,
  turn: 2.4,
  ride: 1.35,
  stride: 2.2,
  gravity: 11,
  jump: 7.5,
  thrust: 9,
  drillRadius: 4,
  drillPower: 2,
  cameraTilt: 0.85,
  mouse: 1,
  mapRange: 40,
};

/** The same numbers as they are now: the menu moves them while the game runs. */
export const tuning = { ...DEFAULTS };

export type TuningKey = keyof typeof tuning;

export interface Knob {
  key: TuningKey;
  label: string;
  min: number;
  max: number;
  step: number;
}

export const KNOBS: Knob[] = [
  { key: 'speed', label: 'Скорость хода', min: 2, max: 14, step: 0.5 },
  { key: 'turn', label: 'Скорость поворота', min: 1, max: 6, step: 0.2 },
  { key: 'ride', label: 'Высота корпуса', min: 0.9, max: 2, step: 0.05 },
  { key: 'stride', label: 'Длина шага', min: 0.8, max: 2.6, step: 0.1 },
  { key: 'gravity', label: 'Тяжесть', min: 3, max: 25, step: 1 },
  { key: 'jump', label: 'Прыжок', min: 3, max: 15, step: 0.5 },
  { key: 'thrust', label: 'Тяга сопел в воздухе', min: 0, max: 20, step: 1 },
  { key: 'drillRadius', label: 'Радиус бура', min: 2, max: 7, step: 0.5 },
  { key: 'drillPower', label: 'Мощность бура', min: 0.5, max: 6, step: 0.5 },
  { key: 'cameraTilt', label: 'Наклон камеры за роботом', min: 0, max: 1, step: 0.05 },
  { key: 'mouse', label: 'Чувствительность мыши', min: 0.3, max: 3, step: 0.1 },
  // Farther than 80 m from the robot the ground is not drawn in full detail.
  { key: 'mapRange', label: 'Охват карты и эха, м', min: 20, max: 75, step: 5 },
];

/** Radii of the planets on offer, m. The code works for any radius from 100 m to 8 km. */
export const SIZES = [
  { radius: 440, label: 'Малая · 440 м' },
  { radius: 1500, label: 'Средняя · 1,5 км' },
  { radius: 4400, label: 'Большая · 4,4 км' },
];

/** What the map does when the player turns. */
export const MapMode = {
  /** Turns and tilts: what is ahead on the screen is ahead on the map. */
  Look: 'look',
  /** Turns left and right, up stays up. */
  Heading: 'heading',
  /** Stands still with the north ahead, only the arrow turns. */
  Fixed: 'fixed',
} as const;
export type MapMode = (typeof MapMode)[keyof typeof MapMode];

export const MAP_MODES: { value: MapMode; label: string }[] = [
  { value: MapMode.Look, label: 'Полностью за камерой' },
  { value: MapMode.Heading, label: 'За камерой, верх вверху' },
  { value: MapMode.Fixed, label: 'Неподвижно, север впереди' },
];

/** What shines on the map; the opposite side is dark. */
export const MapLight = {
  /** Dim walls in front do not hide what is behind them. */
  Far: 'far',
  Near: 'near',
} as const;
export type MapLight = (typeof MapLight)[keyof typeof MapLight];

export const SWITCH_DEFAULTS: { mapMode: MapMode; mapLight: MapLight } = { mapMode: MapMode.Look, mapLight: MapLight.Far };

/** Choices of the player as they are now, next to the numbers in `tuning`. */
export const switches = { ...SWITCH_DEFAULTS };

export interface Switch {
  key: keyof typeof switches;
  label: string;
  options: { value: string; label: string }[];
}

export const SWITCHES: Switch[] = [
  { key: 'mapMode', label: 'Поворот карты', options: MAP_MODES },
  { key: 'mapLight', label: 'Светлое на карте', options: [{ value: MapLight.Far, label: 'Дальнее' }, { value: MapLight.Near, label: 'Ближнее' }] },
];
