// Working in a sheet that is shown in a browser: keys, typing into cells, the pointer and the clipboard, done by the commands of
// sheets/edit on the window of sheets/layout.
//
//   const input = sheetInput({
//     editor,                                                       // editWorkbook<WorkbookSelection>(workbook), with a selection
//     view: () => ({ window, environment }),                        // what is seen now
//     pointAt: (event) => [x, y],                                   // in points, from the corner of the window
//     context: { calculation, locale, fonts },
//     changed() { … input.shown, input.editing, input.marks() … },  // draw it again, also while a cell is being written
//   });
//   const stop = input.listen(element);
//
// While somebody writes in a cell, `input.editing` says what stands there and where the caret is, and nothing is in the workbook
// until Enter; it stays open if it is a formula that cannot be read (`readFormula` says why). The application shows it over the cell; `editing` of `paintWindow` leaves the old text out.
//
// What is selected is cells, or drawings (`isDrawn`). Commands of sheets/edit for buttons are for cells: `onCells(command)`.
import type { DrawingPointer, GripLook } from '../../core/drawing/edit/pointer/index.ts';
import type { Editor } from '../../core/edit/editor.ts';
import type { Scene } from '../../core/paint/scene.ts';
import { EditorInput, type Command } from '../../core/text/edit/input/index.ts';
import { select, type SheetSelection } from '../edit/selection.ts';
import type { Workbook } from '../model.ts';
import { sheetCommands, SheetState, type Editing, type SheetInputOptions } from './commands.ts';
import type { SheetShown } from './drawings.ts';
import { isDrawn, sheetOf, type WorkbookSelection } from './selection.ts';

export type { Editing, SheetInputOptions } from './commands.ts';
export { moveOn, moveTo, pointTo, selectLines, selectMore, type SheetView } from './moving.ts';
export { isDrawn, sheetOf, type WorkbookSelection } from './selection.ts';

// A command on cells for a button: `input.run(onCells((workbook, selection) => …))`. While drawings are selected it does nothing.
export const onCells = (command: Command<Workbook, SheetSelection>): Command<Workbook, WorkbookSelection> => (workbook, selection) => (isDrawn(selection) ? undefined : command(workbook, selection));

export interface WorkbookShown {
  readonly document: Workbook;
  readonly selection: WorkbookSelection;
}

export class SheetInput extends EditorInput<Workbook, WorkbookSelection> {
  readonly #state: SheetState;
  readonly #editor: Editor<Workbook, WorkbookSelection>;

  constructor(options: SheetInputOptions) {
    const state = new SheetState(options);
    super(options, sheetCommands(options, state));
    this.#state = state;
    this.#editor = options.editor;
  }

  get editing(): Editing | undefined { return this.#state.editing; }

  // What is to be painted: the workbook of the editor, but while a drawing is dragged as it would be then.
  get shown(): WorkbookShown {
    const { document, selection = select(0, 'A1') } = this.#editor;
    return this.#dragged ?? { document, selection };
  }
  get #dragged(): SheetShown | undefined { return this.#state.drawings?.shown(this.#editor.document, this.#drawn); }
  get #drawn() { const { selection } = this.#editor; return selection && isDrawn(selection) ? selection : undefined; }

  // What is painted around the drawings that are selected, which they are taken by: for `over` of `paintWindow`.
  marks(look: GripLook = {}): Scene { return (this.#drawn && this.#state.drawings?.marks(this.#editor.document, this.#drawn, this.#dragged, look)) ?? []; }

  // For CSS, at a point of the sheet (`toSheet` of sheets/layout). Undefined: over no drawing.
  cursor(at: readonly [x: number, y: number]): string | undefined {
    const { document, selection } = this.#editor;
    return this.#state.drawings?.cursor(document, selection ? sheetOf(selection) : 0, this.#drawn, at);
  }

  // `(await input.drawings()).draw(tool)`: the next drag draws something new.
  async drawings(): Promise<DrawingPointer<Workbook>> { return (await this.#state.load()).pointer as DrawingPointer<Workbook>; }
}

export const sheetInput = (options: SheetInputOptions): SheetInput => new SheetInput(options);
