/**
 * Lines at equal heights, the same on the map and in the echo: they show the shape of a wall. `level` is the height counted
 * in layers, `width` is how much of it one pixel covers. Lines closer than a few pixels melt away.
 */
export const LAYER_LINE = `
  float layerLine(float level, float width, float thick) {
    float line = 1.0 - smoothstep(0.6 * thick, 1.6 * thick, abs(fract(level - 0.5) - 0.5) / width);
    return line * (1.0 - smoothstep(0.15, 0.5, width));
  }`;
