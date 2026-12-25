// One table decides three things about every rock: how it digs, what its wall does, how it is walked on.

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
  /** What the player should expect, shown under the crosshair. */
  hint: string;
  /** How fast the drill moves through it, m/s. */
  dig: number;
  /** The steepest face it keeps, degrees: 90 is a wall, 180 is a ceiling. */
  holds: number;
  /** What it turns into when it no longer holds, or when it is poured out of the hopper. */
  crumbles: Rock;
  /** The steepest face the robot can stand on, degrees. */
  grip: number;
  /** Walking speed factor. */
  pace: number;
  color: number;
}

export const ROCKS: Record<Rock, RockInfo> = {
  [Rock.None]: { name: '', hint: '', dig: 0, holds: 180, crumbles: Rock.None, grip: 0, pace: 1, color: 0 },
  [Rock.Sand]: { name: 'Песок', hint: 'сыпется всегда', dig: 9, holds: 33, crumbles: Rock.Sand, grip: 42, pace: 0.6, color: 0xd9a766 },
  [Rock.Soil]: { name: 'Земля', hint: 'держит стенку, свод рушится', dig: 4, holds: 112, crumbles: Rock.Dirt, grip: 105, pace: 1, color: 0x7a5236 },
  [Rock.Turf]: { name: 'Дёрн', hint: 'под ним земля', dig: 4, holds: 112, crumbles: Rock.Dirt, grip: 105, pace: 1, color: 0x73804f },
  [Rock.Stone]: { name: 'Скала', hint: 'держит всё, даже свод', dig: 1.5, holds: 180, crumbles: Rock.Rubble, grip: 135, pace: 1, color: 0x89857f },
  [Rock.Crystal]: { name: 'Кристалл', hint: 'держит всё и светится', dig: 2.2, holds: 180, crumbles: Rock.Rubble, grip: 135, pace: 1, color: 0x59e0d0 },
  [Rock.Core]: { name: 'Ядро', hint: 'не копается', dig: 0, holds: 180, crumbles: Rock.Core, grip: 135, pace: 1, color: 0x3a2420 },
  [Rock.Dirt]: { name: 'Рыхлая земля', hint: 'осыпается', dig: 7, holds: 39, crumbles: Rock.Dirt, grip: 60, pace: 0.8, color: 0x8a6143 },
  [Rock.Rubble]: { name: 'Щебень', hint: 'осыпается', dig: 6, holds: 41, crumbles: Rock.Rubble, grip: 60, pace: 0.8, color: 0x918d86 },
};

export const ROCK_IDS = Object.keys(ROCKS).map(Number) as Rock[];
