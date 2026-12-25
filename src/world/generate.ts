import { MathUtils, Vector3 } from 'three';
import { Rock } from '@/config/rocks';
import { eachCell } from './drill';
import { fractal } from './noise';
import { CELL, cellX, cellY, cellZ, FULL, indexOf, Planet, SIZE, toWorld } from './planet';
import { type Random, seeded } from './random';

const { clamp, lerp, smoothstep } = MathUtils;

/** Average ground level, m from the centre. */
export const RADIUS = 44;
const CORE = 13;
/** Everything below this is plain rock, so the surface shape is not computed there. */
const CRUST = 30;
const TURF = 0.7;

/** Shape of the ground in one direction from the centre. */
interface Column {
  /** Where rock begins, m from the centre. */
  rock: number;
  /** Where the ground ends, m from the centre. */
  top: number;
  /** 0 is soil, 1 is sand. */
  desert: number;
  /** 1 in bare mountains. */
  mountain: number;
}

export interface World {
  planet: Planet;
  /** Unit direction from the centre to the starting place. */
  start: Vector3;
  /** Where the nearest cave opens. */
  entrance: Vector3;
  /** Centres of the big rooms in the rock. */
  rooms: Vector3[];
  /** Radius of the untouched ground in a direction. */
  topAt: (direction: Vector3) => number;
}

export function generate(seed: number): World {
  const planet = new Planet();
  const column = shape(seed);
  const random = seeded(seed + 77);
  layGround(planet, column, seed);
  const { start, mountain } = findStart(column);
  const caves = digCaves(planet, column, random, seed, mountain);
  growCrystals(planet, caves.rooms, random);
  hideSand(planet, random);
  return { planet, start, entrance: caves.entrance, rooms: caves.rooms.map(({ at }) => at), topAt: (d) => column(d.x, d.y, d.z).top };
}

function shape(seed: number): (x: number, y: number, z: number) => Column {
  const regions = fractal(seed + 1, 3);
  const dryness = fractal(seed + 2, 3);
  const hills = fractal(seed + 3, 4);
  const ridges = fractal(seed + 4, 4);
  const dunes = fractal(seed + 5, 2);
  return (x, y, z) => {
    const mountain = smoothstep(regions(x * 1.7, y * 1.7, z * 1.7), 0.06, 0.34);
    const desert = smoothstep(dryness(x * 1.8, y * 1.8, z * 1.8), 0, 0.12) * (1 - smoothstep(mountain, 0.1, 0.5));
    const hill = hills(x * 4, y * 4, z * 4);
    const ridge = 1 - Math.abs(ridges(x * 4.5, y * 4.5, z * 4.5)) * 2.2;
    const rock = RADIUS - 5 + hill * 1.6 - desert * 4.5 + mountain * (6 + 4.5 * Math.max(0, ridge));
    const wave = 1 - Math.abs(dunes(x * 9, y * 5, z * 9)) * 2;
    const cover = RADIUS + hill * 2 + desert * wave * 1.1 - mountain * 5;
    return { rock, top: Math.max(rock, cover), desert, mountain };
  };
}

function layGround(planet: Planet, column: (x: number, y: number, z: number) => Column, seed: number): void {
  const rough = fractal(seed + 6, 3);
  // The shape changes slowly, so it is computed on every fourth cell and interpolated between them.
  const coarse = 4;
  const side = SIZE / coarse + 1;
  const rocks = new Float32Array(side ** 3);
  const tops = new Float32Array(side ** 3);
  const deserts = new Float32Array(side ** 3);
  for (let k = 0, i = 0; k < side; k++) {
    for (let j = 0; j < side; j++) {
      for (let h = 0; h < side; h++, i++) {
        const [x, y, z] = [toWorld(h * coarse), toWorld(j * coarse), toWorld(k * coarse)];
        const r = Math.hypot(x, y, z);
        if (r < CRUST - 4 || r > SIZE * CELL * 0.5 + 4) continue;
        const { rock, top, desert } = column(x / r, y / r, z / r);
        rocks[i] = rock;
        tops[i] = top;
        deserts[i] = desert;
      }
    }
  }
  const between = (grid: Float32Array, x: number, y: number, z: number): number => {
    const h = Math.floor(x / coarse);
    const j = Math.floor(y / coarse);
    const k = Math.floor(z / coarse);
    const u = x / coarse - h;
    const v = y / coarse - j;
    const w = z / coarse - k;
    const i = h + side * (j + side * k);
    const plane = (o: number): number =>
      lerp(lerp(grid[o], grid[o + 1], u), lerp(grid[o + side], grid[o + side + 1], u), v);
    return lerp(plane(i), plane(i + side * side), w);
  };

  for (let k = 3; k < SIZE - 3; k++) {
    for (let j = 3; j < SIZE - 3; j++) {
      for (let h = 3; h < SIZE - 3; h++) {
        const [x, y, z] = [toWorld(h), toWorld(j), toWorld(k)];
        const r = Math.sqrt(x * x + y * y + z * z);
        if (r > SIZE * CELL * 0.5 - 1.5) continue;
        const i = indexOf(h, j, k);
        if (r < CRUST) {
          planet.solid[i] = planet.fill[i] = FULL;
          planet.rock[i] = r < CORE ? Rock.Core : Rock.Stone;
          continue;
        }
        let rockTop = between(rocks, h, j, k);
        let top = between(tops, h, j, k);
        if (r > Math.max(rockTop, top) + 2) continue;
        const bare = rockTop > top - 0.3;
        if (r > rockTop - 2 && bare) {
          rockTop += rough(x * 0.35, y * 0.35, z * 0.35) * 0.55;
          top = rockTop;
        }
        const total = Math.round(clamp(0.5 + (top - r) / CELL, 0, 1) * FULL);
        const stone = Math.min(total, Math.round(clamp(0.5 + (rockTop - r) / CELL, 0, 1) * FULL));
        planet.fill[i] = total;
        if (between(deserts, h, j, k) > 0.5) {
          planet.solid[i] = stone;
          planet.loose[i] = total - stone;
          planet.rock[i] = Rock.Stone;
          planet.grain[i] = Rock.Sand;
        } else {
          planet.solid[i] = total;
          planet.rock[i] = stone >= total - stone ? Rock.Stone : top - r < TURF ? Rock.Turf : Rock.Soil;
        }
      }
    }
  }
}

/** A plain with a desert and a mountain within a short walk. */
function findStart(column: (x: number, y: number, z: number) => Column): { start: Vector3; mountain: Vector3 } {
  const count = 3000;
  const spots = Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * i + 1) / count;
    const turn = i * Math.PI * (3 - Math.sqrt(5));
    const ring = Math.sqrt(1 - y * y);
    const at = new Vector3(Math.cos(turn) * ring, y, Math.sin(turn) * ring);
    return { at, ...column(at.x, at.y, at.z) };
  });
  const deserts = spots.filter(({ desert }) => desert > 0.9);
  const mountains = spots.filter(({ mountain }) => mountain > 0.95);
  const nearest = (from: Vector3, places: typeof spots): (typeof spots)[number] =>
    places.reduce((best, spot) => (from.distanceToSquared(spot.at) < from.distanceToSquared(best.at) ? spot : best), places[0]);
  let best = Infinity;
  let start = spots[0].at;
  for (const { at, desert, mountain, rock, top } of spots) {
    if (desert > 0.02 || mountain > 0.02 || top - rock < 3) continue;
    const away = [deserts, mountains].map((places) => (places.length > 0 ? at.distanceTo(nearest(at, places).at) : 2));
    // Half a radian is some twenty metres.
    const cost = Math.max(...away) + (Math.min(...away) < 0.2 ? 1 : 0);
    if (cost >= best) continue;
    best = cost;
    start = at;
  }
  return { start, mountain: (mountains.length > 0 ? nearest(start, mountains) : spots[0]).at };
}

interface Room {
  at: Vector3;
  radius: number;
}

/** Rooms deep in the rock, passages between them, and ways in through the mountains. */
function digCaves(
  planet: Planet,
  column: (x: number, y: number, z: number) => Column,
  random: Random,
  seed: number,
  mountain: Vector3,
): { rooms: Room[]; entrance: Vector3 } {
  const rough = fractal(seed + 7, 2);
  const carve = (at: Vector3, radius: number): void =>
    eachCell(planet, at, radius + 1.5, (i, distance) => {
      if (planet.solid[i] === 0 || planet.rock[i] !== Rock.Stone) return;
      const bumps = rough(toWorld(cellX(i)) * 0.4, toWorld(cellY(i)) * 0.4, toWorld(cellZ(i)) * 0.4);
      const edge = radius / CELL + bumps * 1.2;
      const left = Math.round(clamp(0.5 + distance - edge, 0, 1) * FULL);
      if (left >= planet.solid[i]) return;
      planet.solid[i] = left;
      planet.fill[i] = left + planet.loose[i];
    });
  // A passage bends around the planet's centre: a straight one would run into the core.
  const passage = (from: Vector3, to: Vector3, radius: number): void => {
    const [low, high] = [from.length(), to.length()];
    const angle = from.angleTo(to);
    const axis = from.clone().cross(to).normalize();
    const length = Math.hypot((angle * (low + high)) / 2, high - low);
    const [bendX, bendY, bendZ] = [random() * 99, random() * 99, random() * 99];
    for (let s = 0; s <= length; s += 0.8) {
      const sway = Math.sin((s / length) * Math.PI) * 5;
      const at = from.clone().applyAxisAngle(axis, (angle * s) / length).setLength(lerp(low, high, s / length));
      at.x += rough(bendX + s * 0.09, 0, 0) * sway;
      at.y += rough(0, bendY + s * 0.09, 0) * sway;
      at.z += rough(0, 0, bendZ + s * 0.09) * sway;
      at.clampLength(CORE + radius + 1, Infinity);
      carve(at, radius + rough(s * 0.2, bendX, 0) * 0.5);
    }
  };

  const rooms: Room[] = [];
  for (let tries = 0; rooms.length < 9 && tries < 400; tries++) {
    const direction = rooms.length === 0 ? mountain.clone() : new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
    const radius = 4 + random() * 3.5;
    const deepest = CORE + radius + 3;
    const at = direction.multiplyScalar(deepest + random() * (RADIUS - 11 - radius - deepest));
    if (rooms.every((room) => room.at.distanceTo(at) > room.radius + radius + 5)) rooms.push({ at, radius });
  }
  for (const [i, room] of rooms.entries()) {
    carve(room.at, room.radius * 0.6);
    for (let s = 0; s < 5; s++) {
      const aside = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(room.radius);
      carve(room.at.clone().add(aside), room.radius * (0.55 + random() * 0.3));
    }
    const nearest = rooms.slice(0, i).sort((a, b) => a.at.distanceTo(room.at) - b.at.distanceTo(room.at))[0];
    if (nearest) passage(room.at, nearest.at, 2.3 + random() * 0.7);
  }

  const wayIn = (direction: Vector3): Vector3 => {
    const { top } = column(direction.x, direction.y, direction.z);
    const mouth = direction.clone().multiplyScalar(top + 1);
    const nearest = rooms.reduce((best, room) => (room.at.distanceTo(mouth) < best.at.distanceTo(mouth) ? room : best));
    passage(mouth, nearest.at, 2.7);
    return mouth;
  };
  const entrance = wayIn(mountain);
  for (let extra = 0, tries = 0; extra < 3 && tries < 300; tries++) {
    const direction = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
    if (column(direction.x, direction.y, direction.z).mountain < 0.95 || direction.distanceTo(mountain) < 0.6) continue;
    wayIn(direction);
    extra++;
  }
  return { rooms, entrance };
}

/** Crystal lumps in the walls of the rooms. */
function growCrystals(planet: Planet, rooms: Room[], random: Random): void {
  for (const { at, radius } of rooms) {
    for (let lump = 0; lump < 7; lump++) {
      const direction = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
      const from = at.clone();
      const to = at.clone().addScaledVector(direction, radius * 3);
      const hit = planet.cast(from, to);
      if (hit === null) continue;
      eachCell(planet, from.lerp(to, hit), 0.8 + random() * 1.2, (i) => {
        if (planet.rock[i] === Rock.Stone) planet.rock[i] = Rock.Crystal;
      });
    }
  }
}

/** Closed pockets of sand in the rock: a tunnel that opens one gets flooded. */
function hideSand(planet: Planet, random: Random): void {
  for (let pocket = 0, tries = 0; pocket < 40 && tries < 2000; tries++) {
    const radius = 1.5 + random() * 2;
    const direction = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
    const at = direction.multiplyScalar(CORE + 4 + random() * (RADIUS - CORE - 12));
    let closed = true;
    eachCell(planet, at, radius + 1.5, (i) => {
      if (planet.solid[i] < FULL || planet.rock[i] !== Rock.Stone) closed = false;
    });
    if (!closed) continue;
    pocket++;
    eachCell(planet, at, radius, (i) => {
      planet.solid[i] = 0;
      planet.loose[i] = FULL;
      planet.grain[i] = Rock.Sand;
    });
  }
}
