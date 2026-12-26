import { Rock } from '@/config/rocks';

type Shade = 'light' | 'plain' | 'dark';

/** Every load as a few flat faces in a field of 64 × 72, the way light from the upper left would show them. */
const FACES: Partial<Record<Rock, [shade: Shade, corners: string][]>> = {
  [Rock.Sand]: [
    ['light', '8,54 32,28 29,43 36,54'],
    ['dark', '32,28 56,54 36,54 29,43'],
    ['light', '32,14 35,17 32,20 29,17'],
    ['plain', '39,21 41,23 39,25 37,23'],
    ['plain', '26,21 28,23 26,25 24,23'],
  ],
  [Rock.Dirt]: [
    ['light', '19,35 31,29 30,41'],
    ['plain', '13,47 19,35 30,41 26,55 20,55'],
    ['plain', '31,29 44,33 41,43 30,41'],
    ['dark', '44,33 51,45 45,55 41,43'],
    ['dark', '30,41 41,43 45,55 26,55'],
    ['light', '35,18 43,16 47,23 39,26'],
    ['plain', '20,22 26,20 28,26 22,28'],
  ],
  [Rock.Rubble]: [
    ['light', '24,25 36,18 33,29'],
    ['dark', '36,18 45,28 40,39 33,29'],
    ['plain', '24,25 33,29 40,39 27,39'],
    ['light', '11,43 22,38 21,47'],
    ['dark', '22,38 31,46 27,56 21,47'],
    ['plain', '11,43 21,47 27,56 13,55'],
    ['light', '34,44 45,39 43,48'],
    ['dark', '45,39 54,47 49,56 43,48'],
    ['plain', '34,44 43,48 49,56 36,56'],
  ],
  [Rock.Crystal]: [
    ['light', '17,29 12,38 19,55 23,55'],
    ['plain', '17,29 23,39 27,55 23,55'],
    ['light', '46,32 40,40 38,55 43,55'],
    ['dark', '46,32 51,40 47,55 43,55'],
    ['light', '32,13 24,26 26,57 32,57'],
    ['dark', '32,13 40,26 38,57 32,57'],
  ],
};

/** A picture in the frame that all cells share. */
const cell = (picture: string): string =>
  `<svg viewBox="0 0 64 72">${picture}<polygon class="frame" points="32,1 63,18.5 63,53.5 32,71 1,53.5 1,18.5"/></svg>`;

export const rockIcon = (rock: Rock): string =>
  cell((FACES[rock] ?? []).map(([shade, corners]) => `<polygon class="${shade}" points="${corners}"/>`).join(''));

/** A bit with two turns of its thread. */
export const DRILL_ICON = cell('<path d="M20 20h24L32 57ZM23 30l17 4M27 41l9 3"/>');

/** Grains falling onto a heap. */
export const POUR_ICON = cell('<circle cx="32" cy="15" r="3"/><circle cx="26" cy="24" r="3"/><circle cx="37" cy="27" r="3"/><path d="M12 54l20-18 20 18Z"/>');

/** Waves that run up from a dot. */
export const ECHO_ICON = cell('<circle cx="32" cy="50" r="3.5"/><path d="M24 42a11 11 0 0 1 16 0M18 35a20 20 0 0 1 28 0M12 28a29 29 0 0 1 40 0"/>');
