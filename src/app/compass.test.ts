import { Vector3 } from 'three';
import { expect, test } from 'vitest';
import { Compass } from './compass';

const start = new Vector3(1, 2, 3).normalize();
const north = new Vector3(3, 0, -1).normalize();
const east = north.clone().cross(start);
const compass = new Compass(start, north);

test.each([
  ['the start', start, 0, 0],
  ['the pole', north, 90, null],
  ['a quarter of the way around to the east', east, 0, 90],
  ['the same to the west', east.clone().negate(), 0, -90],
  ['half way to the pole', start.clone().add(north), 45, 0],
  ['south-east', start.clone().add(east).normalize().sub(north), -45, 45],
])('knows the coordinates of %s', (_, direction, latitude, longitude) => {
  const place = compass.at(direction.clone().multiplyScalar(4400));
  expect(place.north).toBeCloseTo(latitude, 6);
  // Longitude means nothing at a pole.
  if (longitude !== null) expect(place.east).toBeCloseTo(longitude, 6);
});
