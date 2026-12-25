import type { Vector3 } from 'three';

/** Degrees: latitude grows to the north, longitude to the east. */
export interface Coordinates {
  north: number;
  east: number;
}

const DEGREE = Math.PI / 180;

/** Coordinates on the planet. The start is at 0°, 0°. */
export class Compass {
  private readonly east: Vector3;

  /** Both directions have a length of 1 and stand square to each other. */
  constructor(
    private readonly start: Vector3,
    private readonly north: Vector3,
  ) {
    this.east = north.clone().cross(start);
  }

  at(position: Vector3): Coordinates {
    const { start, north, east } = this;
    return {
      north: Math.asin(Math.max(-1, Math.min(1, position.dot(north) / position.length()))) / DEGREE,
      east: Math.atan2(position.dot(east), position.dot(start)) / DEGREE,
    };
  }
}
