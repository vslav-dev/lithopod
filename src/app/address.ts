import { SIZES } from '@/config/tuning';

/** Which planet to play: `#4400-7` in the address is planet 7 with a radius of 4400 m. */
export interface Place {
  radius: number;
  seed: number;
}

const LAST = 'lithopod.last';
const DEFAULT: Place = { radius: SIZES.at(-1)!.radius, seed: 1 };

/** The planet from the address, or the one played last. */
export function readPlace(): Place {
  const text = location.hash.slice(1) || localStorage.getItem(LAST) || '';
  const [radius, seed] = text.split('-').map(Number);
  const place = radius >= 100 && radius <= 8000 && seed > 0 ? { radius, seed: Math.floor(seed) } : DEFAULT;
  localStorage.setItem(LAST, nameOf(place));
  return place;
}

export function goTo(place: Place): void {
  location.hash = nameOf(place);
  location.reload();
}

const nameOf = ({ radius, seed }: Place): string => `${radius}-${seed}`;
