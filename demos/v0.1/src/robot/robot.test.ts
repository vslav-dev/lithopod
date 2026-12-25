import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import { eachCell } from '@/world/drill';
import { generate, type World } from '@/world/generate';
import { Ground, TICK } from '@/world/ground';
import { HULL, Robot } from './robot';

const DT = 1 / 60;

class Rig {
  readonly ground: Ground;
  readonly robot: Robot;
  readonly look = new Vector3();
  ahead = 0;
  haste = 1;
  jump = false;
  working = false;
  private clock = 0;

  constructor(
    readonly world: World,
    at: Vector3,
    ahead: Vector3,
  ) {
    this.ground = new Ground(world.planet);
    this.robot = new Robot(world.planet);
    const top = at.clone().setLength(60);
    const height = 60 * (1 - (world.planet.cast(top, new Vector3()) ?? 1));
    this.robot.place(at, height + tuning.ride, ahead);
    this.look.copy(ahead);
  }

  run(seconds: number, each?: () => void): void {
    for (let t = 0; t < seconds; t += DT) {
      each?.();
      this.robot.step(DT, { look: this.look, ahead: this.ahead, aside: 0, haste: this.haste, jump: this.jump, working: this.working });
      this.jump = false;
      this.clock += DT;
      if (this.clock < TICK) continue;
      this.clock -= TICK;
      this.ground.tick();
    }
  }

  /** Keeps going around the planet in the plane it started in. */
  goAlong(axis: Vector3): void {
    this.look.crossVectors(axis, this.robot.up).normalize();
    this.ahead = 1;
  }

  get height(): number {
    return this.robot.position.length();
  }

  /** Free space under the centre of the hull. */
  get clearance(): number {
    const { position } = this.robot;
    return (this.world.planet.cast(position, position.clone().multiplyScalar(0.8)) ?? 1) * position.length() * 0.2;
  }
}

const worlds = new Map<number, World>();
/** A planet for reading only. */
function world(seed: number): World {
  if (!worlds.has(seed)) worlds.set(seed, generate(seed));
  return worlds.get(seed)!;
}

const rigAtStart = (w: World): Rig => {
  const ahead = w.entrance.clone().sub(w.start.clone().multiplyScalar(w.entrance.length()));
  return new Rig(w, w.start, ahead.addScaledVector(w.start, -ahead.dot(w.start)).normalize());
};

test('stands still on its feet at the ride height', () => {
  const rig = rigAtStart(world(1));
  rig.run(2);
  const { robot } = rig;
  expect(robot.support).toBe(1);
  expect(robot.legs.filter(({ planted }) => planted)).toHaveLength(6);
  expect(Math.abs(rig.clearance - tuning.ride)).toBeLessThan(0.35);
  const at = robot.position.clone();
  const steps: number[] = [];
  rig.run(3, () => steps.push(robot.footfalls.length));
  expect(robot.position.distanceTo(at)).toBeLessThan(0.05);
  expect(steps.reduce((sum, n) => sum + n)).toBe(0);
});

describe.each([1, 2, 3])('on planet %i', (seed) => {
  test.each([0, 1.1, 2.2])('goes around in direction %f without getting stuck, falling or sinking', (turn) => {
    const rig = rigAtStart(world(seed));
    const { robot } = rig;
    // The last lap is a run.
    rig.haste = turn > 2 ? 1.7 : 1;
    const axis = robot.right.clone().negate().applyAxisAngle(robot.up, turn);
    let stuck = 0;
    let adrift = 0;
    let away = 0;
    let slowest = Infinity;
    const last = robot.position.clone();
    for (let second = 0; second < 50; second++) {
      rig.run(1, () => {
        rig.goAlong(axis);
        if (robot.support < 0.3) adrift += DT;
      });
      const pace = robot.position.distanceTo(last);
      slowest = Math.min(slowest, pace);
      if (pace < 1) stuck++;
      last.copy(robot.position);
      away = Math.max(away, robot.position.angleTo(rig.world.start));
      expect(rig.world.planet.isGround(robot.position)).toBe(false);
    }
    expect(stuck).toBeLessThan(3);
    expect(adrift).toBeLessThan(4);
    expect(away).toBeGreaterThan(2.5);
  }, 60_000);
});

/** A planet with a stone shaft right under the start, closed at the bottom. */
function shaft(radius: number, depth: number): { rig: Rig; at: Vector3 } {
  const w = generate(5);
  const top = w.topAt(w.start);
  for (let r = top - 4; r > top - depth - 3; r -= 0.4) {
    eachCell(w.planet, w.start.clone().multiplyScalar(r), radius + 3, (i) => {
      w.planet.rock[i] = Rock.Stone;
      w.planet.set(i, 255, 0);
    });
  }
  for (let r = top + 3; r > top - depth; r -= 0.4) {
    eachCell(w.planet, w.start.clone().multiplyScalar(r), radius, (i) => w.planet.set(i, 0, 0));
  }
  const aside = new Vector3(1, 2, 3).cross(w.start).normalize();
  const at = w.start.clone().multiplyScalar(top).addScaledVector(aside, 6).normalize();
  return { rig: new Rig(w, at, aside.clone().negate()), at: aside };
}

test('goes down a shaft on its walls and climbs out again', () => {
  const { rig } = shaft(2.2, 14);
  const { robot, world: w } = rig;
  const top = rig.height;
  const down = (): Vector3 => robot.position.clone().normalize().negate();
  // Walk over the hole, then look down and go.
  rig.run(4, () => {
    const to = w.start.clone().multiplyScalar(rig.height).sub(robot.position);
    rig.look.copy(to).normalize();
    rig.ahead = to.length() > 0.4 ? 1 : 0;
  });
  expect(robot.support).toBeGreaterThan(0.9);
  rig.ahead = 1;
  rig.run(4, () => rig.look.copy(down()));
  expect(top - rig.height).toBeGreaterThan(8);
  const speed = robot.velocity.length();
  expect(speed).toBeLessThan(7);
  rig.ahead = 0;
  rig.run(3);
  const held = rig.height;
  rig.run(1);
  expect(Math.abs(rig.height - held)).toBeLessThan(0.1);
  rig.ahead = 1;
  let highest = 0;
  rig.run(8, () => {
    rig.look.copy(down()).negate();
    highest = Math.max(highest, rig.height);
  });
  expect(top - highest).toBeLessThan(1);
});

test('climbs a stone cliff', () => {
  const w = generate(6);
  const top = w.topAt(w.start);
  const ahead = new Vector3(1, 2, 3).cross(w.start).normalize();
  // A stone block 9 m high in front of the robot.
  const block = w.start.clone().multiplyScalar(top + 1).addScaledVector(ahead, 14);
  eachCell(w.planet, block, 14, (i) => {
    const x = (i % 224) * 0.5 - 55.75 - block.x;
    const y = (Math.floor(i / 224) % 224) * 0.5 - 55.75 - block.y;
    const z = Math.floor(i / 224 / 224) * 0.5 - 55.75 - block.z;
    const along = Math.abs(x * ahead.x + y * ahead.y + z * ahead.z);
    const high = x * w.start.x + y * w.start.y + z * w.start.z;
    if (along > 7 || high > 8) return;
    w.planet.rock[i] = Rock.Stone;
    w.planet.set(i, 255, 0);
  });
  const rig = new Rig(w, w.start, ahead);
  const before = rig.height;
  let peak = 0;
  let tilt = 0;
  rig.run(8, () => {
    rig.goAlong(ahead.clone().cross(w.start).negate());
    peak = Math.max(peak, rig.height);
    tilt = Math.max(tilt, rig.robot.up.angleTo(rig.robot.position));
  });
  expect(peak - before).toBeGreaterThan(7);
  expect(tilt).toBeGreaterThan(0.9);
});

test('falls when its ground is dug away and lands on its feet', () => {
  const w = generate(7);
  const rig = rigAtStart(w);
  rig.run(1);
  const before = rig.height;
  eachCell(w.planet, rig.robot.position.clone().multiplyScalar(0.93), 6, (i) => w.planet.set(i, 0, 0));
  let fastest = 0;
  rig.run(4, () => (fastest = Math.max(fastest, rig.robot.velocity.length())));
  expect(fastest).toBeGreaterThan(3);
  expect(before - rig.height).toBeGreaterThan(3);
  expect(rig.robot.support).toBeGreaterThan(0.9);
  expect(rig.robot.up.angleTo(rig.robot.position)).toBeLessThan(0.8);
});

test('gets out of a sand pit that slides in on it', () => {
  const w = generate(9);
  const directions = Array.from({ length: 2000 }, (_, i) => new Vector3(Math.sin(i * 1.3), Math.sin(i * 2.1 + 1), Math.sin(i * 3.7 + 2)).normalize());
  const sandy = (d: Vector3): boolean =>
    [1, 3, 5].every((deep) => w.planet.rockAt(d.clone().multiplyScalar(w.topAt(d) - deep)) === Rock.Sand);
  const at = directions.find((d) => sandy(d) && [0.1, -0.1].every((s) => sandy(d.clone().add(new Vector3(s, s, 0)).normalize())))!;
  const rig = new Rig(w, at, new Vector3(1, 2, 3).cross(at).normalize());
  const { robot, ground } = rig;
  rig.run(1);
  const before = rig.height;
  let clock = 0;
  rig.run(4, () => {
    clock += DT;
    if (clock < TICK) return;
    clock -= TICK;
    ground.drill(robot.position.clone().setLength(robot.position.length() - 2), TICK);
  });
  expect(before - rig.height).toBeGreaterThan(1.5);
  rig.run(3);
  expect(w.planet.isGround(robot.position)).toBe(false);
  const axis = robot.right.clone().negate();
  rig.run(5, () => rig.goAlong(axis));
  expect(w.topAt(robot.position.clone().normalize()) - rig.height).toBeLessThan(0);
  expect(robot.support).toBeGreaterThan(0.5);
});

test('jumps and comes back', () => {
  const rig = rigAtStart(world(1));
  rig.run(1);
  const before = rig.height;
  let peak = 0;
  rig.jump = true;
  rig.run(3, () => (peak = Math.max(peak, rig.height)));
  expect(peak - before).toBeGreaterThan(1.5);
  expect(Math.abs(rig.height - before)).toBeLessThan(0.3);
  expect(rig.robot.support).toBe(1);
});

test('fits into the tunnel it drills in stone', () => {
  const w = generate(8);
  const rig = rigAtStart(w);
  const { robot, ground } = rig;
  // Put the robot in a hollow deep in the rock and let it drill level ahead.
  const at = w.start.clone().multiplyScalar(33);
  eachCell(w.planet, at, 6, (i) => {
    w.planet.rock[i] = Rock.Stone;
    w.planet.set(i, 255, 0);
  });
  eachCell(w.planet, at, 3, (i) => w.planet.set(i, 0, 0));
  robot.place(w.start, 33, robot.forward);
  rig.run(1);
  const axis = robot.right.clone().negate();
  const from = robot.position.clone();
  rig.working = true;
  let clock = 0;
  rig.run(16, () => {
    rig.goAlong(axis);
    rig.look.addScaledVector(robot.position.clone().normalize(), -0.02).normalize();
    const eye = robot.position.clone();
    const to = eye.clone().addScaledVector(rig.look, 14);
    const hit = w.planet.cast(eye, to);
    clock += DT;
    if (hit === null || clock < TICK) return;
    clock -= TICK;
    ground.drill(eye.lerp(to, hit), TICK);
  });
  expect(robot.position.distanceTo(from)).toBeGreaterThan(9);
  expect(w.planet.isGround(robot.position)).toBe(false);
  expect(HULL).toBeLessThan(tuning.drillRadius);
});
