import { Vector3 } from 'three';
import { tuning } from '@/config/tuning';
import type { Pose } from '@/robot/robot';
import type { News, Orders } from '@/world/world';
import type { FromWorld, ToWorld } from './protocol';

export interface Listener {
  onOpened: (pose: Pose | null) => void;
  onNews: (news: News) => void;
  onUnsaved: (reason: string) => void;
  /** The world broke and answers no more. */
  onStopped: (reason: string) => void;
}

/** The page's end of the line to the world. */
export class Link {
  private readonly worker = new Worker(new URL('./world-worker.ts', import.meta.url), { type: 'module' });
  /** The world takes no orders until it is open. */
  private isBusy = true;
  private onSaved: (() => void)[] = [];

  constructor(seed: number, radius: number, listener: Listener) {
    this.worker.onmessage = ({ data }: MessageEvent<FromWorld>) => {
      if (data.kind === 'opened') {
        this.isBusy = false;
        listener.onOpened(data.pose);
      }
      if (data.kind === 'unsaved') listener.onUnsaved(data.reason);
      if (data.kind === 'news') {
        this.isBusy = false;
        listener.onNews(revive(data.news));
      }
      if (data.kind === 'saved') this.onSaved.splice(0).forEach((resolve) => resolve());
    };
    this.worker.onerror = ({ message }) => listener.onStopped(message);
    this.tell({ kind: 'open', seed, radius });
  }

  /** The world still works on the last orders: on a slow computer rock falls slower instead of piling up work. */
  get busy(): boolean {
    return this.isBusy;
  }

  send(orders: Orders, pose: Pose): void {
    this.isBusy = true;
    this.tell({ kind: 'orders', orders, pose, tuning });
  }

  save(): Promise<void> {
    return this.ask({ kind: 'save' });
  }

  /** Throws away the saved planet. The world does not answer orders after this. */
  erase(): Promise<void> {
    return this.ask({ kind: 'erase' });
  }

  private ask(message: ToWorld): Promise<void> {
    return new Promise((resolve) => {
      this.onSaved.push(resolve);
      this.tell(message);
    });
  }

  private tell(message: ToWorld): void {
    this.worker.postMessage(message);
  }
}

/** Vectors lose their methods on the way between threads. */
function revive(news: News): News {
  const vector = (v: Vector3): Vector3 => new Vector3().copy(v);
  for (const piece of news.shown) {
    piece.corner = vector(piece.corner);
    for (const growth of piece.growths) [growth.at, growth.normal] = [vector(growth.at), vector(growth.normal)];
  }
  if (news.light) news.light.corner = vector(news.light.corner);
  return news;
}
