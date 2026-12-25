import './style.css';
import { Game } from '@/app/game';
import { Hud } from '@/app/hud';

/** The planet is named by the number after # in the address, so a good one can be kept. */
const seed = Number(location.hash.slice(1)) || 1;

const root = document.querySelector<HTMLElement>('#hud')!;
root.innerHTML = '<div class="loading">Собираю планету…</div>';

// Two frames later the browser has shown the message, and the heavy work may block it.
requestAnimationFrame(() =>
  requestAnimationFrame(() => {
    const hud = new Hud(root, {
      play: () => game.play(),
      another: () => {
        location.hash = String(1 + Math.floor(Math.random() * 99_999));
        location.reload();
      },
    });
    const game = new Game(document.querySelector<HTMLCanvasElement>('#stage')!, hud, seed);
    if (import.meta.env.DEV) Object.assign(window, { game });
    game.start();
  }),
);
