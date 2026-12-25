import { Vector3 } from 'three';
import { beforeEach, expect, test } from 'vitest';
import { tuning } from '@/config/tuning';
import { Planet } from '@/world/planet';
import { ball as ballOf } from '@/world/testing';
import { type Drive, Robot } from './robot';

const DT = 1 / 60;
/** The smallest planet the game takes. */
const RADIUS = 100;

/** A smooth stone ball: nothing but the gait decides how the robot moves here. */
const ball = new Planet(ballOf(RADIUS));

let robot: Robot;
let drive: Drive;

const run = (seconds: number, each?: () => void): void => {
  for (let t = 0; t < seconds; t += DT) {
    robot.step(DT, drive);
    drive.jump = false;
    each?.();
  }
};

/** Goes around the ball along one circle. */
const goOn = (): void => void drive.look.crossVectors(new Vector3(1, 0, 0), robot.up).normalize();

beforeEach(() => {
  robot = new Robot(ball);
  robot.place(new Vector3(0, 1, 0), RADIUS + tuning.ride, new Vector3(0, 0, 1));
  drive = { look: new Vector3(0, 0, 1), top: new Vector3(0, 1, 0), ahead: 0, aside: 0, haste: 1, jump: false, working: false };
  run(1);
});

test.each([0.4, 1, 1.7])('at speed factor %f two tripods take turns', (haste) => {
  Object.assign(drive, { ahead: 1, haste });
  run(2, goOn);
  const steps = [0, 0, 0, 0, 0, 0];
  run(6, () => {
    goOn();
    const lifted = robot.legs.flatMap(({ planted }, i) => (planted ? [] : i));
    expect(lifted.length).toBeLessThanOrEqual(3);
    expect(new Set(lifted.map((i) => i % 2)).size).toBeLessThanOrEqual(1);
    for (const { at } of robot.footfalls) steps[robot.legs.findIndex(({ foot }) => foot.equals(at))]++;
  });
  expect(robot.velocity.length()).toBeCloseTo(tuning.speed * haste, 0);
  expect(Math.max(...steps) - Math.min(...steps)).toBeLessThanOrEqual(1);
});

test('planted feet do not slide and the legs end exactly in them', () => {
  drive.ahead = 1;
  const old = robot.legs.map(({ foot, planted }) => ({ foot: foot.clone(), planted }));
  run(6, () => {
    goOn();
    robot.legs.forEach(({ foot, planted, joints }, i) => {
      if (planted && old[i].planted) expect(foot.distanceTo(old[i].foot)).toBe(0);
      if (planted) expect(joints[5].distanceTo(foot)).toBeLessThan(0.05);
      old[i] = { foot: foot.clone(), planted };
    });
  });
});

test('joints move smoothly', () => {
  drive.ahead = 1;
  const old = robot.legs.map(({ joints }) => joints.map((joint) => joint.clone()));
  run(6, () => {
    goOn();
    robot.legs.forEach(({ joints }, i) =>
      joints.forEach((joint, k) => {
        expect(joint.distanceTo(old[i][k]) / DT).toBeLessThan(50);
        old[i][k].copy(joint);
      }),
    );
  });
});

test('a quick turn back leaves every foot on its own side', () => {
  drive.look.negate();
  let fastest = 0;
  let old = 0;
  run(3, () => {
    fastest = Math.max(fastest, Math.abs(robot.turning));
    // The hull has weight: its turn neither starts nor stops at once.
    expect(Math.abs(robot.turning - old)).toBeLessThan(0.3);
    old = robot.turning;
  });
  expect(fastest).toBeGreaterThan(tuning.turn * 0.9);
  expect(fastest).toBeLessThanOrEqual(tuning.turn);
  expect(robot.forward.dot(drive.look)).toBeGreaterThan(0.95);
  for (const { azimuth, foot, planted } of robot.legs) {
    const side = foot.clone().sub(robot.position).normalize();
    const home = robot.forward.clone().multiplyScalar(Math.cos(azimuth)).addScaledVector(robot.right, Math.sin(azimuth));
    expect(planted).toBe(true);
    expect(side.dot(home)).toBeGreaterThan(0.7);
  }
});

test('the hull sinks when it lands and comes to rest again', () => {
  const height = (): number => robot.body.position.clone().sub(robot.position).dot(robot.up);
  drive.jump = true;
  let lowest = 0;
  let landing = 0;
  run(3, () => {
    lowest = Math.min(lowest, height());
    landing = Math.max(landing, robot.landing);
  });
  expect(landing).toBeGreaterThan(3);
  expect(lowest).toBeLessThan(-0.08);
  expect(Math.abs(height())).toBeLessThan(0.05);
});

test('a robot left alone shifts its feet one by one, a drilling one does not', () => {
  let steps = 0;
  run(5, () => (steps += robot.footfalls.length));
  expect(steps).toBe(0);
  run(12, () => {
    steps += robot.footfalls.length;
    expect(robot.legs.filter(({ planted }) => !planted).length).toBeLessThanOrEqual(1);
  });
  expect(steps).toBeGreaterThan(2);
  drive.working = true;
  run(1);
  steps = 0;
  run(8, () => (steps += robot.footfalls.length));
  expect(steps).toBe(0);
});
