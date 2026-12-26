import { Group, MeshBasicMaterial, PerspectiveCamera, Vector3, type WebGLRenderer } from 'three';
import { expect, test } from 'vitest';
import type { Piece } from '@/world/rings';
import { LOOKS, SHAPE } from '@/world/surface';
import { type Looker, Pages, Room } from './pages';

test('a buffer gives out free parts and joins them again', () => {
  const room = new Room(100);
  const [a, b, c] = [room.take(40), room.take(30), room.take(30)];
  expect([a.from, b.from, c.from]).toEqual([0, 40, 70]);
  expect(room.has(1)).toBe(false);
  room.give(a);
  room.give(c);
  expect(room.has(41)).toBe(false);
  room.give(b);
  expect(room.has(100)).toBe(true);
  expect(room.take(100)).toEqual({ from: 0, count: 100 });
});

const looker = (seesThrough: boolean): Looker => ({ group: new Group(), material: new MeshBasicMaterial(), seesThrough });

function piece(key: number, level: number, corner: Vector3, vertices = 100): Piece {
  const indices = new Uint16Array(vertices * 6).map((_, i) => i % vertices);
  return { key, level, corner, surface: { shape: new Int16Array(vertices * SHAPE), looks: new Uint8Array(vertices * LOOKS), indices, skirt: vertices * 3 } };
}

/** How many indices each mesh of a looker draws for a camera. */
function drawn({ group }: Looker, camera: PerspectiveCamera): number[] {
  camera.updateMatrixWorld();
  return group.children.map((child) => {
    child.onBeforeRender({} as WebGLRenderer, null!, camera, null!, null!, null!);
    const { _multiDrawCounts: counts, _multiDrawCount: count } = child as unknown as { _multiDrawCounts: Int32Array; _multiDrawCount: number };
    return counts.slice(0, count).reduce((sum, one) => sum + one, 0);
  });
}

test('everybody draws the pieces in front of the camera, only the ground has skirts and far pieces', () => {
  const [ground, map] = [looker(false), looker(true)];
  const pages = new Pages({ low: 400, high: 480 }, [ground, map]);
  const eye = new Vector3(0, 450, 0);
  const camera = new PerspectiveCamera(60, 1, 0.1, 5000);
  camera.position.copy(eye);
  camera.lookAt(0, 450, -100);
  pages.show(piece(1, 0, new Vector3(-8, 440, -40)));
  pages.show(piece(2, 0, new Vector3(-8, 440, 40)));
  pages.show(piece(3, 1, new Vector3(-16, 430, -120)));
  // On the other side of the planet, straight ahead but behind the horizon.
  pages.show(piece(4, 1, new Vector3(0, -450, -300)));
  pages.follow(eye);
  expect(drawn(ground, camera)).toEqual([600, 600]);
  expect(drawn(map, camera)).toEqual([300]);
  pages.hide(1);
  expect(drawn(ground, camera)).toEqual([0, 600]);
});

test('pieces that come and go do not take ever more buffers', () => {
  const ground = looker(false);
  const pages = new Pages({ low: 400, high: 480 }, [ground]);
  for (let i = 0; i < 3000; i++) pages.show(piece(i % 40, 0, new Vector3(0, 440, 0), 200 + ((i * 37) % 1400)));
  expect(ground.group.children.length).toBeLessThanOrEqual(2);
});
