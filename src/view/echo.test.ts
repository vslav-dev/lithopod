import { Vector3 } from 'three';
import { expect, test } from 'vitest';
import { CHARGE, Echo } from './echo';
import { Skylight } from './skylit';

test('a ping has to charge before the next one', () => {
  const echo = new Echo(new Skylight(new Vector3(0, 1, 0), 10));
  expect(echo.charge).toBe(1);
  expect(echo.send(new Vector3())).toBe(true);
  expect(echo.charge).toBe(0);
  echo.update(CHARGE / 2);
  expect(echo.charge).toBeCloseTo(0.5);
  expect(echo.send(new Vector3())).toBe(false);
  echo.update(CHARGE / 2);
  expect(echo.send(new Vector3())).toBe(true);
});
