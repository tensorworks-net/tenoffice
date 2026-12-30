// Writing in a Word document that is shown in a browser: keys, input methods, the pointer and the clipboard, all of it
// done by the commands of word/edit on the pages of word/layout. An application only has to say which page is where:
//
//   const editor = editDocument<WordSelection>(document);
//   let layout = layoutDocument(editor.document, options);
//   const input = wordInput({
//     editor,
//     layout: () => layout,
//     pointAt: (event) => stack.at(x, y),                            // `stackPages` of core/paint knows it
//     changed() {
//       layout = layout.update(input.shown.document);
//       …                                   // draw the pages again, and what is on them: `selectedRects`, `input.marks`, the caret
//       input.place(…);                     // where the caret is: `placeOf`
//     },
//   });
//   const stop = input.listen(element);
//
// `ScrolledPages` keeps the layout and the stack for documents of any length.
//
// What is selected is text, or drawings (`isDrawn`), which have no caret. The commands of word/edit for buttons are for text:
// `input.run(onText((document, selection) => toggleText(document, selection, 'bold'), true))`.
import type { ChartSelection } from '../../core/chart/edit/context.ts';
import type { ChartCommand } from '../../core/chart/edit/pointer/selected.ts';
import { EditorInput, type Command } from '../../core/text/edit/input/index.ts';
import type { DrawingPointer, GripLook } from '../../core/drawing/edit/pointer/index.ts';
import type { Editing } from '../../core/edit/editing.ts';
import type { EquationCommands } from '../../core/math/edit/insert.ts';
import type { Scene } from '../../core/paint/scene.ts';
import type { PagePoint } from '../../core/paint/stack.ts';
import { caret, type TextEdit } from '../../core/text/edit/index.ts';
import { guarded } from '../edit/guard.ts';
import type { WordDocument } from '../model.ts';
import { Drawn, Fingers, wordCommands, type WordInputOptions } from './commands.ts';
import type { WordShown } from './pointer.ts';
import { chartAround, isDrawn, keepsPlace, textAt, type WordSelection } from './selection.ts';

export type { ChartCommand } from '../../core/chart/edit/pointer/selected.ts';
export type { WordInputOptions } from './commands.ts';
export { areaOf, moveTo, placeOf, pointTo, selectedRects, sideOf, type Moved } from './moving.ts';
export { ScrolledPages, type ScrolledOptions, type ScrolledPlace, type ShownPages } from './scrolled.ts';
export { isDrawn, onText, textAt, type WordSelection } from './selection.ts';

export class WordInput extends EditorInput<WordDocument, WordSelection> implements EquationCommands<WordDocument, WordSelection> {
  readonly #editor: Editing<WordDocument, WordSelection>;
  readonly #drawn: Drawn;
  readonly #fingers: Fingers;
  readonly newEquation: EquationCommands<WordDocument, WordSelection>['newEquation'];
  readonly onEquation: EquationCommands<WordDocument, WordSelection>['onEquation'];

  constructor({ through, ...options }: WordInputOptions) {
    const drawn = new Drawn(options), fingers = new Fingers(options), commands = wordCommands(options, drawn, undefined, fingers), keepPlace = keepsPlace(options.editor);
    super({
      ...options,
      changed: () => {
        keepPlace();
        options.changed?.();
      },
      through(document, selection, edit) {
        const free = guarded(document, selection, edit);
        if (free !== edit) options.refused?.();
        return !through || !free.ops.length || isDrawn(free.selection) || chartAround(free.selection) ? free : through(document, textAt(selection), free as TextEdit);
      },
    }, commands);
    ({ newEquation: this.newEquation, onEquation: this.onEquation } = commands);
    this.#drawn = drawn;
    this.#fingers = fingers;
    this.#editor = options.editor;
  }

  // What is to be laid out and painted: the document of the editor, but while a drawing is dragged as it would be then.
  get shown(): WordShown {
    const { document, selection = caret(['body'], 0) } = this.#editor;
    return this.#drawn.pointer?.shown(document, selection) ?? { document, selection };
  }

  // What is painted over a page around the drawings that are selected, which they are taken by, and for a finger at the ends of selected text.
  marks(page: number, look: GripLook = {}): Scene {
    const { document, selection } = this.#editor, shown = this.#drawn.pointer?.shown(document, selection);
    return [...this.#drawn.pointer?.marks(shown ?? this.shown, page, shown, look) ?? [], ...(selection ? this.#fingers.marks(selection, page, look) : [])];
  }

  // For CSS. Undefined: over no drawing.
  cursor(place: PagePoint): string | undefined { return this.#drawn.pointer?.cursor(this.#editor.document, this.#editor.selection, place); }

  // The chart that is selected, with the part of it that was clicked, if one was: `{ path, element }`, as core/chart/edit wants it.
  get chart(): ChartSelection | undefined {
    const { document, selection } = this.#editor;
    return this.#drawn.pointer?.chart(document, selection);
  }

  // Commands for buttons on that: `input.run(input.onChart((document, chart) => setLegend(document, chart, { position: 'right' })))`.
  onChart(command: ChartCommand<WordDocument>): Command<WordDocument, WordSelection> { return (document, selection) => this.#drawn.pointer?.onChart(document, selection, command); }

  // `(await input.drawings()).draw(tool)`: the next drag draws something new.
  async drawings(): Promise<DrawingPointer<WordDocument>> { return (await this.#drawn.load()).drawings; }
}

export const wordInput = (options: WordInputOptions): WordInput => new WordInput(options);
