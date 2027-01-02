// What the speaker says to a slide, below it. It is written as plain text in a field of the browser, which starts at once and has all that
// a keyboard, a phone and a spelling checker expect; what is changed in it is told to the document as typing is.
import { get } from '../../core/document/op.ts';
import { typeText } from '../../core/text/edit/type.ts';
import { select } from '../../core/text/edit/selection.ts';
import { notesPath, openNotes, writtenNotes } from '../../slides/edit/notes.ts';
import { notesOf } from '../../slides/resolve/index.ts';
import { h } from '../kit/dom.ts';
import type { SlidesUi } from './ui.ts';

export class Notes {
  readonly field: HTMLTextAreaElement;
  readonly #ui: SlidesUi;
  #of: unknown;                            // the text that is in the field
  #shown = '';
  #isWanted: boolean | undefined;          // as somebody has said

  constructor(ui: SlidesUi) {
    this.#ui = ui;
    this.#isWanted = ui.options.notes;
    this.field = h('textarea', { class: 'to-notes', rows: 1, placeholder: 'Notes', 'aria-label': 'Notes for the speaker' });
    this.field.addEventListener('input', () => { this.#typed(); });
    this.field.addEventListener('keydown', (event) => {
      const isUndo = (event.ctrlKey || event.metaKey) && !event.altKey && /^[zy]$/i.test(event.key);
      if (isUndo) {
        event.preventDefault();
        if (event.key.toLowerCase() === 'y' || event.shiftKey) ui.input.redo();
        else ui.input.undo();
        this.field.focus();                // the place of what was undone would have taken the keyboard
      } else if (event.key === 'Escape') ui.focus();
      event.stopPropagation();
    });
    ui.view.below.prepend(this.field);
    ui.painting.add(() => { this.show(); });
    this.show();
  }

  get isShown(): boolean { return this.#isWanted ?? !this.#ui.view.isNarrow; }
  toggle(): void {
    this.#isWanted = !this.isShown;
    this.show();
    this.#ui.shell.done();
    if (this.isShown && !this.#ui.isReadOnly) this.field.focus();
  }

  show(): void {
    const { slide } = this.#ui, text = slide && notesOf(slide), { field } = this;
    field.hidden = !this.isShown || !slide;
    field.readOnly = this.#ui.isReadOnly;
    if (text === this.#of) return;
    this.#of = text;
    const now = text ? writtenNotes(text) : '', { value, selectionStart } = field;
    if (now === value) { this.#shown = now; return; }
    this.#shown = field.value = now;
    if (document.activeElement !== field) return;
    const at = caretAfter(selectionStart, value, now);
    field.setSelectionRange(at, at);
  }

  // What is different from before, and nothing around it: the rest of the notes may have a look of its own.
  #typed(): void {
    const ui = this.#ui, { index } = ui, before = this.#shown, after = this.field.value, { start, end } = difference(before, after);
    this.#shown = after;
    ui.change((document) => {
      const path = notesPath(document, index);
      if (!path || !get(document, path)) return openNotes(document, index, after);
      return typeText(document, select(path, start, before.length - end), after.slice(start, after.length - end));
    }, 'notes');
    const { slide } = ui;
    this.#of = slide && notesOf(slide);
  }
}

// How many letters two texts begin with that are the same, and how many they end with.
function difference(before: string, after: string): { readonly start: number; readonly end: number } {
  const least = Math.min(before.length, after.length);
  let start = 0, end = 0;
  while (start < least && before[start] === after[start]) start++;
  while (end < least - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { start, end };
}

// Where the caret is once somebody else has changed the text: what they write before it takes it along.
export function caretAfter(at: number, before: string, after: string): number {
  const { start, end } = difference(before, after);
  return at <= start ? at : at >= before.length - end ? at + after.length - before.length : Math.min(at, after.length - end);
}
