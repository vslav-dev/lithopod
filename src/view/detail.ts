import { Data3DTexture, DataUtils, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGFormat } from 'three';
import { LIGHT_SIZE } from '@/world/daylight';
import { seeded } from '@/world/random';

const SIDE = 64;

/**
 * Seamless 3D noise: a broad pattern in red, a fine one in green. Ground has no texture coordinates, only places.
 * Bytes would be too coarse: relief is made from differences between neighbouring values.
 */
export function detailTexture(): Data3DTexture {
  const data = new Uint16Array(SIDE ** 3 * 2);
  for (const [channel, periods] of [[4, 8, 16], [16, 32]].entries()) {
    const sum = new Float32Array(SIDE ** 3);
    periods.forEach((period, octave) => addNoise(sum, period, 0.55 ** octave, seeded(channel * 10 + octave)));
    const top = periods.reduce((total, _, octave) => total + 0.55 ** octave, 0);
    for (let i = 0; i < sum.length; i++) data[i * 2 + channel] = DataUtils.toHalfFloat(sum[i] / top);
  }
  const texture = new Data3DTexture(data, SIDE, SIDE, SIDE);
  texture.format = RGFormat;
  texture.type = HalfFloatType;
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function addNoise(sum: Float32Array, period: number, weight: number, random: () => number): void {
  const knots = Float32Array.from({ length: period ** 3 }, random);
  const knot = (x: number, y: number, z: number): number => knots[(x % period) + period * ((y % period) + period * (z % period))];
  const smooth = (t: number): number => t * t * (3 - 2 * t);
  const scale = period / SIDE;
  for (let z = 0, i = 0; z < SIDE; z++) {
    const k = Math.floor(z * scale);
    const w = smooth(z * scale - k);
    for (let y = 0; y < SIDE; y++) {
      const j = Math.floor(y * scale);
      const v = smooth(y * scale - j);
      for (let x = 0; x < SIDE; x++, i++) {
        const h = Math.floor(x * scale);
        const u = smooth(x * scale - h);
        const row = (jj: number, kk: number): number => knot(h, jj, kk) * (1 - u) + knot(h + 1, jj, kk) * u;
        const plane = (kk: number): number => row(j, kk) * (1 - v) + row(j + 1, kk) * v;
        sum[i] += weight * (plane(k) * (1 - w) + plane(k + 1) * w);
      }
    }
  }
}

/** The daylight grid as a texture: sky in red, crystal glow in green. */
export function daylightTexture(data: Uint8Array): Data3DTexture {
  const texture = new Data3DTexture(data, LIGHT_SIZE, LIGHT_SIZE, LIGHT_SIZE);
  texture.format = RGFormat;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

