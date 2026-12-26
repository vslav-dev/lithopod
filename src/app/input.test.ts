import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Input } from './input';

let input: Input;
const pressed: string[] = [];

/** Sends an event to the window and tells whether the browser may still act on it. */
function reachesBrowser(type: string, fields: object): boolean {
  return window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), fields));
}

beforeEach(() => {
  pressed.length = 0;
  const canvas = Object.assign(new EventTarget(), { style: {}, requestPointerLock: () => Promise.resolve() });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { pointerLockElement: canvas, exitPointerLock: () => undefined }));
  input = new Input(canvas as unknown as HTMLElement, (code) => pressed.push(code), () => undefined);
});

afterEach(() => vi.unstubAllGlobals());

test.each(['Tab', 'Space', 'ArrowDown', 'PageDown', 'Backspace', 'Slash', 'Quote', 'AltLeft', 'F1', 'F3', 'F6', 'F7', 'KeyW'])('%s stays in the game, in the menu it is free', (code) => {
  expect(reachesBrowser('keydown', { code })).toBe(true);
  expect(pressed).toEqual([]);
  input.play();
  expect(reachesBrowser('keydown', { code })).toBe(false);
  expect(pressed).toEqual([code]);
});

test.each([{ code: 'KeyR', metaKey: true }, { code: 'KeyR', ctrlKey: true }, { code: 'F5' }, { code: 'F11' }, { code: 'F12' }])('$code of the browser does not reach the robot', (key) => {
  input.play();
  expect(reachesBrowser('keydown', key)).toBe(true);
  expect(pressed).toEqual([]);
  expect(input.isHeld(key.code)).toBe(false);
});

test('side buttons of the mouse do not leave the page during the game', () => {
  expect(reachesBrowser('mouseup', { button: 3 })).toBe(true);
  input.play();
  expect(reachesBrowser('mouseup', { button: 3 })).toBe(false);
  expect(reachesBrowser('mouseup', { button: 4 })).toBe(false);
});
