import { Color, type Vector3 } from 'three';
import { Rock, ROCKS } from '@/config/rocks';

/** Colours of crystal. The first is met most often, the others rule their own parts of the planet. */
const COLORS = [ROCKS[Rock.Crystal].color, 0x9a6bff, 0xffa53a].map((color) => new Color(color));
/** How the colour changes along three directions, 1/m: neighbouring halls mostly share it. */
const WAVES = [[0.019, 0.007, 0.011], [-0.008, 0.021, 0.005], [0.006, -0.01, 0.018]];
/** Where one colour turns into the next: quickly, the mixes are dull. */
const [FROM, TO] = [0.29, 0.34];

/** The colour of crystal in a place. The shaders count the same with `crystalTint`. */
export function crystalColor({ x, y, z }: Vector3): Color {
  const tone = WAVES.reduce((sum, [a, b, c]) => sum + Math.sin(a * x + b * y + c * z), 0) / WAVES.length;
  const share = Math.max(0, Math.min(1, (Math.abs(tone) - FROM) / (TO - FROM)));
  return COLORS[0].clone().lerp(COLORS[tone > 0 ? 1 : 2], share);
}

const vector = (numbers: number[]): string => `vec3(${numbers.map((c) => c.toFixed(4)).join(', ')})`;

export const CRYSTAL_TINT = `
  vec3 crystalTint(vec3 at) {
    float tone = (${WAVES.map((wave) => `sin(dot(at, ${vector(wave)}))`).join(' + ')}) / ${WAVES.length.toFixed(1)};
    float share = clamp((abs(tone) - ${FROM.toFixed(2)}) / ${(TO - FROM).toFixed(2)}, 0.0, 1.0);
    return mix(${vector(COLORS[0].toArray())}, tone > 0.0 ? ${vector(COLORS[1].toArray())} : ${vector(COLORS[2].toArray())}, share);
  }`;
