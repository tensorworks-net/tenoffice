// Working in a sheet that is shown in a browser: keys, typing into cells, the pointer and the clipboard, done by the commands of
// sheets/edit on the window of sheets/layout.
//
//   const input = sheetInput({
//     editor,                                                       // editWorkbook<WorkbookSelection>(workbook), with a selection
//     view: () => ({ window, environment }),                        // what is seen now, of the sheet `input.sheet`
//     pointAt: (event) => [x, y],                                   // in points, from the corner of the window
//     context: { calculation, locale },
//     changed() { … input.shown, input.editing, input.marks(), input.cell … },  // draw it again, also while a cell is being written
//   });
//   const stop = input.listen(element);
//
// While somebody writes in a cell, `input.editing` says what stands there and where the caret is, and nothing is in the workbook
// until Enter; it stays open if it is a formula that cannot be read, and `editing.problem` says why. The application shows it over the cell;
// `editing` of `paintWindow` leaves that free. In a formula the arrows and the pointer pick references, on other sheets too:
// `input.show(index)` goes there. `input.places` are those it has, in the colors in which `marks` paints them.
//
// What is selected is cells (`areCells`), drawings (`isDrawn`) or text in one of them (`isText`; `input.caret` is the line that blinks
// there). Commands of sheets/edit for buttons are for cells: `onCells(command)`.
import type { ChartSelection } from '../../core/chart/edit/context.ts';
import type { EquationCommands } from '../../core/math/edit/insert.ts';
import type { ChartCommand } from '../../core/chart/edit/pointer/selected.ts';
import type { GripLook } from '../../core/drawing/edit/pointer/index.ts';
import type { Editing as Edited } from '../../core/edit/editing.ts';
import type { TextCaret } from '../../core/drawing/paint/text-places.ts';
import type { Scene } from '../../core/paint/scene.ts';
import { EditorInput, type Command } from '../../core/text/edit/input/index.ts';
import { select, selected, type SheetSelection } from '../edit/selection.ts';
import type { Workbook } from '../model.ts';
import type { Place } from '../refs.ts';
import { sheetCommands } from './commands.ts';
import type { SheetDrawings, SheetShown } from './drawings.ts';
import { endOf } from './moving.ts';
import type { Written } from './picking.ts';
import { paintPlaces, writtenPlaces, type WrittenPlace } from './places.ts';
import { areCells, isText, type WorkbookSelection } from './selection.ts';
import { SheetState, type Editing, type SheetInputOptions } from './state.ts';
import { writingIn, type Writing } from './writing.ts';

export type { ChartCommand } from '../../core/chart/edit/pointer/selected.ts';
export { moveOn, moveTo, pointTo, selectLines, selectMore, type SheetView } from './moving.ts';
export type { WrittenPlace } from './places.ts';
export { areCells, isDrawn, isText, sheetOf, type WorkbookSelection } from './selection.ts';
export type { Editing, SheetInputOptions } from './state.ts';

// A command on cells for a button: `input.run(onCells((workbook, selection) => …))`. While drawings are selected it does nothing.
export const onCells = (command: Command<Workbook, SheetSelection>): Command<Workbook, WorkbookSelection> =>
  (workbook, selection) => (areCells(selection) ? command(workbook, selection) : undefined);

export interface WorkbookShown {
  readonly document: Workbook;
  readonly selection: WorkbookSelection;
}

export class SheetInput extends EditorInput<Workbook, WorkbookSelection> implements EquationCommands<Workbook, WorkbookSelection> {
  readonly newEquation: EquationCommands<Workbook, WorkbookSelection>['newEquation']; // where nobody writes in a shape, in a text box of its own
  readonly onEquation: EquationCommands<Workbook, WorkbookSelection>['onEquation'];
  readonly #state: SheetState;
  readonly #options: SheetInputOptions;
  readonly #writing: Writing;
  readonly #cursor: ReturnType<typeof sheetCommands>['cursor'];

  constructor(options: SheetInputOptions, state = new SheetState(options)) {
    const writing = writingIn(options, state), begun = state.prepare(options.editor.document); // now, for the first click may be the first that happens here
    begun.catch(() => {});                 // and when somebody clicks it is tried again
    const commands = sheetCommands(options, state, writing, (command, join) => { state.prepare(options.editor.document).then(() => { this.run(command, join); }).catch(() => {}); });
    super({ ...options, changed: () => { state.settle(); options.changed?.(); } }, commands);
    this.#state = state;
    this.#options = options;
    this.#writing = writing;
    this.#cursor = commands.cursor;
    ({ newEquation: this.newEquation, onEquation: this.onEquation } = commands);
  }

  get #editor(): Edited<Workbook, WorkbookSelection> { return this.#options.editor; }

  // ---- what is to be seen ----

  // What is to be painted: the workbook of the editor, but while something is dragged as it would be then.
  get shown(): WorkbookShown {
    const { document, selection = select(0, 'A1') } = this.#editor;
    return this.#dragged ?? { document: this.#state.shown(document), selection };
  }
  get #dragged(): SheetShown | undefined { return this.#state.drawings?.shown(this.#editor.document, this.#drawn); }
  get #drawn() { const { selection } = this.#editor; return selection && !areCells(selection) ? selection : undefined; }

  // Which sheet: that of the selection, but for the one where references are picked.
  get sheet(): number { return this.#state.sheet(this.#editor.document, this.#editor.selection); }

  // The cell that is to be in sight: the active one, or the end that moves while cells are selected or picked.
  get cell(): Place | undefined {
    const { document, selection } = this.#editor, { editing, extended } = this.#state, picked = editing?.picked?.cells;
    if (!selection || !areCells(selection)) return undefined;
    if (picked && document.sheets[this.sheet] && picked.path[1] === this.sheet) return endOf(document, picked);
    return !editing && extended === selection ? endOf(document, selection) : selected(document, selection).active;
  }

  // Where somebody writes in a shape, in the window: to be drawn blinking, and the field to be put there. Undefined: in no shape.
  get caret(): TextCaret | undefined {
    const { document, selection } = this.shown;
    return isText(selection) ? this.#state.drawings?.caret(document, selection) : undefined;
  }

  // What is painted over the sheet, for `over` of `paintWindow`: around the drawings that are selected, which they are taken by, and
  // around the places that the formula names which is being written. For a finger also the knobs of the cells that are selected.
  marks(look: GripLook = {}): Scene {
    if (this.#drawn) return this.#state.drawings?.marks(this.#editor.document, this.#drawn, this.#dragged, look) ?? [];
    if (this.#state.editing) return paintPlaces(this.places, this.sheet, this.#options.view().window);
    const { document, selection } = this.shown;
    return this.#state.actions?.paintKnobs(this.#state.knobs(document, selection), this.#state.zoom) ?? [];
  }
  get places(): readonly WrittenPlace[] {
    return writtenPlaces(this.#editor.document, this.#editor.selection, this.#state, this.#options.context ?? {});
  }

  // For CSS. Undefined: nothing is there.
  cursor(event: MouseEvent): string | undefined { return this.#cursor(this.#editor.document, this.#editor.selection, event); }

  // ---- what is going on ----

  get editing(): Editing | undefined { return this.#state.editing; }

  // Puts something in the place of what is being written, or begins with it: from a line for formulas above the sheet, a list of functions.
  write({ text, from, to }: Written): void {
    this.run(onCells((_, selection) => this.#writing.write({ isNew: false, ...this.#state.editing, picked: undefined, text, from, to }, selection)));
  }

  // Enters what is being written, as a click on another cell does: before a button does something to the cells. False: it cannot be
  // entered, and stays open with its `problem`.
  finish(): boolean {
    if (this.#state.editing) this.run(onCells((document, selection) => this.#writing.enter(document, selection, (now) => now)));
    return !this.#state.editing;
  }

  // Leaves what is being written as it was before, as Escape does.
  cancel(): void { if (this.#state.editing) this.run(onCells((_, selection) => this.#writing.write(undefined, selection))); }

  // Another sheet, by its position: to work there, or to pick references for the formula that is being written.
  show(index: number): void { this.run((document, selection) => this.#writing.show(document, areCells(selection) ? selection : select(this.sheet, 'A1'), index)); }

  // The chart that is selected, with the part of it that was clicked, if one was: `{ path, element }`, as core/chart/edit wants it.
  get chart(): ChartSelection | undefined { return this.#state.drawings?.chart(this.#editor.document, this.#drawn); }
  // Commands for buttons on that: `input.run(input.onChart((document, chart) => setLegend(document, chart, { position: 'right' })))`.
  onChart(command: ChartCommand<Workbook>): Command<Workbook, WorkbookSelection> {
    return (document, selection) => (areCells(selection) ? undefined : this.#state.drawings?.onChart(document, selection, command));
  }

  // `(await input.drawings()).draw(tool)`: the next drag draws something new.
  async drawings(): Promise<SheetDrawings['pointer']> { return (await this.#state.load()).pointer; }
}

export const sheetInput = (options: SheetInputOptions): SheetInput => new SheetInput(options);
