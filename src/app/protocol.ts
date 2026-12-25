import type { tuning } from '@/config/tuning';
import type { News, Orders } from '@/world/world';
import type { Pose } from './storage';

/** What the page tells the world. Every `orders` is answered with `news`, `save` and `erase` with `saved`. */
export type ToWorld =
  | { kind: 'open'; seed: number; radius: number }
  | { kind: 'orders'; orders: Orders; pose: Pose; tuning: typeof tuning }
  | { kind: 'save' }
  | { kind: 'erase' };

/** What the world tells the page. */
export type FromWorld =
  | { kind: 'opened'; pose: Pose | null }
  | { kind: 'news'; news: News }
  | { kind: 'saved' }
  /** The game goes on, but nothing is kept. */
  | { kind: 'unsaved'; reason: string };
