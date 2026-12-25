import { Rock, ROCKS } from './rocks';

/** Numbers that decide how the demo feels. The pause menu moves them while the game runs. */
export const tuning = {
  speed: 6,
  ride: 1.35,
  stride: 2.2,
  gravity: 11,
  jump: 7.5,
  drillRadius: 2.1,
  drillPower: 1,
  sandHolds: ROCKS[Rock.Sand].holds,
  soilHolds: ROCKS[Rock.Soil].holds,
  cameraTilt: 0.85,
  mouse: 1,
};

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
  { key: 'ride', label: 'Высота корпуса', min: 0.9, max: 2, step: 0.05 },
  { key: 'stride', label: 'Длина шага', min: 0.8, max: 2.6, step: 0.1 },
  { key: 'gravity', label: 'Тяжесть', min: 3, max: 25, step: 1 },
  { key: 'jump', label: 'Прыжок', min: 3, max: 15, step: 0.5 },
  { key: 'drillRadius', label: 'Радиус бура', min: 1, max: 4, step: 0.1 },
  { key: 'drillPower', label: 'Мощность бура', min: 0.3, max: 5, step: 0.1 },
  { key: 'sandHolds', label: 'Песок держит угол', min: 15, max: 44, step: 1 },
  { key: 'soilHolds', label: 'Земля держит угол', min: 60, max: 180, step: 1 },
  { key: 'cameraTilt', label: 'Наклон камеры за роботом', min: 0, max: 1, step: 0.05 },
  { key: 'mouse', label: 'Чувствительность мыши', min: 0.3, max: 3, step: 0.1 },
];
