import { ROCKS, Rock } from '@/config/rocks';
import { KNOBS, tuning, type TuningKey } from '@/config/tuning';
import type { Haul } from '@/world/drill';

const KEYS: [keys: string, action: string][] = [
  ['Мышь', 'смотреть'],
  ['W A S D', 'идти'],
  ['ЛКМ', 'бурить'],
  ['ПКМ', 'высыпать породу'],
  ['Shift', 'бегом'],
  ['Пробел', 'прыжок'],
  ['Колесо', 'камера ближе и дальше'],
  ['R', 'вернуться на старт'],
  ['H', 'спрятать подсказки'],
  ['M', 'звук'],
  ['Esc', 'меню и настройки'],
];

const IDEAS = [
  'Копай песок: яма засыпается, глубоко не уйти.',
  'Пробури тоннель в земле: свод рухнет до самой поверхности.',
  'Пробури шахту в скале, смотри вниз и иди: робот спустится по стенам.',
  'Зайди в пещеру. Кристаллы светятся, в стенах спрятан песок.',
  'Иди прямо на отвесную скалу, не останавливаясь.',
  'Обрежь кусок скалы со всех сторон: он рассыплется щебнем.',
];

export interface Screen {
  x: number;
  y: number;
}

export interface MenuActions {
  play: () => void;
  another: () => void;
}

const make = (tag: string, className: string, html = ''): HTMLElement => {
  const element = document.createElement(tag);
  element.className = className;
  element.innerHTML = html;
  return element;
};

/** Everything written over the picture. */
export class Hud {
  private readonly aim = make('div', 'aim', '<i></i><p><b></b><span></span></p>');
  private readonly cave = make('div', 'cave');
  private readonly state = make('div', 'state');
  private readonly keys = make('div', 'keys');
  private readonly menu = make('div', 'menu');
  private readonly outputs = new Map<TuningKey, () => void>();

  constructor(
    root: HTMLElement,
    private readonly actions: MenuActions,
  ) {
    this.keys.innerHTML = KEYS.map(([keys, action]) => `<div><kbd>${keys}</kbd>${action}</div>`).join('');
    this.buildMenu();
    root.replaceChildren(this.aim, this.cave, this.state, this.keys, this.menu);
  }

  showMenu(visible: boolean): void {
    this.menu.hidden = !visible;
    this.aim.classList.toggle('off', visible);
  }

  toggleKeys(): void {
    this.keys.hidden = !this.keys.hidden;
  }

  /** The dot sits where the drill really hits, not in the middle of the screen. The name stands outside the ring. */
  showAim(at: Screen | null, rock: Rock, ring: number): void {
    this.aim.hidden = at === null;
    if (!at) return;
    this.aim.style.transform = `translate(${at.x}px, ${at.y}px)`;
    this.aim.style.setProperty('--ring', `${Math.min(ring, 420)}px`);
    const { name, hint } = ROCKS[rock];
    const [title, note] = [this.aim.querySelector('b')!, this.aim.querySelector('span')!];
    if (title.textContent === name) return;
    title.textContent = name;
    note.textContent = hint;
  }

  showCave(at: Screen | null, distance: number): void {
    this.cave.hidden = at === null;
    if (!at) return;
    this.cave.style.transform = `translate(${at.x}px, ${at.y}px)`;
    this.cave.textContent = `◇ пещера · ${Math.round(distance)} м`;
  }

  showState(depth: number, hopper: Haul, next: Rock | null): void {
    const place = depth > 1.5 ? `Глубина ${Math.round(depth)} м` : 'На поверхности';
    const load = [...hopper]
      .filter(([, volume]) => volume >= 0.5)
      .map(([rock, volume]) => {
        const color = `#${ROCKS[rock].color.toString(16).padStart(6, '0')}`;
        return `<div class="${rock === next ? 'next' : ''}"><i style="background:${color}"></i>${ROCKS[rock].name}<b>${Math.round(volume)} м³</b></div>`;
      });
    const html = `<h2>${place}</h2>${load.join('')}`;
    if (this.state.innerHTML !== html) this.state.innerHTML = html;
  }

  private buildMenu(): void {
    this.menu.innerHTML = `
      <section>
        <h1>Lithopod</h1>
        <p>Маленькая планета и робот на шести ногах. Песок сыпется, земля держит стенку, скала держит свод.</p>
        <button class="play">Играть</button>
        <h3>Что попробовать</h3>
        <ul>${IDEAS.map((idea) => `<li>${idea}</li>`).join('')}</ul>
        <h3>Управление</h3>
        <div class="list">${KEYS.map(([keys, action]) => `<div><kbd>${keys}</kbd>${action}</div>`).join('')}</div>
      </section>
      <section>
        <h3>Подобрать ощущение</h3>
        <div class="knobs"></div>
        <div class="row"><button class="reset">Вернуть числа</button><button class="another">Другая планета</button></div>
      </section>`;
    const knobs = this.menu.querySelector('.knobs')!;
    for (const { key, label, min, max, step } of KNOBS) {
      const row = make('label', '', `<span>${label}</span><output></output><input type="range" min="${min}" max="${max}" step="${step}" />`);
      const input = row.querySelector('input')!;
      const show = (): void => {
        input.value = String(tuning[key]);
        row.querySelector('output')!.textContent = String(tuning[key]);
      };
      input.addEventListener('input', () => {
        tuning[key] = input.valueAsNumber;
        show();
      });
      this.outputs.set(key, show);
      show();
      knobs.append(row);
    }
    const defaults = { ...tuning };
    this.menu.querySelector('.reset')!.addEventListener('click', () => {
      Object.assign(tuning, defaults);
      for (const show of this.outputs.values()) show();
    });
    this.menu.querySelector('.play')!.addEventListener('click', this.actions.play);
    this.menu.querySelector('.another')!.addEventListener('click', this.actions.another);
  }
}
