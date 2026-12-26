import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  type Camera,
  Frustum,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  type Material,
  Matrix4,
  Mesh,
  type Object3D,
  Sphere,
  Vector3,
} from 'three';
import { CHUNK } from '@/world/grid';
import type { Piece } from '@/world/rings';
import { LOOKS, SHAPE, STEPS, type Surface } from '@/world/surface';

/** Vertices in a page: as many as two bytes can name. */
const VERTICES = 2 ** 16;
/** Six indices to a vertex, and some to spare. */
const INDICES = 6.5 * VERTICES;

/** Somebody who draws the ground: where the meshes go, what they are made of and what they cast shadows with. */
export interface Looker {
  readonly group: Object3D;
  readonly material: Material;
  /** Looks through the rock: needs only near pieces and no skirts. Skirts hide gaps in solid ground; in clear ground they would be all one sees. */
  readonly seesThrough: boolean;
  readonly shadow?: { depth: Material; distance: Material };
}

/** One piece of the ground: where it lies in the buffers and in the world. */
interface Place {
  vertices: Range;
  indices: Range;
  /** Indices without the skirt. */
  solid: number;
  box: Box3;
  /** Direction from the planet's centre, and how far around the planet from there the piece can be seen, radians. */
  up: Vector3;
  reach: number;
  isBeyondHorizon: boolean;
}

interface Range {
  from: number;
  count: number;
}

/**
 * The triangles of the ground. Pieces share a few big buffers, and all pieces of a buffer are drawn by one call:
 * a call for every piece would cost more than its triangles. Everybody who draws the ground reads the same buffers.
 */
export class Pages {
  /** Near pieces have pages of their own: shadows, the map and the echo need no others. */
  private readonly near: Page[] = [];
  private readonly far: Page[] = [];
  private readonly pages = new Map<number, Page>();
  /** The corner that places are counted from. */
  private readonly origin = new Vector3();

  /** All ground of the planet ends between the heights `low` and `high`, m from the centre. */
  constructor(
    private readonly planet: { readonly low: number; readonly high: number },
    private readonly lookers: Looker[],
  ) {}

  show({ key, level, corner, surface }: Piece): void {
    this.hide(key);
    if (!surface) return;
    const pages = level === 0 ? this.near : this.far;
    const page = pages.find((one) => one.hasRoom(surface)) ?? this.open(pages);
    const size = CHUNK * 2 ** level;
    // The outer vertices and the skirts reach out of the cube.
    const box = new Box3(corner.clone(), corner.clone().addScalar(size)).expandByScalar((2 * size) / CHUNK);
    const { center, radius } = box.getBoundingSphere(new Sphere());
    const away = center.length();
    const top = Math.min(this.planet.high, away + radius);
    const reach = Math.asin(Math.min(1, radius / away)) + Math.acos(Math.min(1, this.planet.low / top));
    page.write(key, surface, { box, up: center.divideScalar(away), reach, isBeyondHorizon: false });
    this.pages.set(key, page);
  }

  hide(key: number): void {
    this.pages.get(key)?.erase(key);
    this.pages.delete(key);
  }

  /**
   * Counts places from a corner near the eye, where numbers are fine enough, and leaves out what lies behind the horizon:
   * more than half of the planet. Down in the ground there is no horizon.
   */
  follow(eye: Vector3): void {
    const origin = eye.clone().divideScalar(CHUNK).round().multiplyScalar(CHUNK);
    if (!origin.equals(this.origin)) {
      this.origin.copy(origin);
      for (const { group } of this.lookers) group.position.copy(origin);
      for (const page of [...this.near, ...this.far]) page.sort(origin);
    }
    const height = eye.length();
    const horizon = height > this.planet.low ? Math.acos(this.planet.low / height) : Math.PI;
    for (const { places } of this.far) {
      for (const place of places.values()) place.isBeyondHorizon = Math.acos(Math.min(1, place.up.dot(eye) / height)) > horizon + place.reach;
    }
  }

  private open(pages: Page[]): Page {
    const page = new Page();
    pages.push(page);
    const isNear = pages === this.near;
    for (const { group, material, seesThrough, shadow } of this.lookers) {
      if (seesThrough && !isNear) continue;
      const mesh = new PageMesh(page, material, seesThrough);
      mesh.receiveShadow = shadow !== undefined;
      // Together the near pieces cover the area the shadows are drawn for.
      mesh.castShadow = isNear && shadow !== undefined;
      mesh.customDepthMaterial = shadow?.depth;
      mesh.customDistanceMaterial = shadow?.distance;
      // What is near hides what is far, so it goes first.
      mesh.renderOrder = isNear ? 0 : 1;
      group.add(mesh);
    }
    return page;
  }
}

/** Buffers for a few hundred pieces. */
class Page {
  readonly geometry = new BufferGeometry();
  places = new Map<number, Place>();
  private readonly shape = new InterleavedBuffer(new Int16Array(VERTICES * SHAPE), SHAPE);
  private readonly looks = new InterleavedBuffer(new Uint8Array(VERTICES * LOOKS), LOOKS);
  private readonly indices = new BufferAttribute(new Uint16Array(INDICES), 1);
  private readonly freeVertices = new Room(VERTICES);
  private readonly freeIndices = new Room(INDICES);

  constructor() {
    const { geometry, shape, looks } = this;
    geometry.setAttribute('position', new InterleavedBufferAttribute(shape, 3, 0));
    geometry.setAttribute('normal', new InterleavedBufferAttribute(shape, 3, 4, true));
    geometry.setAttribute('corner', new InterleavedBufferAttribute(shape, 4, 8));
    geometry.setAttribute('rocks', new InterleavedBufferAttribute(looks, 4, 0, true));
    geometry.setAttribute('traits', new InterleavedBufferAttribute(looks, 4, 4, true));
    geometry.setIndex(this.indices);
  }

  hasRoom({ looks, indices }: Surface): boolean {
    return this.freeVertices.has(looks.length / LOOKS) && this.freeIndices.has(indices.length);
  }

  write(key: number, { shape, looks, indices, skirt }: Surface, place: Omit<Place, 'vertices' | 'indices' | 'solid'>): void {
    const vertices = this.freeVertices.take(looks.length / LOOKS);
    const range = this.freeIndices.take(indices.length);
    this.shape.set(shape, vertices.from * SHAPE);
    this.looks.set(looks, vertices.from * LOOKS);
    for (let i = 0; i < range.count; i++) this.indices.array[range.from + i] = indices[i] + vertices.from;
    // As a whole: writing into parts of a buffer that is still being drawn takes milliseconds, a whole new one takes none.
    this.shape.needsUpdate = this.looks.needsUpdate = this.indices.needsUpdate = true;
    this.places.set(key, { ...place, vertices, indices: range, solid: skirt });
  }

  /** Nearest first: what is behind them need not be coloured. New pieces wait at the end until the next time. */
  sort(eye: Vector3): void {
    this.places = new Map([...this.places].sort(([, a], [, b]) => a.box.distanceToPoint(eye) - b.box.distanceToPoint(eye)));
  }

  erase(key: number): void {
    const { vertices, indices } = this.places.get(key)!;
    this.freeVertices.give(vertices);
    this.freeIndices.give(indices);
    this.places.delete(key);
  }
}

/** Free parts of a buffer. The first one that is big enough is taken. */
export class Room {
  private readonly holes: Range[];

  constructor(size: number) {
    this.holes = [{ from: 0, count: size }];
  }

  has(count: number): boolean {
    return this.holes.some((hole) => hole.count >= count);
  }

  take(count: number): Range {
    const i = this.holes.findIndex((hole) => hole.count >= count);
    const hole = this.holes[i];
    const taken = { from: hole.from, count };
    hole.from += count;
    hole.count -= count;
    if (hole.count === 0) this.holes.splice(i, 1);
    return taken;
  }

  give({ from, count }: Range): void {
    const { holes } = this;
    const next = holes.findIndex((hole) => hole.from > from);
    const i = next < 0 ? holes.length : next;
    holes.splice(i, 0, { from, count });
    // Holes that touch become one.
    for (const left of [i, i - 1]) {
      if (left < 0 || left + 1 >= holes.length || holes[left].from + holes[left].count !== holes[left + 1].from) continue;
      holes[left].count += holes[left + 1].count;
      holes.splice(left + 1, 1);
    }
  }
}

const frustum = new Frustum();
const view = new Matrix4();

/**
 * All pieces of a page that a camera sees, in one call. Three.js makes such calls for its `BatchedMesh`; here every vertex
 * knows its own piece, so nothing but the lists of ranges is needed from there.
 */
class PageMesh extends Mesh {
  readonly isBatchedMesh = true;
  readonly _colorsTexture = null;
  _multiDrawCount = 0;
  /** In bytes. */
  _multiDrawStarts = new Int32Array(512);
  _multiDrawCounts = new Int32Array(512);

  constructor(
    private readonly page: Page,
    material: Material,
    private readonly seesThrough: boolean,
  ) {
    super(page.geometry, material);
    this.frustumCulled = false;
    this.onBeforeRender = (_renderer, _scene, camera) => this.pick(camera);
    this.onBeforeShadow = (_renderer, _object, _camera, shadowCamera) => this.pick(shadowCamera);
  }

  private pick(camera: Camera): void {
    const { places } = this.page;
    if (places.size > this._multiDrawStarts.length) {
      this._multiDrawStarts = new Int32Array(places.size * 2);
      this._multiDrawCounts = new Int32Array(places.size * 2);
    }
    frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this._multiDrawCount = 0;
    for (const { indices, solid, box, isBeyondHorizon } of places.values()) {
      if (isBeyondHorizon || !frustum.intersectsBox(box)) continue;
      this._multiDrawStarts[this._multiDrawCount] = indices.from * Uint16Array.BYTES_PER_ELEMENT;
      this._multiDrawCounts[this._multiDrawCount++] = this.seesThrough ? solid : indices.count;
    }
  }
}

/** Declares `pieceMatrix`: from the numbers of a vertex to metres from the looker's group. Whole numbers of chunks keep it exact far from the planet's centre. */
export const PIECE_MATRIX = `
  attribute vec4 corner;
  mat4 pieceMatrix() {
    float cell = corner.w / ${STEPS.toFixed(1)};
    vec3 place = corner.xyz * ${CHUNK.toFixed(1)} - modelMatrix[3].xyz;
    return mat4(cell, 0.0, 0.0, 0.0, 0.0, cell, 0.0, 0.0, 0.0, 0.0, cell, 0.0, place, 1.0);
  }`;
