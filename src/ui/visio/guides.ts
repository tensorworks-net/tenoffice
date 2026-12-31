// Guides and rulers live above the desk. They are editable, but do not
// contribute to the picture of the page, its bounds, or its printed size.
import type { Point } from '../../core/drawing/edit/transform.ts';
import { addGuide, deleteShapes, guidesIn, moveGuide, rulersOf, selectShapes, type Guide } from '../../visio/edit/index.ts';
import { h, setAttribute, setStyle, svg } from '../kit/dom.ts';
import { ticks } from './ruler.ts';
import type { ChartUi } from './ui.ts';

type Direction = Guide['direction'];
type NewDirection = Exclude<Direction, 'angled'>;
const SIZE = 20, NAMES = { horizontal: 'Horizontal guide', vertical: 'Vertical guide', point: 'Guide point', angled: 'Angled guide' };

function scale(button: HTMLButtonElement, length: number, zero: number, pixels: number, vertical: boolean): void {
  const group = svg('g', { transform: vertical ? `translate(0,${length}) rotate(-90)` : '' });
  let lines = '';
  for (const { at, label } of ticks(length, zero, pixels)) {
    lines += `M${at} ${SIZE}v-${label === undefined ? 4 : 9}`;
    if (label !== undefined) {
      const text = svg('text', { x: at + 2, y: 11, fill: 'currentColor' });
      text.textContent = label;
      group.append(text);
    }
  }
  group.append(svg('path', { d: lines, stroke: 'currentColor', opacity: 0.7 }));
  button.replaceChildren(svg('svg', { width: vertical ? SIZE : length, height: vertical ? length : SIZE, 'aria-hidden': 'true' }, group));
}

interface Drag {
  readonly pointer: number;
  readonly page: string;
  readonly direction: Direction;
  readonly start: Point;
  readonly guide?: Guide;
  at?: Point;
}

export class GuideLayer {
  readonly #ui: ChartUi;
  readonly #lines = h('div', { class: 'to-guides' });
  readonly #across = this.#ruler('horizontal');
  readonly #down = this.#ruler('vertical');
  readonly #corner = this.#ruler('point');
  readonly #root = h('div', { class: 'to-rulers', hidden: true, style: { '--size': SIZE + 'px' } }, this.#lines, this.#across, this.#down, this.#corner);
  readonly #buttons = new Map<string, HTMLButtonElement>();
  #shown: boolean | undefined;
  #guides: boolean | undefined;
  #drag: Drag | undefined;
  #last = '';
  #focus: string | undefined;

  constructor(ui: ChartUi) {
    this.#ui = ui;
    ui.view.bench.append(this.#root);
    ui.painting.add(() => this.#show());
    this.#root.addEventListener('mousedown', (event) => event.stopPropagation());
    this.#root.addEventListener('touchstart', (event) => event.stopPropagation(), { passive: true });
    this.#root.addEventListener('pointermove', (event) => this.#move(event));
    this.#root.addEventListener('pointerup', (event) => this.#end(event));
    this.#root.addEventListener('lostpointercapture', (event) => this.#cancel(event.pointerId));
    this.#root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        if (this.#drag) this.#cancel(this.#drag.pointer);
        ui.focus();
      }
    });
  }

  get #source() { return rulersOf(this.#ui.document, this.#ui.index); }
  get shown(): boolean { return this.#shown ?? this.#source?.shown ?? false; }
  set shown(value: boolean) { this.#shown = value; this.#refresh(); }
  get guides(): boolean { return this.#guides ?? this.#source?.guides ?? true; }
  set guides(value: boolean) { this.#guides = value; this.#refresh(); }
  get canSnap(): boolean { return this.guides && this.#source?.snapGuides !== false; }
  #refresh(): void { this.#ui.view.later(); this.#ui.shell.done(); }

  add(direction: NewDirection, at = this.#ui.view.middle): void {
    const ui = this.#ui;
    if (ui.isReadOnly || !ui.sheet || ui.isSketch) return;
    ui.do((drawing) => {
      const edit = addGuide(drawing, ui.path, direction, at);
      this.#focus = edit.ids[0];
      return edit;
    });
    this.guides = true;
  }

  #ruler(direction: NewDirection): HTMLButtonElement {
    const label = 'Add ' + NAMES[direction].toLowerCase();
    const button = h('button', { class: 'to-ruler', type: 'button', 'data-axis': direction, 'aria-label': label, title: label + ' by dragging onto the page' });
    button.addEventListener('pointerdown', (event) => this.#start(event, direction));
    button.addEventListener('click', (event) => { if (!event.detail) this.add(direction); });
    return button;
  }

  #guide(id: string): Guide | undefined {
    const ui = this.#ui;
    return guidesIn(ui.document, ui.path).find((one) => one.id === id);
  }

  #button(id: string): HTMLButtonElement {
    const button = h('button', { type: 'button', class: 'to-guide' });
    button.addEventListener('pointerdown', (event) => {
      const guide = this.#guide(id);
      if (guide) this.#start(event, guide.direction, guide);
    });
    button.addEventListener('keydown', (event) => {
      const ui = this.#ui, guide = this.#guide(id);
      if (!guide || ui.isReadOnly || this.#drag || event.metaKey || event.ctrlKey || event.altKey) return;
      const { key } = event, by = event.shiftKey ? 10 : 1;
      if (key === 'Delete' || key === 'Backspace') {
        if (guide.removable) { ui.do((drawing) => deleteShapes(drawing, selectShapes(guide.path))); ui.focus(); }
      } else if (/^Arrow(Up|Down|Left|Right)$/.test(key)) {
        const [x, y] = guide.at, dx = key === 'ArrowLeft' ? -by : key === 'ArrowRight' ? by : 0, dy = key === 'ArrowUp' ? -by : key === 'ArrowDown' ? by : 0;
        ui.do((drawing) => moveGuide(drawing, guide.path, [x + dx, y + dy]), 'guide' + id);
        button.focus({ preventScroll: true });
      } else return;
      event.preventDefault();
      event.stopPropagation();
    });
    this.#lines.append(button);
    return button;
  }

  #start(event: PointerEvent, direction: Direction, guide?: Guide): void {
    const ui = this.#ui, page = ui.sheet;
    if (!page || this.#drag || ui.isReadOnly || ui.around.isSpace || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLButtonElement).focus({ preventScroll: true });
    if (guide && !guide.movable) return;
    this.#drag = { pointer: event.pointerId, page: page.id, direction, start: ui.view.pointAt(event), ...(guide && { guide }) };
    this.#root.setPointerCapture(event.pointerId);
  }

  #move(event: PointerEvent): void {
    const drag = this.#drag, { view } = this.#ui;
    if (!drag || drag.pointer !== event.pointerId) return;
    const [x, y] = view.pointAt(event), dx = x - drag.start[0], dy = y - drag.start[1];
    if (!drag.at && Math.hypot(dx, dy) * view.scale < 3) return;
    const at = drag.guide?.at;
    drag.at = at ? [at[0] + dx, at[1] + dy] : [x, y];
    view.later();
  }

  #end(event: PointerEvent): void {
    const ui = this.#ui, drag = this.#drag;
    if (!drag || drag.pointer !== event.pointerId) return;
    this.#move(event);
    this.#cancel(event.pointerId);
    const { guide, direction, at } = drag;
    if (!at || drag.page !== ui.sheet?.id || ui.isReadOnly || ui.isSketch) return;
    if (guide) {
      const current = this.#guide(guide.id);
      if (current && current.direction === direction) {
        ui.do((drawing) => moveGuide(drawing, current.path, at));
        this.#focus = guide.id;
      }
    } else if (direction !== 'angled') this.add(direction, at);
  }

  #cancel(pointer: number): void {
    if (this.#drag?.pointer !== pointer) return;
    this.#drag = undefined;
    if (this.#root.hasPointerCapture(pointer)) this.#root.releasePointerCapture(pointer);
    this.#ui.view.later();
  }

  #show(): void {
    const ui = this.#ui, { view } = ui;
    if (!ui.sheet || ui.isSketch || ui.isReadOnly) { this.#root.hidden = true; return; }
    const drag = this.#drag, guides = this.guides ? guidesIn(ui.document, ui.path) : [], rulers = this.shown && this.#source;
    this.#root.hidden = !rulers && !guides.length && !drag;
    if (this.#root.hidden) return;
    const top = Math.round(view.placeOf([0, view.seen.y])[1]), width = view.bench.clientWidth, height = view.bench.clientHeight - top;
    this.#root.style.top = top + 'px';
    this.#across.hidden = this.#down.hidden = this.#corner.hidden = !rulers;
    if (rulers) {
      const [x, y] = view.placeOf(rulers.origin), pixels = rulers.points * view.scale;
      const key = [x, y, width, height, top, rulers.unit, pixels].join('/');
      if (key !== this.#last) {
        this.#last = key;
        this.#corner.textContent = rulers.unit;
        scale(this.#across, Math.max(0, width - SIZE), x - SIZE, pixels, false);
        scale(this.#down, Math.max(0, height - SIZE), height + top - y, pixels, true);
      }
    }
    const seen = new Set<string>();
    const line = (id: string, direction: Direction, at: Point, angle: number, active: boolean): void => {
      const [x, outer] = view.placeOf(at), y = outer - top, point = direction === 'point';
      const radians = direction === 'vertical' ? Math.PI / 2 : direction === 'horizontal' ? 0 : angle;
      const dx = Math.cos(radians), dy = Math.sin(radians), radius = point ? 7 : Math.hypot(width, height) / 2;
      const t = point ? 0 : (width / 2 - x) * dx + (height / 2 - y) * dy;
      const cx = x + t * dx, cy = y + t * dy;
      if (cx + radius < 0 || cx - radius > width || cy + radius < 0 || cy - radius > height) return;
      seen.add(id);
      let button = this.#buttons.get(id);
      if (!button) this.#buttons.set(id, button = this.#button(id));
      const label = NAMES[direction] + ' ' + id;
      setAttribute(button, 'aria-label', label);
      setAttribute(button, 'title', label + ' · Arrow keys to move · Delete to remove');
      setAttribute(button, 'data-axis', direction);
      setAttribute(button, 'data-drag', active);
      button.disabled = id === '' || ui.mode !== 'select' || !!ui.using;
      setStyle(button, { left: cx + 'px', top: cy + 'px', width: 2 * radius + 'px', transform: `translate(-50%, -50%) rotate(${radians}rad)` });
    };
    for (const guide of guides) {
      const moving = drag?.guide?.id === guide.id && drag.at;
      line(guide.id, guide.direction, moving || guide.at, guide.angle, !!moving);
    }
    if (drag?.at && !drag.guide) line('', drag.direction, drag.at, 0, true);
    for (const [id, button] of this.#buttons) if (!seen.has(id)) { button.remove(); this.#buttons.delete(id); }
    if (this.#focus) { this.#buttons.get(this.#focus)?.focus({ preventScroll: true }); this.#focus = undefined; }
  }
}
