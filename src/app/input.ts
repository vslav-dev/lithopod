/** Keys that are held down, and mouse travel since it was last read. */
export class Input {
  dx = 0;
  dy = 0;
  wheel = 0;
  drilling = false;
  pouring = false;
  /** The player steers the robot; false while the menu is open. */
  playing = false;
  private readonly held = new Set<string>();

  constructor(
    private readonly canvas: HTMLElement,
    private readonly onKey: (code: string) => void,
    private readonly onPlaying: (playing: boolean) => void,
  ) {
    document.addEventListener('pointerlockchange', () => {
      // With the mouse captured, Esc only frees the mouse: the page does not hear of the key.
      if (!this.captured) this.pause();
      // The browser may hand the mouse over after the menu was opened again.
      else if (!this.playing) document.exitPointerLock();
    });
    window.addEventListener('blur', () => this.pause());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pause();
    });
    window.addEventListener('keydown', (event) => {
      if (event.code === 'Escape') {
        // Held a little too long, the key that opened the menu must not close it.
        if (!event.repeat) this.toggle();
        return;
      }
      if (!this.playing) return;
      this.capture();
      if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
      if (!event.repeat) this.onKey(event.code);
      this.held.add(event.code);
    });
    window.addEventListener('keyup', ({ code }) => this.held.delete(code));
    window.addEventListener('mousemove', ({ movementX, movementY }) => {
      if (!this.playing) return;
      this.dx += movementX;
      this.dy += movementY;
    });
    window.addEventListener('mousedown', ({ button }) => {
      if (!this.playing) return;
      this.capture();
      this.press(button, true);
    });
    window.addEventListener('mouseup', ({ button }) => this.press(button, false));
    window.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.wheel += event.deltaY * (event.deltaMode ? 16 : 1);
    }, { passive: false });
  }

  play(): void {
    this.playing = true;
    this.canvas.style.cursor = 'none';
    this.capture();
    this.onPlaying(true);
  }

  /** −1, 0 or 1 from two opposite groups of keys. */
  axis(minus: string[], plus: string[]): number {
    const down = (codes: string[]): number => (codes.some((code) => this.held.has(code)) ? 1 : 0);
    return down(plus) - down(minus);
  }

  isHeld(code: string): boolean {
    return this.held.has(code);
  }

  private get captured(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  private pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.canvas.style.cursor = '';
    this.held.clear();
    this.drilling = this.pouring = false;
    this.dx = this.dy = this.wheel = 0;
    document.exitPointerLock();
    this.onPlaying(false);
  }

  private toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /**
   * Keeps the mouse inside the game. The browser refuses for a second after Esc, and Esc itself does not count as a
   * press: the robot obeys the free mouse until the next press of anything else captures it.
   */
  private capture(): void {
    if (!this.captured) void Promise.resolve(this.canvas.requestPointerLock()).catch(() => undefined);
  }

  private press(button: number, down: boolean): void {
    if (button === 0) this.drilling = down;
    if (button === 2) this.pouring = down;
  }
}
