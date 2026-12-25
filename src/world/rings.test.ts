import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
import { eachCell } from './drill';
import { Formula } from './formula';
import { CHUNK, keyAt } from './grid';
import { Planet } from './planet';
import { type Piece, type Redraw, Rings } from './rings';

/** What the view would hold. */
class Picture {
  readonly pieces = new Map<number, Piece>();

  apply({ shown, hidden }: Redraw): void {
    for (const key of hidden) this.pieces.delete(key);
    for (const [key, piece] of shown) this.pieces.set(key, piece);
  }

  settle(rings: Rings, eye: Vector3): number {
    let drawn = 0;
    while (rings.improve(eye)) drawn++;
    this.apply(rings.takeRedraw());
    return drawn;
  }

  at(point: Vector3): Piece[] {
    return [...this.pieces.values()].filter(({ level, corner }) => {
      const size = CHUNK * 2 ** level;
      return point.toArray().every((c, i) => c >= corner.toArray()[i] && c < corner.toArray()[i] + size);
    });
  }
}

const formula = new Formula(1, 4400);
const ground = formula.start.clone().multiplyScalar(formula.topAt(formula.start));

function setUp(): { planet: Planet; rings: Rings; picture: Picture } {
  const planet = new Planet(formula);
  const rings = new Rings(planet, formula);
  const picture = new Picture();
  return { planet, rings, picture };
}

describe('rings of detail', () => {
  const { planet, rings, picture } = setUp();
  picture.settle(rings, ground);

  test('every place is drawn once, near ones in full detail', () => {
    for (let i = 0; i < 300; i++) {
      const away = 3 ** (i % 8);
      const point = ground.clone().add(new Vector3(Math.sin(i * 1.1), Math.sin(i * 2.7), Math.sin(i * 3.9)).normalize().multiplyScalar(away));
      const found = picture.at(point);
      expect(found).toHaveLength(1);
      if (away < CHUNK * 3) expect(found[0].level).toBe(0);
      // High above the mountains there is nothing to cut.
      if (point.length() > formula.high) continue;
      expect(found[0].level).toBeLessThanOrEqual(Math.max(0, Math.ceil(Math.log2(away / CHUNK / 1.5))));
    }
  });

  test('the whole planet takes a bounded number of triangles', () => {
    const drawn = [...picture.pieces.values()].filter(({ surface }) => surface);
    const triangles = drawn.reduce((sum, { surface }) => sum + surface!.indices.length / 3, 0);
    expect(drawn.length).toBeLessThan(1600);
    expect(triangles).toBeGreaterThan(100_000);
    expect(triangles).toBeLessThan(1_300_000);
  });

  test('walking on changes only a few pieces, standing still none', () => {
    expect(picture.settle(rings, ground)).toBe(0);
    const aside = new Vector3(1, 2, 3).cross(ground).normalize();
    expect(picture.settle(rings, ground.clone().addScaledVector(aside, 10))).toBeLessThan(700);
    expect(picture.settle(rings, ground)).toBeLessThan(700);
  });

  test('neighbours of the same size share their border, the skirts hang below the ground', () => {
    const key = keyAt(...(ground.clone().floor().toArray()));
    const [here, next] = [key, key + 1].map((k) => picture.pieces.get(k)!);
    const border = here.corner.x + CHUNK;
    const line = ({ corner, surface }: Piece): string[] => {
      const { positions } = surface!;
      const places: string[] = [];
      for (let i = 0; i < positions.length; i += 3) {
        const [x, y, z] = [0, 1, 2].map((c) => corner.toArray()[c] + positions[i + c]);
        // Vertices of the last layer of cells, without those that neighbours in other directions own.
        if (x >= border - 0.5 && x < border + 0.5 && y > corner.y + 1 && y < corner.y + 15 && z > corner.z + 1 && z < corner.z + 15) places.push([x, y, z].map((v) => v.toFixed(3)).join());
      }
      return places;
    };
    const shared = new Set(line(next));
    const common = line(here).filter((place) => shared.has(place));
    expect(common.length).toBeGreaterThan(8);
    expect(planet.touched.size).toBe(0);
  });
});

test('a pit is still there when it is seen from afar', () => {
  const { planet, rings, picture } = setUp();
  picture.settle(rings, ground);
  const deep = ground.clone().multiplyScalar(1 - 10 / ground.length());
  eachCell(ground, 14, (x, y, z) => planet.set(x, y, z, 0, 0, 0));
  const lowest = (): number => {
    const [piece] = picture.at(deep);
    if (!piece.surface) return Infinity;
    const { positions } = piece.surface;
    let low = Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      const point = new Vector3(positions[i], positions[i + 1], positions[i + 2]).add(piece.corner);
      if (point.distanceTo(ground) < 18) low = Math.min(low, point.length());
    }
    return low;
  };
  const eyes = [150, 400].map((away) => ground.clone().addScaledVector(new Vector3(1, 2, 3).cross(ground).normalize(), away));
  for (const eye of eyes) {
    picture.settle(rings, eye);
    expect(picture.at(deep)[0].level).toBeGreaterThan(0);
    expect(ground.length() - lowest()).toBeGreaterThan(6);
  }
  expect(planet.rockAt(deep)).not.toBe(Rock.Core);
});
