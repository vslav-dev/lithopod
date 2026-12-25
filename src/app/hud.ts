import { type Rock, ROCKS } from '@/config/rocks';
import { DEFAULTS, KNOBS, SIZES, type Switch, SWITCHES, switches, tuning, type TuningKey } from '@/config/tuning';
import type { Haul } from '@/world/drill';
import type { Place } from './address';
import type { Coordinates } from './compass';
import { ECHO_ICON, rockIcon } from './icons';
import { saveSettings } from './settings';

const KEYS: [keys: string, action: string][] = [
  ['Мышь', 'смотреть'],
  ['W A S D', 'идти'],
  ['ЛКМ', 'бурить'],
  ['ПКМ', 'высыпать породу'],
  ['Shift', 'бегом'],
  ['Пробел', 'прыжок, в воздухе W A S D — сопла'],
  ['Колесо', 'камера ближе и дальше'],
  ['R', 'вернуться на старт'],
  ['V', 'эхо: пещеры видны сквозь породу'],
  ['M', 'звук'],
  ['Esc', 'пауза и меню'],
];

const IDEAS = [
  'Пробури тоннель в земле: свод держится. Но местами в ней попадается рыхлая, она осыплется.',
  'Копай песок: яма засыпается, глубоко не уйти.',
  'Пробури шахту, смотри вниз и иди: робот спустится по стенам. Копать можно до самого ядра.',
  'Пошли эхо и копай к пещере, которую оно покажет.',
  'Зайди в пещеру. Кристаллы светятся, в стенах спрятан песок.',
  'Прыгни с горы и подруливай соплами.',
  'Обрежь кусок скалы со всех сторон: он рассыплется щебнем.',
];

export interface Screen {
  x: number;
  y: number;
}

export interface MenuActions {
  play: () => void;
  open: (place: Place) => Promise<void>;
  /** Throws away everything dug on this planet. */
  restart: () => Promise<void>;
  /** A slider or a switch was moved. */
  tuned: () => void;
}

/** A cell of the hopper looks half full with this much rock, m³. */
const HALF = 250;

const make = (tag: string, className: string, html = ''): HTMLElement => {
  const element = document.createElement(tag);
  element.className = className;
  element.innerHTML = html;
  return element;
};

/** A number of degrees and the side it is counted to. */
const degrees = (value: number, plus: string, minus: string): string =>
  `${Math.abs(value).toFixed(2).replace('.', ',')}° ${value < 0 ? minus : plus}`;

/** Everything written over the picture. */
export class Hud {
  private readonly aim = make('div', 'aim', '<i></i>');
  private readonly cave = make('div', 'cave');
  private readonly menu = make('div', 'menu');
  private readonly loading = make('div', 'loading', 'Собираю планету…');
  private readonly trouble = make('div', 'trouble');
  /** The place for the map: the game draws it there. */
  private readonly map = make('div', 'map');
  private readonly place = make('div', 'place');
  private readonly cargo = make('div', 'cargo');
  private readonly echo = make('div', 'echo cell', `${ECHO_ICON}<b>V</b><span>Эхо</span>`);
  private readonly written = new Map<HTMLElement, string>();
  private readonly outputs = new Map<TuningKey, () => void>();

  constructor(
    root: HTMLElement,
    private readonly planet: Place,
    private readonly actions: MenuActions,
  ) {
    this.buildMenu();
    this.trouble.hidden = true;
    const scope = make('div', 'scope');
    scope.append(this.map, this.place);
    root.replaceChildren(this.aim, this.cave, scope, this.cargo, this.echo, this.loading, this.menu, this.trouble);
  }

  showMenu(visible: boolean): void {
    this.menu.hidden = !visible;
    this.aim.classList.toggle('off', visible);
  }

  showLoading(visible: boolean): void {
    this.loading.hidden = !visible;
  }

  get mapPlace(): DOMRect {
    return this.map.getBoundingClientRect();
  }

  /** Marks what is chosen on every switch of the menu. */
  private showSwitches(): void {
    for (const button of this.menu.querySelectorAll<HTMLElement>('.switches button')) {
      button.classList.toggle('now', switches[button.dataset.key as Switch['key']] === button.dataset.value);
    }
  }

  /** Something the player has to know: the game is not kept or the planet stopped. */
  showTrouble(text: string): void {
    this.trouble.hidden = false;
    this.trouble.textContent = text;
  }

  /** The dot sits where the drill really hits, not in the middle of the screen. */
  showAim(at: Screen | null): void {
    this.aim.hidden = at === null;
    if (at) this.aim.style.transform = `translate(${at.x}px, ${at.y}px)`;
  }

  showCave(at: Screen | null, distance: number): void {
    this.cave.hidden = at === null;
    if (!at) return;
    this.cave.style.transform = `translate(${at.x}px, ${at.y}px)`;
    this.cave.textContent = `◇ пещера · ${Math.round(distance)} м`;
  }

  /** Where the robot is, right under the map. */
  showPlace(depth: number, { north, east }: Coordinates): void {
    const name = depth > 1.5 ? `Глубина <b>${Math.round(depth)} м</b>` : 'На поверхности';
    this.write(this.place, `<h2>${name}</h2><p>${degrees(north, 'с. ш.', 'ю. ш.')} · ${degrees(east, 'в. д.', 'з. д.')}</p>`);
  }

  /** The cell fills up while the echo charges and lights up when it is ready. */
  showEcho(charge: number): void {
    this.echo.style.setProperty('--level', `${Math.round(charge * 100)}%`);
    this.echo.classList.toggle('lit', charge === 1);
  }

  /** Every load in its own cell, filled the higher the more there is of it. `next` goes out first. */
  showCargo(hopper: Haul, next: Rock | null): void {
    const cells = [...hopper]
      .filter(([, volume]) => volume >= 0.5)
      .map(([rock, volume]) => {
        const { name, color } = ROCKS[rock];
        const style = `--rock:#${color.toString(16).padStart(6, '0')};--level:${Math.round(100 - 100 * 2 ** (-volume / HALF))}%`;
        return `<div class="cell${rock === next ? ' lit' : ''}" style="${style}">${rockIcon(rock)}<b>${Math.round(volume)} м³</b><span>${name}</span></div>`;
      });
    this.write(this.cargo, cells.join(''));
  }

  /** Called every frame, touches the page only when there is something new. */
  private write(element: HTMLElement, html: string): void {
    if (this.written.get(element) === html) return;
    this.written.set(element, html);
    element.innerHTML = html;
  }

  private buildMenu(): void {
    this.menu.innerHTML = `
      <section>
        <h1>Lithopod</h1>
        <p>Планета и робот на шести ногах. Копать можно везде, почти до самого центра. Выкопанное сохраняется само.</p>
        <button class="play">Играть</button>
        <h3>Что попробовать</h3>
        <ul>${IDEAS.map((idea) => `<li>${idea}</li>`).join('')}</ul>
        <h3>Управление</h3>
        <div class="list">${KEYS.map(([keys, action]) => `<div><kbd>${keys}</kbd>${action}</div>`).join('')}</div>
        <h3>Карта</h3>
        <p>Стрелка — ты, смотрит туда же, куда бур. Синее — ходы и пещеры, зелёное — поверхность. Светлое дальше, фиолетовое ближе, справа можно наоборот. Белый конус — верх, красный — север.</p>
      </section>
      <section>
        <h3>Подобрать ощущение</h3>
        <div class="knobs"></div>
        <div class="row"><button class="reset">Вернуть числа</button></div>
        <h3>Планета № ${this.planet.seed}</h3>
        <div class="row sizes">${SIZES.map(({ radius, label }) => `<button data-radius="${radius}"${radius === this.planet.radius ? ' class="now"' : ''}>${label}</button>`).join('')}</div>
        <div class="row"><button class="another">Другая планета</button><button class="restart">Начать эту заново</button></div>
      </section>
      <section class="switches">
        ${SWITCHES.map(({ key, label, options }) => `
        <h3>${label}</h3>
        <div class="row">${options.map(({ value, label: name }) => `<button data-key="${key}" data-value="${value}">${name}</button>`).join('')}</div>`).join('')}
      </section>`;
    for (const button of this.menu.querySelectorAll<HTMLElement>('.switches button')) {
      button.addEventListener('click', () => {
        Object.assign(switches, { [button.dataset.key!]: button.dataset.value });
        this.showSwitches();
        saveSettings();
        this.actions.tuned();
      });
    }
    this.showSwitches();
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
        saveSettings();
        this.actions.tuned();
      });
      this.outputs.set(key, show);
      show();
      knobs.append(row);
    }
    this.menu.querySelector('.reset')!.addEventListener('click', () => {
      Object.assign(tuning, DEFAULTS);
      for (const show of this.outputs.values()) show();
      saveSettings();
      this.actions.tuned();
    });
    this.menu.querySelector('.play')!.addEventListener('click', this.actions.play);
    this.menu.querySelector('.another')!.addEventListener('click', () => {
      void this.actions.open({ ...this.planet, seed: 1 + Math.floor(Math.random() * 99_999) });
    });
    for (const button of this.menu.querySelectorAll<HTMLElement>('.sizes button')) {
      button.addEventListener('click', () => void this.actions.open({ ...this.planet, radius: Number(button.dataset.radius) }));
    }
    const restart = this.menu.querySelector<HTMLElement>('.restart')!;
    restart.addEventListener('click', () => {
      // What was dug cannot be brought back, so the button asks once more.
      if (restart.classList.contains('sure')) return void this.actions.restart();
      restart.classList.add('sure');
      restart.textContent = 'Точно? Выкопанное пропадёт';
    });
  }
}
