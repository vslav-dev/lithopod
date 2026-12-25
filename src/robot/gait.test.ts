import { Vector3 } from 'three';
import { beforeEach, expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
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

const turns = [60, 120, 144, 0].flatMap((hz) => [1, 1.7].map((haste) => ({ hz, haste })));

test.each(turns)('every leg finishes its steps through a turn at $hz Hz and speed factor $haste', ({ hz, haste }) => {
  Object.assign(drive, { ahead: 1, haste });
  run(2, goOn);
  const airborne = robot.legs.map(() => 0);
  let longest = 0;
  let gap = 0;
  for (const yaw of [2.4, 0, -2.4, 0]) {
    const steps = robot.legs.map(() => 0);
    let frame = 0;
    let elapsed = 0;
    while (elapsed < 4) {
      const dt = 1 / (hz || [60, 144, 90][frame++ % 3]);
      elapsed += dt;
      drive.look.applyAxisAngle(robot.up, yaw * dt).projectOnPlane(robot.up).normalize();
      robot.step(dt, drive);
      robot.legs.forEach((leg, i) => {
        if (robot.footfalls.some(({ at }) => at.equals(leg.foot))) steps[i]++;
        airborne[i] = leg.planted ? 0 : airborne[i] + dt;
        longest = Math.max(longest, airborne[i]);
        if (leg.planted) gap = Math.max(gap, leg.joints[5].distanceTo(leg.foot));
      });
    }
    expect(longest).toBeLessThan(0.45);
    expect(gap).toBeLessThan(0.05);
    if (!yaw) {
      expect(Math.min(...steps)).toBeGreaterThan(5);
      expect(robot.velocity.length()).toBeGreaterThan(tuning.speed * haste * 0.9);
    } else {
      expect(robot.velocity.length()).toBeLessThan(tuning.speed * haste);
      expect(Math.abs(robot.turning)).toBeGreaterThan(1.5);
    }
  }
});

test('running takes several steps to stop and a reversal preserves momentum', () => {
  Object.assign(drive, { ahead: 1, haste: 1.7 });
  run(2, goOn);
  const from = robot.position.clone();
  const along = robot.velocity.clone().normalize();
  drive.ahead = 0;
  let steps = 0;
  run(1.5, () => (steps += robot.footfalls.length));
  expect(robot.position.clone().sub(from).dot(along)).toBeGreaterThan(2);
  expect(steps).toBeGreaterThanOrEqual(3);
  expect(robot.velocity.length()).toBeLessThan(0.15);
  drive.ahead = 1;
  run(2, goOn);
  const before = robot.velocity.clone().normalize();
  drive.look.negate();
  run(0.15);
  expect(robot.velocity.dot(before)).toBeGreaterThan(4);
  run(3);
  expect(robot.velocity.dot(before)).toBeLessThan(-5);
});

test.each([60, 120])('loose rock slips under load and weak gravity extends braking at %i Hz', (hz) => {
  const gravity = tuning.gravity;
  const stop = (rock: Rock, g: number): number => {
    tuning.gravity = g;
    const walker = new Robot(new Planet(ballOf(RADIUS, rock, 6)));
    walker.place(new Vector3(0, 1, 0), RADIUS + tuning.ride, new Vector3(0, 0, 1));
    drive.ahead = 0;
    drive.haste = 1;
    const tick = (): void => {
      drive.look.crossVectors(new Vector3(1, 0, 0), walker.up).normalize();
      walker.step(1 / hz, drive);
    };
    for (let i = 0; i < hz; i++) tick();
    const slipping = (): number => walker.legs.filter((leg) => leg.slip > 0).length;
    expect(slipping()).toBe(0);
    drive.ahead = 1;
    const feet = walker.legs.map((leg) => leg.foot.clone());
    tick();
    if (rock === Rock.Sand) {
      expect(slipping()).toBe(1);
      const index = walker.legs.findIndex((leg) => leg.slip > 0);
      expect(walker.legs[index].foot.clone().sub(feet[index]).dot(drive.look)).toBeLessThan(0);
    }
    for (let i = 0; i < 2 * hz; i++) tick();
    const start = walker.position.clone();
    walker.velocity.copy(drive.look).multiplyScalar(3.6);
    drive.ahead = 0;
    let forwardSlip = false;
    for (let i = 0; i < 2 * hz; i++) {
      const old = walker.legs.map((leg) => leg.foot.clone());
      tick();
      walker.legs.forEach((leg, k) => {
        if (leg.slip && leg.foot.clone().sub(old[k]).dot(drive.look) > 0.001) forwardSlip = true;
      });
    }
    expect(forwardSlip).toBe(rock === Rock.Sand);
    expect(walker.velocity.length()).toBeLessThan(0.15);
    return walker.position.distanceTo(start);
  };
  try {
    const stone = stop(Rock.Stone, gravity);
    expect(stop(Rock.Sand, gravity)).toBeGreaterThan(stone);
    expect(stop(Rock.Stone, 3)).toBeGreaterThan(stone);
  } finally {
    tuning.gravity = gravity;
  }
});

test.each([-1, 1])('sideways run %i, release sprint and reverse without losing a foot', (aside) => {
  Object.assign(drive, { aside, haste: 1.7 });
  run(2);
  const side = robot.right.clone().multiplyScalar(aside);
  expect(robot.velocity.dot(side)).toBeGreaterThan(8);
  drive.haste = 1;
  run(1);
  expect(robot.velocity.dot(side)).toBeCloseTo(tuning.speed, 0);
  drive.aside = 0;
  drive.ahead = -1;
  const before = robot.legs.map((leg) => leg.contacts);
  run(3);
  expect(robot.velocity.dot(robot.forward)).toBeLessThan(-5);
  expect(robot.legs.every((leg, i) => leg.contacts > before[i])).toBe(true);
});

test('a missing landing is cancelled without a phantom footfall', () => {
  const ground = new Planet(ballOf(RADIUS));
  robot = new Robot(ground);
  robot.place(drive.top, RADIUS + tuning.ride, drive.look);
  run(1);
  drive.ahead = 1;
  for (let i = 0; i < 60 && !robot.legs.some((leg) => leg.goal && leg.swing > 0.5); i++) robot.step(DT, drive);
  const leg = robot.legs.find((foot) => foot.goal && foot.swing > 0.5)!;
  const target = leg.goal!.point.clone();
  const contacts = leg.contacts;
  const { x, y, z } = target.clone().floor();
  for (let i = x - 1; i <= x + 1; i++) {
    for (let j = y - 1; j <= y + 1; j++) {
      for (let k = z - 1; k <= z + 1; k++) ground.set(i, j, k, 0, 0, 0);
    }
  }
  run(1, () => {
    expect(robot.footfalls.some(({ at }) => at.equals(target))).toBe(false);
    if (leg.stand) expect(leg.stand.point.equals(target)).toBe(false);
  });
  expect(leg.contacts).toBeGreaterThan(contacts);
});
