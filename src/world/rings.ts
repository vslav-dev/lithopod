import { Vector3 } from 'three';
import { type Block, eachChange } from './block';
import type { Cells } from './field';
import type { Formula } from './formula';
import { CHUNK, chunkKey, chunkPlace } from './grid';
import type { Planet } from './planet';
import { buildSurface, MARGIN, SIDE, type Surface } from './surface';

/** A piece is cut into eight smaller ones when the robot comes closer than this many of its sides. */
const NEAR = 2.5;
/** It is put together again a bit farther away, so walking to and fro does not redraw it all the time. */
const FAR = 2.9;
/** Changes farther away than chunks of this level are not drawn: their cells are bigger than a chunk. */
const COARSEST = 4;

/** A cube of the planet that is drawn as one mesh. Level 0 is a chunk, every next level is twice as big. */
export interface Piece {
  key: number;
  level: number;
  corner: Vector3;
  surface: Surface | null;
}

interface Node {
  level: number;
  x: number;
  y: number;
  z: number;
  key: number;
  kids: Node[] | null;
  /** Nothing to see in here at any level. */
  isEmpty: boolean;
}

/** What the view has to change. It applies all of it at once, so there are neither holes nor doubles. */
export interface Redraw {
  /** Pieces that are new or look different. */
  shown: Map<number, Piece>;
  /** Keys of the pieces to take away. */
  hidden: Set<number>;
}

/** A cut or a join that is being drawn, piece by piece. */
interface Change {
  node: Node;
  kids: Node[] | null;
  drawn: Piece[];
}

const keyOf = (level: number, x: number, y: number, z: number): number => chunkKey(x, y, z) + level * 2 ** 30;

/** The planet in rings of detail: full near the robot, twice as coarse in every next ring. */
export class Rings {
  private readonly roots: Node[] = [];
  /** Chunks that are drawn in full detail now or are about to be. */
  private readonly detailed = new Set<number>();
  private change: Change | null = null;
  private redraw: Redraw = { shown: new Map(), hidden: new Set() };

  constructor(
    private readonly planet: Planet,
    private readonly formula: Formula,
  ) {
    const level = Math.max(1, Math.ceil(Math.log2(formula.high / CHUNK)));
    for (let i = 0; i < 8; i++) this.roots.push(this.node(level, (i & 1) - 1, ((i >> 1) & 1) - 1, (i >> 2) - 1));
    // The first picture is the whole planet in the coarsest pieces.
    for (const node of this.roots) this.show(this.draw(node));
  }

  /** Everything that changed since the last call. */
  takeRedraw(): Redraw {
    const { redraw } = this;
    this.redraw = { shown: new Map(), hidden: new Set() };
    return redraw;
  }

  isDetailed(key: number): boolean {
    return this.detailed.has(key);
  }

  /** Draws one piece where the detail is wrong. Returns false when the whole picture is right. */
  improve(eye: Vector3): boolean {
    this.change ??= this.findWrong(eye);
    if (!this.change) return false;
    const { node, kids, drawn } = this.change;
    const parts = kids ?? [node];
    const next = parts[drawn.length];
    if (kids && next.level === 0) this.detailed.add(chunkKey(next.x, next.y, next.z));
    drawn.push(this.draw(next));
    if (drawn.length < parts.length) return true;
    for (const { level, x, y, z, key } of node.kids ?? [node]) {
      this.hide(key);
      if (level === 0) this.detailed.delete(chunkKey(x, y, z));
    }
    for (const piece of drawn) this.show(piece);
    node.kids = kids;
    this.change = null;
    return true;
  }

  private findWrong(eye: Vector3): Change | null {
    let best: Node | null = null;
    // Nearest first: the ground under the robot is ready long before the horizon.
    let nearest = Infinity;
    const visit = (node: Node): void => {
      if (node.isEmpty) return;
      const size = CHUNK * 2 ** node.level;
      const away = distance(node, size, eye);
      const isWrong = node.kids ? away > FAR * size && node.kids.every(({ kids }) => !kids) : node.level > 0 && away < NEAR * size;
      if (isWrong && away < nearest) [best, nearest] = [node, away];
      node.kids?.forEach(visit);
    };
    this.roots.forEach(visit);
    if (!best) return null;
    const node: Node = best;
    return { node, kids: node.kids ? null : this.cut(node), drawn: [] };
  }

  /** Draws a chunk again after its rock changed, if it is drawn in full detail at all. */
  refresh(key: number): void {
    if (!this.detailed.has(key)) return;
    const [x, y, z] = chunkPlace(key);
    const piece = this.draw({ level: 0, x, y, z, key: keyOf(0, x, y, z), kids: null, isEmpty: false });
    const waiting = this.change?.drawn.findIndex((other) => other.key === piece.key) ?? -1;
    if (waiting >= 0) this.change!.drawn[waiting] = piece;
    else this.show(piece);
  }

  private show(piece: Piece): void {
    this.redraw.hidden.delete(piece.key);
    this.redraw.shown.set(piece.key, piece);
  }

  private hide(key: number): void {
    this.redraw.shown.delete(key);
    this.redraw.hidden.add(key);
  }

  private cut({ level, x, y, z }: Node): Node[] {
    return Array.from({ length: 8 }, (_, i) => this.node(level - 1, x * 2 + (i & 1), y * 2 + ((i >> 1) & 1), z * 2 + (i >> 2)));
  }

  private node(level: number, x: number, y: number, z: number): Node {
    const size = CHUNK * 2 ** level;
    // The corner nearest to the planet's centre decides whether there is only sky in the cube.
    const nearest = [x, y, z].map((c) => (c >= 0 ? c : -c - 1) * size);
    return { level, x, y, z, key: keyOf(level, x, y, z), kids: null, isEmpty: level > 0 && Math.hypot(...nearest) > this.formula.high };
  }

  private draw({ level, x, y, z, key, isEmpty }: Node): Piece {
    const size = 2 ** level;
    const corner = new Vector3(x, y, z).multiplyScalar(CHUNK * size);
    if (isEmpty) return { key, level, corner, surface: null };
    if (level === 0) return { key, level, corner, surface: this.chunkSurface(x, y, z) };
    const cells = this.formula.block(corner.x - MARGIN * size, corner.y - MARGIN * size, corner.z - MARGIN * size, SIDE, size);
    const shown = level <= COARSEST ? this.overlay(cells, level, corner) : cells;
    return { key, level, corner, surface: this.surface(shown, size, corner) };
  }

  /**
   * Mixes what the player changed into the big cells of the formula. A cell that is changed only in part keeps the
   * formula's average for the rest: from afar the difference cannot be seen, and nobody has to compute the fine ground.
   */
  private overlay(plain: Block, level: number, corner: Vector3): Cells {
    const size = 2 ** level;
    const low = corner.toArray().map((c) => c - MARGIN * size);
    const keys = this.planet.changedIn(low, SIDE * size);
    if (keys.length === 0) return plain;
    const [changed, volume, loosened] = Array.from({ length: 3 }, () => new Uint32Array(SIDE ** 3));
    const grains = new Uint8Array(SIDE ** 3);
    for (const key of keys) {
      const [x0, y0, z0] = chunkPlace(key).map((c, axis) => c * CHUNK - low[axis]);
      eachChange(this.planet.changes(key), (i, solid, loose, grain) => {
        const [x, y, z] = [(x0 + (i & 15)) >> level, (y0 + ((i >> 4) & 15)) >> level, (z0 + (i >> 8)) >> level];
        if (x < 0 || y < 0 || z < 0 || x >= SIDE || y >= SIDE || z >= SIDE) return;
        const to = x + SIDE * (y + SIDE * z);
        changed[to]++;
        volume[to] += solid + loose;
        loosened[to] += loose;
        if (loose > 0) grains[to] = grain;
      });
    }
    const cells = { fill: plain.fill.slice(), kind: plain.kind.slice() };
    const whole = size ** 3;
    for (let i = 0; i < SIDE ** 3; i++) {
      if (changed[i] === 0) continue;
      const total = volume[i] + (whole - changed[i]) * plain.fill[i];
      cells.fill[i] = Math.round(total / whole);
      if (loosened[i] * 2 > total) cells.kind[i] = grains[i];
    }
    return cells;
  }

  private chunkSurface(cx: number, cy: number, cz: number): Surface | null {
    const corner = new Vector3(cx, cy, cz).multiplyScalar(CHUNK);
    const blocks: Cells[] = [];
    for (let k = -1; k <= 1; k++) {
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) blocks.push(this.planet.chunk(chunkKey(cx + i, cy + j, cz + k)).block);
    }
    // Deep rock and high sky: one shared block all around.
    if (blocks.every((block) => block === blocks[0])) return null;
    const cells = { fill: new Uint8Array(SIDE ** 3), kind: new Uint8Array(SIDE ** 3) };
    let to = 0;
    for (let z = -MARGIN; z < SIDE - MARGIN; z++) {
      for (let y = -MARGIN; y < SIDE - MARGIN; y++) {
        const row = 3 * ((y >> 4) + 1) + 9 * ((z >> 4) + 1);
        const from = ((y & 15) << 4) | ((z & 15) << 8);
        // Every row runs through three chunks.
        for (const [block, first, count] of [[blocks[row], CHUNK - MARGIN, MARGIN], [blocks[row + 1], 0, CHUNK], [blocks[row + 2], 0, SIDE - MARGIN - CHUNK]] as const) {
          for (let i = from + first; i < from + first + count; i++, to++) {
            cells.fill[to] = block.fill[i];
            cells.kind[to] = block.kind[i];
          }
        }
      }
    }
    return this.surface(cells, 1, corner);
  }

  private surface(cells: Cells, size: number, corner: Vector3): Surface | null {
    if (isPlain(cells)) return null;
    // The outer vertices lie up to a cell outside.
    const [x, y, z] = corner.toArray().map((c) => c - size);
    return buildSurface(cells, size, corner, this.formula.heights(x, y, z, CHUNK + 2, size));
  }
}

const isPlain = ({ fill }: Cells): boolean => fill.every((value) => value === fill[0]);

/** Distance from a point to a cube, 0 inside. */
function distance({ x, y, z }: Node, size: number, eye: Vector3): number {
  const out = (c: number, at: number): number => Math.max(0, c * size - at, at - (c + 1) * size);
  return Math.hypot(out(x, eye.x), out(y, eye.y), out(z, eye.z));
}
