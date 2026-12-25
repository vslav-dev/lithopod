import type { Vector3 } from 'three';

/** A round rod, of rock or of nothing: a ball that goes from one point to another and changes its radius evenly on the way. */
export interface Rod {
  from: Vector3;
  to: Vector3;
  radius: number;
  /** Radius at the other end. */
  end: number;
}

/** The lower part of a round hall, filled with sand up to a level. No passage may open it. */
export interface Bowl {
  at: Vector3;
  radius: number;
  /** Distance of the sand's surface from the planet's centre, m. */
  level: number;
}

export const rod = (from: Vector3, to: Vector3, radius: number, end = radius): Rod => ({ from, to, radius, end });
export const ball = (at: Vector3, radius: number): Rod => rod(at, at, radius);

/** Distance from a point to the side of a rod, m: negative inside. */
export function edgeOf({ from, to, radius, end }: Rod, x: number, y: number, z: number): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const px = x - from.x;
  const py = y - from.y;
  const pz = z - from.z;
  const length = dx * dx + dy * dy + dz * dz;
  const t = length > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / length)) : 0;
  return Math.sqrt((px - dx * t) ** 2 + (py - dy * t) ** 2 + (pz - dz * t) ** 2) - radius - (end - radius) * t;
}
