import { type Random, seeded } from './random';

export type Noise = (x: number, y: number, z: number) => number;

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Value noise, −1…1. */
function valueNoise(random: Random): Noise {
  const salt = Math.floor(random() * 4294967296) | 0;
  const lattice = (x: number, y: number, z: number): number => {
    let h = salt ^ Math.imul(x, 0x27d4eb2d);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul(y, 0x165667b1);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39) ^ Math.imul(z, 0x61c88647);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    return ((h ^ (h >>> 13)) >>> 0) / 2147483648 - 1;
  };
  return (x, y, z) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const u = fade(x - ix);
    const v = fade(y - iy);
    const w = fade(z - iz);
    const plane = (k: number): number =>
      lerp(
        lerp(lattice(ix, iy, k), lattice(ix + 1, iy, k), u),
        lerp(lattice(ix, iy + 1, k), lattice(ix + 1, iy + 1, k), u),
        v,
      );
    return lerp(plane(iz), plane(iz + 1), w);
  };
}

/** Several octaves of value noise, roughly −1…1. */
export function fractal(seed: number, octaves: number): Noise {
  const random = seeded(seed);
  const layers = Array.from({ length: octaves }, (_, i) => ({
    noise: valueNoise(random),
    scale: 2.03 ** i,
    weight: 0.5 ** i,
    shift: random() * 256,
  }));
  const total = layers.reduce((sum, { weight }) => sum + weight, 0);
  return (x, y, z) => {
    let sum = 0;
    for (const { noise, scale, weight, shift } of layers) sum += weight * noise(x * scale + shift, y * scale + shift, z * scale + shift);
    return (sum / total) * 1.6;
  };
}
