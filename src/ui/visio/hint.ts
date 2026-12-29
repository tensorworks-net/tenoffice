// What is said over the page: on an empty one how to begin, and at the bottom what is being drawn with, with the way back.
import { entryOf } from '../../core/entries.ts';
import { h, icon, isTouched, onPress, setAttribute } from '../kit/dom.ts';
import { close } from '../kit/icons/base.ts';
import type { ChartUi } from './ui.ts';
import { MODES } from './tools.ts';

const OF: Readonly<Record<string, string>> = { 'shape-line': 'Drag to draw a line', 'shape-arrow': 'Drag to draw an arrow', 'shape-ellipse': 'Press or drag to place an ellipse', 'shape-text': 'Press where the text goes' };

export class Hint {
  readonly #ui: ChartUi;
  readonly #start = h('p', { class: 'to-begin to-writes' });
  readonly #words = h('span', {});
  readonly #way = h('small', {}, 'Esc to stop');
  readonly #leave = h('button', { class: 'to-b', type: 'button' }, icon(close, 16));
  readonly #tool = h('div', { class: 'to-using to-writes', role: 'status' }, this.#words, this.#way, this.#leave);
  readonly #isTouch = isTouched();

  constructor(ui: ChartUi) {
    this.#ui = ui;
    this.#start.textContent = `Add a shape or ${this.#isTouch ? 'double-tap' : 'double-click'} to type.`;
    this.#way.hidden = this.#isTouch;
    onPress(this.#leave, () => { ui.stopUsing(); });
    ui.view.bench.append(this.#start);
    ui.shell.main.append(this.#tool);
    this.show();
  }

  show(): void {
    const { using, mode, isEmpty, isReadOnly } = this.#ui, isIdle = !using && mode === 'select', text = using ? entryOf(OF, using.id) ?? (using.isMaster ? `Press to place ${using.label}` : undefined) ?? `Press or drag to place a ${using.label.toLowerCase()}` : MODES.find((one) => one.mode === mode)?.label ?? '';
    this.#start.hidden = !isEmpty || !isIdle || isReadOnly || this.#ui.isWriting;
    this.#tool.hidden = isIdle;
    if (isIdle) return;
    const said = this.#isTouch ? text.replace(/^Press/, 'Tap') : text;
    if (this.#words.textContent !== said) this.#words.textContent = said;
    setAttribute(this.#leave, 'aria-label', using ? `Stop placing ${using.isMaster ? using.label : using.label.toLowerCase()}` : `Stop: ${text.toLowerCase()}`);
  }
}
