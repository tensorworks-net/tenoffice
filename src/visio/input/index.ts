// Working on a drawing that is shown in a browser: keys, input methods, the pointer and the clipboard, all of it done by the commands
// of visio/edit on what visio/layout has laid out. An application only has to say which page it is and where:
//
//   const editor = editDrawing<ChartSelection>(drawing);
//   const input = chartInput({
//     editor,
//     page: () => ['pages', index],
//     environment: () => environment,
//     pointAt: (event) => [x, y],                                    // in points, from the top left of the page
//     at: () => middle, isSeen: (point) => …,                        // where what is pasted goes
//     changed() {
//       …                                   // paint `input.shown.drawing`, `input.marks()` over it, and a caret at `input.caret`
//       input.place(…);                     // where the caret is
//     },
//   });
//   const stop = input.listen(element);
//
// What is selected is text (`isText`) or shapes, or none of them: { shapes: [] }. What has to follow a change, other cells and the ways
// of lines, is added to each of them by `settled`. `input.pointer.tool` draws something new with the next drag.
import type { Editing } from '../../core/edit/editing.ts';
import type { GripLook } from '../../core/drawing/edit/pointer/index.ts';
import type { Scene } from '../../core/paint/scene.ts';
import { PIXELS_PER_POINT } from '../../core/paint/show.ts';
import { isCaret } from '../../core/text/edit/index.ts';
import { EditorInput, type EditorInputOptions } from '../../core/text/edit/input/index.ts';
import { settled } from '../edit/settle.ts';
import { caretAt, measuring, type Caret } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { chartCommands, type CommandOptions } from './commands.ts';
import { ChartPointer, type ChartShown, type PointerOptions } from './pointer.ts';
import { withRoom } from './room.ts';
import { isText, NOTHING, type ChartSelection } from './selection.ts';

export type { ChartTool, Held } from './drag.ts';
export type { ChartShown } from './pointer.ts';
export { isShapes, isText, NOTHING, onShapes, onText, ownerOf, shapesIn, type ChartCommand, type ChartEdit, type ChartSelection } from './selection.ts';
export { allTexts } from './text.ts';
export { pageOf as sizeOfPage, selectableOn, standingOn, type Standing } from './places.ts';

export interface ChartInputOptions extends EditorInputOptions<VisioDocument, ChartSelection>, Omit<PointerOptions, 'editor' | 'zoom'>, Omit<CommandOptions, 'text' | 'page' | 'environment'> {
  // A page that is to grow by itself has done so, for something was put beside it: all that is on it went so far to the right and down.
  readonly grown?: (dx: number, dy: number) => void;
  readonly zoom?: () => number;            // CSS pixels for a point: what shapes are taken by is as large at any. Default: 96 / 72
}

export class ChartInput extends EditorInput<VisioDocument, ChartSelection> {
  readonly pointer: ChartPointer;
  readonly #editor: Editing<VisioDocument, ChartSelection>;
  readonly #options: ChartInputOptions;
  #now: ChartShown | undefined;

  constructor(options: ChartInputOptions) {
    const { editor, through, changed, zoom = () => PIXELS_PER_POINT } = options, pointer = new ChartPointer({ ...options, zoom });
    super({
      ...options,
      changed: () => {
        editor.selection ??= NOTHING;      // what was selected is gone
        changed?.();
      },
      through: (drawing, selection, edit) => withRoom(options, drawing, settled(drawing, through?.(drawing, selection, edit) ?? edit, measuring(options.environment()))),
    }, chartCommands(options as CommandOptions, pointer));
    editor.selection ??= NOTHING;
    this.pointer = pointer;
    this.#editor = editor;
    this.#options = options;
  }

  // What is to be painted: the drawing of the editor, but while something is dragged as it would be then. The same object as long as
  // nothing has changed.
  get shown(): ChartShown {
    const { document, selection = NOTHING } = this.#editor, dragged = this.pointer.shown(document, selection);
    if (dragged) return dragged;
    return this.#now?.drawing === document && this.#now.selection === selection ? this.#now : (this.#now = { drawing: document, selection });
  }

  // What is painted over the page: the text that is selected, and what shapes are taken by.
  marks(look?: GripLook): Scene {
    const { document, selection } = this.#editor;
    return selection ? this.pointer.marks(document, selection, look) : [];
  }

  // Undefined: nobody is writing, or something is selected.
  get caret(): Caret | undefined {
    const { document, selection } = this.#editor;
    return selection && isText(selection) && isCaret(selection) ? caretAt(document, selection.focus, this.#options.environment()) : undefined;
  }
}

export const chartInput = (options: ChartInputOptions): ChartInput => new ChartInput(options);
