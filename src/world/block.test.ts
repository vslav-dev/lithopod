import { Vector3 } from 'three';
import { expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
import { Block, pack, uniform, unpack } from './block';
import { Formula } from './formula';
import { CELLS, chunkPlace, FULL } from './grid';
import { Ground, TICK } from './ground';
import { Planet } from './planet';
import { seeded } from './random';

const LAYERS = ['solid', 'loose', 'rock', 'grain', 'fill', 'kind'] as const;

function expectSame(block: Block, plain: Block, awake: number[] = []): number {
  const bytes = pack(block, plain, awake);
  const back = unpack(bytes, plain);
  for (const layer of LAYERS) expect(back.block[layer]).toEqual(block[layer]);
  expect(back.awake).toEqual(awake);
  return bytes.length;
}

test('nothing changed takes no space', () => {
  const plain = uniform(Rock.Stone);
  expect(expectSame(plain.copy(), plain)).toBe(2);
});

test('a chunk that was dug out completely takes a few bytes', () => {
  expect(expectSame(new Block(CELLS), uniform(Rock.Stone))).toBeLessThan(40);
});

test('any mix of solid and loose rock comes back to the last cell', () => {
  const random = seeded(5);
  const plain = new Block(CELLS);
  for (let i = 0; i < CELLS; i++) {
    const solid = random() < 0.7 ? Math.floor(random() * (FULL + 1)) : 0;
    plain.put(i, solid, random() < 0.5 ? Rock.Stone : Rock.Soil, 0, 0);
  }
  // From a cell here and there to runs longer than one chunk is wide.
  for (const share of [0.001, 0.1, 0.5, 0.99, 1]) {
    const block = plain.copy();
    for (let i = 0; i < CELLS; i++) {
      if (random() > share) continue;
      const solid = random() < 0.5 ? 0 : Math.floor(random() * (plain.solid[i] + 1));
      const loose = random() < 0.5 ? 0 : Math.floor(random() * (FULL - solid + 1));
      block.put(i, solid, plain.rock[i], loose, random() < 0.5 ? Rock.Rubble : Rock.Sand);
    }
    expectSame(block, plain, [0, 1, 300, CELLS - 1]);
  }
});

test('a tunnel takes less than 400 bytes a chunk', () => {
  const formula = new Formula(1, 4400);
  const planet = new Planet(formula);
  const ground = new Ground(planet);
  const { start } = formula;
  const side = new Vector3(1, 2, 3).cross(start).normalize();
  // Down from the grass and on into the rock.
  const way = side.addScaledVector(start, -0.5).normalize();
  const at = start.clone().multiplyScalar(formula.topAt(start));
  for (let i = 0; i < 600; i++) {
    ground.drill(at.addScaledVector(way, 0.08), TICK);
    ground.tick(at);
  }
  let bytes = 0;
  for (const key of planet.touched) {
    const { block, plain, awake } = planet.chunk(key);
    expect(plain).toEqual(formula.chunk(...chunkPlace(key)));
    bytes += expectSame(block, plain, awake);
  }
  expect(planet.touched.size).toBeGreaterThan(10);
  expect(bytes / planet.touched.size).toBeLessThan(400);
});
