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
// What is selected is text, or drawings (`isDrawn`), which have no caret. The commands of word/edit for buttons are for text:
// `input.run(onText((document, selection) => toggleText(document, selection, 'bold'), true))`.
import { EditorInput } from '../../core/text/edit/input/index.ts';
import type { DrawingPointer, GripLook } from '../../core/drawing/edit/pointer/index.ts';
import type { Editing } from '../../core/edit/editing.ts';
import type { Scene } from '../../core/paint/scene.ts';
import type { PagePoint } from '../../core/paint/stack.ts';
import { caret, type TextEdit } from '../../core/text/edit/index.ts';
import { guarded } from '../edit/guard.ts';
import type { WordDocument } from '../model.ts';
import { Drawn, wordCommands, type WordInputOptions } from './commands.ts';
import type { WordShown } from './pointer.ts';
import { isDrawn, keepsPlace, textAt, type WordSelection } from './selection.ts';

export type { WordInputOptions } from './commands.ts';
export { moveTo, placeOf, pointTo, selectedRects, sideOf, type Moved } from './moving.ts';
export { isDrawn, onText, textAt, type WordSelection } from './selection.ts';

export class WordInput extends EditorInput<WordDocument, WordSelection> {
  readonly #editor: Editing<WordDocument, WordSelection>;
  readonly #drawn: Drawn;

  constructor({ through, ...options }: WordInputOptions) {
    const drawn = new Drawn(options), keepPlace = keepsPlace(options.editor);
    super({
      ...options,
      changed: () => {
        keepPlace();
        options.changed?.();
      },
      through(document, selection, edit) {
        const free = guarded(document, selection, edit);
        if (free !== edit) options.refused?.();
        return !through || !free.ops.length || isDrawn(free.selection) ? free : through(document, textAt(selection), free as TextEdit);
      },
    }, wordCommands(options, drawn));
    this.#drawn = drawn;
    this.#editor = options.editor;
  }

  // What is to be laid out and painted: the document of the editor, but while a drawing is dragged as it would be then.
  get shown(): WordShown {
    const { document, selection = caret(['body'], 0) } = this.#editor;
    return this.#drawn.pointer?.shown(document, selection) ?? { document, selection };
  }

  // What is painted over a page around the drawings that are selected, which they are taken by.
  marks(page: number, look: GripLook = {}): Scene {
    const { document, selection } = this.#editor, shown = this.#drawn.pointer?.shown(document, selection);
    return this.#drawn.pointer?.marks(shown ?? this.shown, page, shown, look) ?? [];
  }

  // For CSS. Undefined: over no drawing.
  cursor(place: PagePoint): string | undefined { return this.#drawn.pointer?.cursor(this.#editor.document, this.#editor.selection, place); }

  // `(await input.drawings()).draw(tool)`: the next drag draws something new.
  async drawings(): Promise<DrawingPointer<WordDocument>> { return (await this.#drawn.load()).drawings; }
}

export const wordInput = (options: WordInputOptions): WordInput => new WordInput(options);
