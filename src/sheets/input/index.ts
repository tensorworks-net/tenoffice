// Working in a sheet that is shown in a browser: keys, typing into cells, the pointer and the clipboard, done by the commands of
// sheets/edit on the window of sheets/layout.
//
//   const input = sheetInput({
//     editor,                                                       // editWorkbook(workbook), with a selection
//     view: () => ({ window, environment }),                        // what is seen now
//     pointAt: (event) => [x, y],                                   // in points, from the corner of the window
//     context: { calculation, locale, fonts },
//     changed() { … input.editing … },                              // draw it again, also while a cell is being written
//   });
//   const stop = input.listen(element);
//
// While somebody writes in a cell, `input.editing` says what stands there and where the caret is, and nothing is in the workbook
// until Enter; it stays open if it is a formula that cannot be read (`readFormula` says why). The application shows it over the cell; `editing` of `paintWindow` leaves the old text out.
import { EditorInput } from '../../core/text/edit/input/index.ts';
import type { SheetSelection } from '../edit/selection.ts';
import type { Workbook } from '../model.ts';
import { sheetCommands, type Editing, type SheetInputOptions, type Writing } from './commands.ts';

export type { Editing, SheetInputOptions } from './commands.ts';
export { moveOn, moveTo, pointTo, selectLines, selectMore, type SheetView } from './moving.ts';

export class SheetInput extends EditorInput<Workbook, SheetSelection> {
  readonly #writing: Writing;

  constructor(options: SheetInputOptions) {
    const writing: Writing = { editing: undefined };
    super(options, sheetCommands(options, writing));
    this.#writing = writing;
  }

  get editing(): Editing | undefined { return this.#writing.editing; }
}

export const sheetInput = (options: SheetInputOptions): SheetInput => new SheetInput(options);
