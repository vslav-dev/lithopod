import type { Rock } from '@/config/rocks';
import type { Pose } from '@/robot/robot';

export interface Saved {
  pose: Pose;
  hopper: [rock: Rock, volume: number][];
  /** What was changed in every changed chunk, packed. */
  chunks: Map<number, Uint8Array>;
}

/** Older saves know neither the feet nor the lean of the robot. */
type Kept = Pick<Saved, 'hopper'> & { pose: Pick<Pose, 'position' | 'forward'> & Partial<Pose> };

/** Grows by one when the packed form changes: the new code cannot read older saves, so they are thrown away. */
const VERSION = 2;
const PLANETS = 'planets';
const CHUNKS = 'chunks';

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Storage request failed'));
  });

const finished = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error('Storage transaction failed'));
  });

/** The saved game of one planet in the browser: what the player changed, nothing else. */
export class Storage {
  private constructor(
    private readonly database: IDBDatabase,
    private readonly planet: string,
  ) {}

  static async open(planet: string): Promise<Storage> {
    const request = indexedDB.open('lithopod', VERSION);
    request.onupgradeneeded = () => {
      const { result: database } = request;
      for (const store of [...database.objectStoreNames]) database.deleteObjectStore(store);
      database.createObjectStore(PLANETS);
      database.createObjectStore(CHUNKS);
    };
    const database = await done(request);
    // A newer game in another tab must not wait for this one.
    database.onversionchange = () => database.close();
    return new Storage(database, planet);
  }

  /** All chunks of this planet: their keys are pairs of its name and a number. */
  private get range(): IDBKeyRange {
    return IDBKeyRange.bound([this.planet, -Infinity], [this.planet, Infinity]);
  }

  async read(): Promise<Saved | null> {
    const transaction = this.database.transaction([PLANETS, CHUNKS]);
    const chunks = transaction.objectStore(CHUNKS);
    const [planet, keys, values] = await Promise.all([
      done(transaction.objectStore(PLANETS).get(this.planet) as IDBRequest<Kept | undefined>),
      done(chunks.getAllKeys(this.range)),
      done(chunks.getAll(this.range) as IDBRequest<Uint8Array[]>),
    ]);
    if (!planet) return null;
    // Without them the robot stands upright and finds its feet anew.
    const pose: Pose = { up: planet.pose.position, feet: [], ...planet.pose };
    return { ...planet, pose, chunks: new Map(keys.map((key, i) => [(key as [string, number])[1], values[i]])) };
  }

  /** Writes everything or nothing. Chunks that are not named stay as they are. */
  async write({ pose, hopper, chunks }: Saved): Promise<void> {
    const transaction = this.database.transaction([PLANETS, CHUNKS], 'readwrite');
    transaction.objectStore(PLANETS).put({ pose, hopper }, this.planet);
    for (const [key, bytes] of chunks) transaction.objectStore(CHUNKS).put(bytes, [this.planet, key]);
    await finished(transaction);
  }

  async erase(): Promise<void> {
    const transaction = this.database.transaction([PLANETS, CHUNKS], 'readwrite');
    transaction.objectStore(PLANETS).delete(this.planet);
    transaction.objectStore(CHUNKS).delete(this.range);
    await finished(transaction);
  }
}
