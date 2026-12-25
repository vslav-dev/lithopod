import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { MAP_MODES, MapMode } from '@/config/tuning';
import { stance, type Viewer } from './hologram';

const POLE = new Vector3(0, 1, 0);
const EAST = new Vector3(0, 0, -1);

/** Somebody at 0°, 0° who looks this far to the right of the north and this far up, radians. */
function viewer(right: number, rise: number): Viewer {
  const zenith = new Vector3(1, 0, 0);
  const flat = POLE.clone().multiplyScalar(Math.cos(right)).addScaledVector(EAST, Math.sin(right));
  return {
    position: zenith.clone().multiplyScalar(440),
    look: flat.clone().multiplyScalar(Math.cos(rise)).addScaledVector(zenith, Math.sin(rise)),
    top: flat.clone().multiplyScalar(-Math.sin(rise)).addScaledVector(zenith, Math.cos(rise)),
  };
}

const expectSame = (one: Vector3, two: Vector3): void => expect(one.distanceTo(two)).toBeLessThan(1e-6);

describe('how the map stands', () => {
  test('in every mode its two directions are square', () => {
    for (const { value: mode } of MAP_MODES) {
      for (const rise of [-Math.PI / 2, -1, 0, 0.7, Math.PI / 2]) {
        const { ahead, up } = stance(mode, viewer(0.8, rise), POLE);
        expect(ahead.length()).toBeCloseTo(1);
        expect(up.length()).toBeCloseTo(1);
        expect(ahead.dot(up)).toBeCloseTo(0);
      }
    }
  });

  test('it turns with the player and up stays up, even when the player looks straight down or up', () => {
    const { ahead: level } = stance(MapMode.Heading, viewer(0.8, 0), POLE);
    expectSame(level, viewer(0.8, 0).look);
    for (const rise of [-Math.PI / 2, -1.2, 0.5, Math.PI / 2]) {
      const { ahead, up } = stance(MapMode.Heading, viewer(0.8, rise), POLE);
      expectSame(ahead, level);
      expectSame(up, new Vector3(1, 0, 0));
    }
  });

  test('it tilts with the player', () => {
    const { look, ...rest } = viewer(0.8, -1);
    const { ahead, up } = stance(MapMode.Look, { look, ...rest }, POLE);
    expectSame(ahead, look);
    expectSame(up, rest.top);
  });

  test('it stands still with the north ahead', () => {
    for (const right of [0, 2, 4]) expectSame(stance(MapMode.Fixed, viewer(right, -0.4), POLE).ahead, POLE);
  });
});
