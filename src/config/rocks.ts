// One table decides three things about every rock: how it digs, whether it flows, how it is walked on.

export const Rock = {
  None: 0,
  Sand: 1,
  Soil: 2,
  Turf: 3,
  Stone: 4,
  Crystal: 5,
  Core: 6,
  Dirt: 7,
  Rubble: 8,
} as const;
export type Rock = (typeof Rock)[keyof typeof Rock];

export interface RockInfo {
  name: string;
  /** How fast the drill moves through it, m/s. */
  dig: number;
  /** The steepest slope loose rock rests at, degrees. Solid rock has none: it holds walls and ceilings. */
  slope: number | null;
  /** What it turns into when it is cut off from the planet or poured out of the hopper. */
  crumbles: Rock;
  /** The steepest face the robot can stand on, degrees. */
  grip: number;
  /** Walking speed factor. */
  pace: number;
  /** Tangential grip relative to the normal load. */
  traction: number;
  color: number;
}

export const ROCKS: Record<Rock, RockInfo> = {
  [Rock.None]: { name: '', dig: 0, slope: null, crumbles: Rock.None, grip: 0, pace: 1, traction: 0, color: 0 },
  [Rock.Sand]: { name: 'Песок', dig: 9, slope: 33, crumbles: Rock.Sand, grip: 42, pace: 0.6, traction: 0.65, color: 0xd9a766 },
  [Rock.Soil]: { name: 'Земля', dig: 4, slope: null, crumbles: Rock.Dirt, grip: 105, pace: 1, traction: 2, color: 0x7a5236 },
  [Rock.Turf]: { name: 'Дёрн', dig: 4, slope: null, crumbles: Rock.Dirt, grip: 105, pace: 1, traction: 2, color: 0x73804f },
  [Rock.Stone]: { name: 'Скала', dig: 1.5, slope: null, crumbles: Rock.Rubble, grip: 135, pace: 1, traction: 2, color: 0x89857f },
  [Rock.Crystal]: { name: 'Кристалл', dig: 2.2, slope: null, crumbles: Rock.Rubble, grip: 135, pace: 1, traction: 2, color: 0x59e0d0 },
  [Rock.Core]: { name: 'Ядро', dig: 0, slope: null, crumbles: Rock.Core, grip: 135, pace: 1, traction: 2, color: 0x3a2420 },
  [Rock.Dirt]: { name: 'Рыхлая земля', dig: 7, slope: 39, crumbles: Rock.Dirt, grip: 60, pace: 0.8, traction: 1.1, color: 0x8a6143 },
  [Rock.Rubble]: { name: 'Щебень', dig: 6, slope: 41, crumbles: Rock.Rubble, grip: 60, pace: 0.8, traction: 0.9, color: 0x918d86 },
};

export const ROCK_IDS = Object.keys(ROCKS).map(Number) as Rock[];
