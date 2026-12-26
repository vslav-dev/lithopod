import { Mesh, MeshBasicMaterial, PointLight, Vector3 } from 'three';
import { expect, test } from 'vitest';
import { Robot } from '@/robot/robot';
import { Mirror } from '@/world/mirror';
import { RobotView } from './robot-view';
import { Skylight } from './skylit';

test('the antenna fades in underground and at night, even after loading at the origin', () => {
  const sun = new Vector3(0, 1, 0);
  const robot = new Robot(new Mirror(440));
  const view = new RobotView(robot, new Skylight(sun, 100));
  const lamp = view.group.getObjectByProperty('isPointLight', true);
  expect.assert(lamp instanceof PointLight);
  const tip = lamp.parent;
  expect.assert(tip instanceof Mesh && tip.material instanceof MeshBasicMaterial);
  const ahead = new Vector3(0, 0, 1);
  const draw = (sky: number, dt = 1): void => view.update(dt, robot.position.clone().addScaledVector(ahead, 10), 0, sky, 0);

  draw(0, 0);
  robot.place(sun, 440, ahead);
  draw(1);
  expect(lamp.intensity).toBe(0);
  expect(lamp.shadow.autoUpdate).toBe(false);
  const dim = tip.material.color.b;
  draw(0, 0.05);
  const first = lamp.intensity;
  expect(first).toBeGreaterThan(0);
  draw(0);
  expect(lamp.intensity).toBeGreaterThan(first);
  expect(tip.material.color.b).toBeGreaterThan(dim);
  expect(lamp.castShadow && lamp.shadow.autoUpdate).toBe(true);
  expect(tip.castShadow).toBe(false);
  expect(lamp.getWorldPosition(new Vector3()).distanceTo(robot.position)).toBeGreaterThan(1.5);

  draw(1, 2);
  expect(lamp.intensity).toBe(0);
  robot.place(sun.clone().negate(), 440, ahead);
  draw(1);
  expect(lamp.intensity).toBeGreaterThan(first);
});
