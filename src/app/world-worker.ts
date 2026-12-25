// The world lives in its own thread: a heavy moment there never holds up a frame.

import { Vector3 } from 'three';
import { tuning } from '@/config/tuning';
import { FORMULA } from '@/world/formula';
import { type News, type Orders, World } from '@/world/world';
import type { FromWorld, ToWorld } from './protocol';
import { type Pose, Storage } from './storage';

/** The world adds detail in portions of this length, so that orders never wait long, ms. */
const PORTION = 6;
/** Ticks between two saves. */
const SAVE_EVERY = 60;

let world: World | null = null;
let storage: Storage | null = null;
let pose: Pose | null = null;
let ticks = 0;
let isImproving = false;
let saving = Promise.resolve();
const robot = new Vector3();

const tell = (message: FromWorld, transfer: Transferable[] = []): void => self.postMessage(message, { transfer });
const complain = (error: unknown): void => tell({ kind: 'unsaved', reason: String(error) });

// A message to itself lets orders in between two portions.
const { port1, port2 } = new MessageChannel();
port1.onmessage = () => {
  isImproving = world?.improve(robot, PORTION) ?? false;
  if (isImproving) port2.postMessage(null);
};

self.onmessage = ({ data }: MessageEvent<ToWorld>) => {
  if (data.kind === 'open') open(data.seed, data.radius).catch(reportError);
  if (data.kind === 'orders') work(data.orders, data.pose, data.tuning);
  if (data.kind === 'save') void save().then(() => tell({ kind: 'saved' }));
  if (data.kind === 'erase') void erase().then(() => tell({ kind: 'saved' }));
};

async function open(seed: number, radius: number): Promise<void> {
  storage = await Storage.open(`${FORMULA}/${radius}/${seed}`).catch((error: unknown) => (complain(error), null));
  const saved = (await storage?.read().catch((error: unknown) => (complain(error), null))) ?? null;
  world = new World(seed, radius, saved?.chunks, new Map(saved?.hopper));
  tell({ kind: 'opened', pose: saved?.pose ?? null });
}

function work(orders: Orders, at: Pose, knobs: typeof tuning): void {
  if (!world) return;
  Object.assign(tuning, knobs);
  pose = at;
  robot.copy(orders.robot);
  // Vectors lose their methods on the way between threads.
  const vector = (v: Vector3 | null): Vector3 | null => v && new Vector3().copy(v);
  const news = world.tick({ robot, drill: vector(orders.drill), pour: vector(orders.pour) });
  tell({ kind: 'news', news }, buffers(news));
  if (++ticks % SAVE_EVERY === 0) void save();
  if (!isImproving) port2.postMessage(null);
}

/** Big arrays change hands instead of being copied. */
function buffers({ shown, light }: News): Transferable[] {
  const arrays: ArrayBufferView[] = light ? [light.data] : [];
  for (const { surface, cells } of shown) {
    if (surface) arrays.push(surface.positions, surface.normals, surface.rocks, surface.traits, surface.indices);
    if (cells) arrays.push(cells.fill, cells.kind);
  }
  return arrays.map(({ buffer }) => buffer as ArrayBuffer);
}

function save(): Promise<void> {
  saving = saving.then(async () => {
    if (!world || !storage || !pose) return;
    const chunks = world.planet.takeUnsaved();
    try {
      await storage.write({ pose, hopper: [...world.hopper], chunks });
    } catch (error) {
      for (const key of chunks.keys()) world.planet.unsaved.add(key);
      complain(error);
    }
  });
  return saving;
}

async function erase(): Promise<void> {
  await saving;
  // Nothing may write to the storage after this.
  world = null;
  await storage?.erase().catch(complain);
}
