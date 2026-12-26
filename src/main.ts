import './style.css';
import { goTo, readPlace } from '@/app/address';
import { Game } from '@/app/game';
import { Hud } from '@/app/hud';
import { loadSettings } from '@/app/settings';

const place = readPlace();
loadSettings();

const hud = new Hud(document.querySelector<HTMLElement>('#hud')!, place, {
  play: () => game.play(),
  goHome: () => {
    game.goHome();
    game.play();
  },
  // Leaving a planet saves it first.
  open: async (next) => {
    await game.link.save();
    goTo(next);
  },
  restart: async () => {
    await game.link.erase();
    location.reload();
  },
  tuned: () => game.refresh(),
});
const game = new Game(document.querySelector<HTMLCanvasElement>('#stage')!, hud, place);
if (import.meta.env.DEV) Object.assign(window, { game });
game.run();
