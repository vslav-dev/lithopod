import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { Mirror } from '@/world/mirror';
import { bendArch, COXA, FEMUR, METATARSUS, newLeg, poseLeg, TARSUS, TIBIA } from './leg';

const LENGTHS = [COXA, FEMUR, TIBIA, METATARSUS, TARSUS];
const body = { position: new Vector3(0, 50, 0), up: new Vector3(0, 1, 0), forward: new Vector3(0, 0, 1), right: new Vector3(-1, 0, 0) };
const still = new Vector3();

describe('the arch of the three long segments', () => {
  test.each([0.6, 1, 1.8, 2.6, 3.2, 3.39])('spans %f m and keeps the lengths', (span) => {
    const { knee, shin, span: real } = bendArch(span);
    expect(real).toBeCloseTo(span, 2);
    expect(Math.hypot(knee.along, knee.aside)).toBeCloseTo(FEMUR, 5);
    expect(Math.hypot(shin.along - knee.along, shin.aside - knee.aside)).toBeCloseTo(TIBIA, 5);
    expect(Math.hypot(real - shin.along, shin.aside)).toBeCloseTo(METATARSUS, 5);
    expect(knee.aside).toBeGreaterThan(0);
    expect(shin.aside).toBeGreaterThan(0);
  });
});

describe('the leg', () => {
  test.each([
    ['at rest', new Vector3(0, 48.65, 2.6)],
    ['far ahead', new Vector3(0.5, 48.4, 3.8)],
    ['close under the hull', new Vector3(0, 48.6, 1)],
    ['on a wall above', new Vector3(0, 51.5, 2.2)],
  ])('%s keeps its segments whole and reaches the foot', (_, foot) => {
    const leg = newLeg(0);
    leg.foot.copy(foot);
    poseLeg(leg, body, new Mirror(0), still, 1);
    LENGTHS.forEach((length, i) => expect(leg.joints[i].distanceTo(leg.joints[i + 1])).toBeCloseTo(length, 4));
    expect(leg.joints[5].distanceTo(foot)).toBeLessThan(0.02);
    expect(leg.joints[2].y).toBeGreaterThan(leg.joints[1].y);
  });
});
