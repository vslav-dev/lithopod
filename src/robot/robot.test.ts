import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { Rock, ROCKS } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import { eachCell } from '@/world/drill';
import { Formula } from '@/world/formula';
import { FULL, indexAt, keyAt } from '@/world/grid';
import { Ground, TICK } from '@/world/ground';
import { Planet } from '@/world/planet';
import { HULL, type Pose, Robot } from './robot';

const DT = 1 / 60;

const RADIUS = 440;

/** A small planet with its start. */
class World {
  readonly formula: Formula;
  readonly planet: Planet;
  readonly start: Vector3;

  constructor(seed: number) {
    this.formula = new Formula(seed, RADIUS);
    this.planet = new Planet(this.formula);
    this.start = this.formula.start;
  }

  topAt(d: Vector3): number {
    return this.formula.topAt(d);
  }

  carve(at: Vector3, radius: number): void {
    eachCell(at, radius, (x, y, z) => this.planet.set(x, y, z, 0, 0, 0));
  }

  fill(at: Vector3, radius: number): void {
    eachCell(at, radius, (x, y, z) => this.raise(x, y, z));
  }

  /** Puts stone where the formula has none. Nothing in the game does that, so the planet has no way to do it either. */
  raise(x: number, y: number, z: number): void {
    this.planet.set(x, y, z, 0, 0, 0);
    this.planet.chunk(keyAt(x, y, z)).block.put(indexAt(x, y, z), FULL, Rock.Stone, 0, 0);
  }
}

class Rig {
  readonly ground: Ground;
  robot: Robot;
  readonly look = new Vector3();
  readonly top = new Vector3();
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
    const top = at.clone().setLength(world.topAt(at) + 20);
    const hit = world.planet.cast(top, at.clone().setLength(world.topAt(at) - 40)) ?? 0;
    this.robot.place(at, top.length() - 60 * hit + tuning.ride, ahead);
    this.look.copy(ahead);
    this.top.copy(ahead);
  }

  run(seconds: number, each?: () => void): void {
    for (let t = 0; t < seconds; t += DT) {
      each?.();
      this.robot.step(DT, { look: this.look, top: this.top, ahead: this.ahead, aside: 0, haste: this.haste, jump: this.jump, working: this.working });
      this.jump = false;
      this.clock += DT;
      if (this.clock < TICK) continue;
      this.clock -= TICK;
      this.ground.tick(this.robot.position);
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
    return (this.world.planet.cast(position, position.clone().setLength(position.length() - 10)) ?? 1) * 10;
  }
}

const worlds = new Map<number, World>();
/** A planet for reading only. */
function world(seed: number): World {
  if (!worlds.has(seed)) worlds.set(seed, new World(seed));
  return worlds.get(seed)!;
}

const rigAtStart = (w: World): Rig => {
  const { entrance } = w.formula;
  const ahead = entrance!.clone().sub(w.start.clone().multiplyScalar(entrance!.length()));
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
  // Not straight on: there is the cave.
  test.each([0.6, 1.1, 2.2])('walks for a long time in direction %f without getting stuck, falling or sinking', (turn) => {
    const rig = rigAtStart(world(seed));
    const { robot } = rig;
    // The last walk is a run.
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
      away = Math.max(away, robot.position.angleTo(rig.world.start) * RADIUS);
      rig.world.planet.evict(robot.position, 100);
      expect(rig.world.planet.isGround(robot.position)).toBe(false);
    }
    expect(stuck).toBeLessThan(3);
    expect(adrift).toBeLessThan(4);
    // Even if all the way goes over sand.
    expect(away).toBeGreaterThan(50 * tuning.speed * ROCKS[Rock.Sand].pace);
  }, 60_000);
});

/** A planet with a stone shaft right under the start, closed at the bottom. */
function shaft(radius: number, depth: number): Rig {
  const w = new World(5);
  const top = w.topAt(w.start);
  for (let r = top - 4; r > top - depth - 3; r -= 0.5) w.fill(w.start.clone().multiplyScalar(r), radius + 3);
  for (let r = top + 3; r > top - depth; r -= 0.5) w.carve(w.start.clone().multiplyScalar(r), radius);
  const aside = new Vector3(1, 2, 3).cross(w.start).normalize();
  const at = w.start.clone().multiplyScalar(top).addScaledVector(aside, 6).normalize();
  return new Rig(w, at, aside.negate());
}

const down = ({ robot }: Rig): Vector3 => robot.position.clone().normalize().negate();

/** Walks over the hole under the start, looks down and goes. */
function goDown(rig: Rig): void {
  const { robot, world: w } = rig;
  rig.run(4, () => {
    const to = w.start.clone().multiplyScalar(rig.height).sub(robot.position);
    rig.look.copy(to).normalize();
    rig.ahead = to.length() > 0.4 ? 1 : 0;
  });
  expect(robot.support).toBeGreaterThan(0.9);
  rig.ahead = 1;
  rig.run(4, () => rig.look.copy(down(rig)));
}

test('goes down a shaft on its walls and climbs out again', () => {
  const rig = shaft(2.2, 14);
  const { robot } = rig;
  const top = rig.height;
  goDown(rig);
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
    rig.look.copy(down(rig)).negate();
    highest = Math.max(highest, rig.height);
  });
  expect(top - highest).toBeLessThan(1);
});

test('climbs a stone cliff', () => {
  const w = new World(6);
  const top = w.topAt(w.start);
  const ahead = new Vector3(1, 2, 3).cross(w.start).normalize();
  // A stone block 9 m high in front of the robot.
  const block = w.start.clone().multiplyScalar(top + 1).addScaledVector(ahead, 14);
  const from = new Vector3();
  eachCell(block, 14, (x, y, z) => {
    from.set(x + 0.5, y + 0.5, z + 0.5).sub(block);
    if (Math.abs(from.dot(ahead)) <= 7 && from.dot(w.start) <= 8) w.raise(x, y, z);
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
  const w = new World(7);
  const rig = rigAtStart(w);
  rig.run(1);
  const before = rig.height;
  w.carve(rig.robot.position.clone().setLength(before - 3), 6);
  let fastest = 0;
  rig.run(4, () => (fastest = Math.max(fastest, rig.robot.velocity.length())));
  expect(fastest).toBeGreaterThan(3);
  expect(before - rig.height).toBeGreaterThan(3);
  expect(rig.robot.support).toBeGreaterThan(0.9);
  expect(rig.robot.up.angleTo(rig.robot.position)).toBeLessThan(0.8);
});

test('gets out of a sand pit that slides in on it', () => {
  const w = new World(9);
  const directions = Array.from({ length: 4000 }, (_, i) => new Vector3(Math.sin(i * 1.3), Math.sin(i * 2.1 + 1), Math.sin(i * 3.7 + 2)).normalize());
  const at = directions.find((d) => w.formula.column(d.x, d.y, d.z).desert === 1 && [1, 3, 5].every((deep) => w.planet.rockAt(d.clone().multiplyScalar(w.topAt(d) - deep)) === Rock.Sand))!;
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
  expect(before - rig.height).toBeGreaterThan(1.2);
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
  const w = new World(8);
  const rig = rigAtStart(w);
  const { robot, ground } = rig;
  // Put the robot in a hollow deep in the rock and let it drill level ahead.
  const deep = w.topAt(w.start) - 40;
  const at = w.start.clone().multiplyScalar(deep);
  w.fill(at, 8);
  w.carve(at, 4);
  robot.place(w.start, deep, robot.forward);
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

test('steers with its thrusters in the air, but not on the ground', () => {
  const fly = (ahead: number): { way: number; thrust: number; fastest: number } => {
    const rig = rigAtStart(world(1));
    const { robot } = rig;
    rig.run(1);
    const from = robot.position.clone().normalize();
    rig.jump = true;
    let thrust = 0;
    let fastest = 0;
    let isDown = false;
    rig.run(3, () => {
      // Only the flight counts, not the walk after it.
      const isFlying = robot.legs.every(({ planted }) => !planted);
      isDown ||= robot.landing > 0;
      rig.ahead = isDown ? 0 : isFlying ? ahead : 0;
      thrust = Math.max(thrust, robot.thrust.length());
      const sky = robot.position.clone().normalize();
      if (isFlying) fastest = Math.max(fastest, robot.velocity.clone().addScaledVector(sky, -robot.velocity.dot(sky)).length());
      if (!isFlying) expect(robot.thrust.length()).toBe(0);
    });
    return { way: robot.position.clone().normalize().angleTo(from) * rig.height, thrust, fastest };
  };
  const [idle, steered] = [fly(0), fly(1)];
  expect(idle.thrust).toBe(0);
  // A slope pushes a little to the side.
  expect(idle.way).toBeLessThan(1);
  expect(steered.thrust).toBeGreaterThan(5);
  expect(steered.way).toBeGreaterThan(2);
  expect(steered.fastest).toBeLessThan(tuning.speed + 1);
});

test('turns and walks where the top of the screen points while the driver looks straight down', () => {
  const rig = rigAtStart(world(1));
  const { robot, look, top } = rig;
  const from = robot.position.clone();
  const way = robot.right.clone();
  rig.ahead = 1;
  rig.run(3, () => {
    look.copy(robot.up).negate();
    top.copy(way);
  });
  expect(robot.forward.dot(way)).toBeGreaterThan(0.95);
  expect(robot.position.clone().sub(from).dot(way)).toBeGreaterThan(5);
});

test.each([0, 0.05, -0.05])('lands after jumping from a ridge with lateral input %f', (aside) => {
  const w = world(1);
  const north = w.formula.entrance!.clone().projectOnPlane(w.start).normalize();
  // 4.80° N, 30.30° E, facing along the ridge.
  const at = w.start.clone().applyAxisAngle(north, 30.3 * Math.PI / 180);
  const ahead = north.clone().applyAxisAngle(at, 0.4);
  at.applyAxisAngle(at.clone().cross(north), 4.8 * Math.PI / 180);
  const rig = new Rig(w, at, ahead);
  const { robot, look, top } = rig;
  rig.run(2);
  expect(robot.support).toBeGreaterThan(0.9);
  let peak = 0;
  const start = rig.height;
  for (let i = 0; i < 150; i++) {
    robot.step(DT, { look, top, ahead: 0, aside: i > 30 ? aside : 0, haste: 1, jump: i === 0, working: false });
    peak = Math.max(peak, rig.height - start);
    expect(robot.braced).toBe(false);
  }
  expect(peak).toBeGreaterThan(1.5);
  expect(rig.clearance).toBeLessThan(3);
  expect(robot.support).toBeGreaterThan(0.9);
  expect(robot.legs.filter((leg) => leg.planted).length).toBeGreaterThanOrEqual(3);
});

/** Stands over a narrow hole. */
function onRim(): Rig {
  const w = new World(1);
  const rig = rigAtStart(w);
  rig.run(1);
  for (let depth = 1; depth <= 6; depth++) w.carve(w.start.clone().multiplyScalar(rig.height - depth), 1.2);
  rig.run(2);
  return rig;
}

/** Holds on to the walls of a shaft. */
function onWalls(): Rig {
  const rig = shaft(2.2, 14);
  goDown(rig);
  rig.ahead = 0;
  rig.run(3);
  return rig;
}

test.each([
  ['level ground', () => rigAtStart(world(1)), 0.01],
  ['the rim of a hole', onRim, 0.01],
  // Here a robot shifts its feet all the time, loaded or not.
  ['the walls of a shaft', onWalls, 0.3],
] as const)('a loaded robot stands on %s as it stood', (_, make, limit) => {
  const rig = make();
  rig.run(1);
  const { position, legs } = rig.robot;
  const saved = JSON.stringify(rig.robot.pose);
  rig.robot = new Robot(rig.world.planet);
  rig.robot.restore(JSON.parse(saved) as Pose);
  rig.run(DT);
  expect(rig.robot.legs.map(({ planted }) => planted)).toEqual(legs.map(({ planted }) => planted));
  rig.run(3);
  expect(rig.robot.position.distanceTo(position)).toBeLessThan(limit);
});

test('feet around a narrow hole carry the hull on the rim', () => {
  const before = rigAtStart(world(1)).height;
  const rig = onRim();
  expect(rig.clearance).toBeGreaterThan(4);
  expect(rig.robot.braced).toBe(true);
  expect(rig.robot.support).toBe(1);
  expect(Math.abs(rig.height - before)).toBeLessThan(0.3);
});
