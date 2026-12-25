/** Keys that are held down, and mouse travel since it was last read. */
export class Input {
  dx = 0;
  dy = 0;
  wheel = 0;
  drilling = false;
  pouring = false;
  private readonly held = new Set<string>();

  constructor(
    private readonly canvas: HTMLElement,
    private readonly onKey: (code: string) => void,
    private readonly onCapture: (captured: boolean) => void,
  ) {
    document.addEventListener('pointerlockchange', () => {
      this.release();
      this.onCapture(this.captured);
    });
    window.addEventListener('blur', () => this.release());
    window.addEventListener('keydown', (event) => {
      if (!this.captured) return;
      if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
      if (!event.repeat) this.onKey(event.code);
      this.held.add(event.code);
    });
    window.addEventListener('keyup', ({ code }) => this.held.delete(code));
    window.addEventListener('mousemove', ({ movementX, movementY }) => {
      if (!this.captured) return;
      this.dx += movementX;
      this.dy += movementY;
    });
    window.addEventListener('mousedown', ({ button }) => this.press(button, true));
    window.addEventListener('mouseup', ({ button }) => this.press(button, false));
    window.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.wheel += event.deltaY * (event.deltaMode ? 16 : 1);
    }, { passive: false });
  }

  get captured(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  capture(): void {
    // The browser refuses for a second after Esc; the menu then simply stays open.
    void Promise.resolve(this.canvas.requestPointerLock()).catch(() => this.onCapture(false));
  }

  /** −1, 0 or 1 from two opposite groups of keys. */
  axis(minus: string[], plus: string[]): number {
    const down = (codes: string[]): number => (codes.some((code) => this.held.has(code)) ? 1 : 0);
    return down(plus) - down(minus);
  }

  isHeld(code: string): boolean {
    return this.held.has(code);
  }

  private press(button: number, down: boolean): void {
    if (down && !this.captured) return;
    if (button === 0) this.drilling = down;
    if (button === 2) this.pouring = down;
  }

  private release(): void {
    this.held.clear();
    this.drilling = this.pouring = false;
    this.dx = this.dy = this.wheel = 0;
  }
}
