// Calculates a workbook and keeps up with its edits. Results are here, never in the document: ask `value` for what a cell
// shows. Until something has changed that is what the file had.
//
//   const calculation = new Calculation(workbook);
//   await calculation.finish();                  // loads the functions that are used, and calculates
//   calculation.value(0, 4, 2);
//   calculation.update(editedWorkbook, ops);     // marks what the edit reaches
//   while (!calculation.calculate(10)) await …;  // works for some 10 ms at a time
//
// The order comes from the schedule. What only shows while calculating (OFFSET, a branch of IF that is not taken) is dealt
// with there: reading a cell that is still to be calculated throws, and the formula waits for that one. If all that is
// left waits for others, they are followed one by one; whoever comes back to where it began is a circle.
import type { Op } from '../../core/document/op.ts';
import { isRichText, plainText } from '../../core/text/text.ts';
import { CALCULATE_ARRAY, CALCULATE_CELL, cellMark } from '../cell-mark.ts';
import { formatAt } from '../format.ts';
import { type CellRange, MAX_COLUMNS, MAX_ROWS, WHOLE_SHEET } from '../grid.ts';
import type { Cell, CellValue, Scalar, Workbook } from '../model.ts';
import { parseRange } from '../refs.ts';
import type { Node } from './ast.ts';
import { LostValues, PENDING, type SheetValues } from './cells.ts';
import { type Changes, changesOf } from './changes.ts';
import { follow, iterate, type Steps } from './circles.ts';
import { compile, type Context } from './compile.ts';
import { Directory } from './directory.ts';
import { eachCell, Formulas } from './formulas.ts';
import { inputsOf } from './functions/index.ts';
import { eachUser, type Formula, Needs, precedentsOf } from './graph.ts';
import { type CellAddress, LastResults, type Moves, textOf } from './moves.ts';
import { crossing } from './operators.ts';
import { Programs } from './programs.ts';
import { rearranged } from './rearrange.ts';
import { Schedule } from './schedule.ts';
import { showIntersections } from './several.ts';
import { roundAsShown } from './shown.ts';
import type { At, Book, Definition } from './signature.ts';
import { type Area, areaSize, CALC, contains, intersect, isCell, isTooMuch, Lambda, Matrix, NUM, REF, Reference, type Result, roomFor, SPILL, VALUE, type Value } from './values.ts';
import { supposing, tableProgram, type WhatIfHost } from './whatif.ts';

export type { CellAddress } from './moves.ts';

// Thrown when a formula reads cells that are still to be calculated.
class NotYet {
  readonly area: Area;
  constructor(area: Area) {
    this.area = area;
  }
}

const LARGEST_SPILL = 2_000_000;
const MOST_REMEMBERED = 200_000;
const LATE = ['OFFSET', 'INDIRECT'];       // functions that find out where to look
const MOST_SPILLS = 20;                    // of one formula in one go: it may be chasing its own cells

export class Calculation implements Book, Context, WhatIfHost {
  workbook: Workbook;
  readonly circular = new Set<Formula>();  // they depend on themselves: 0, unless the workbook iterates
  // What is looked at: cells there get their values before the others. It is asked again and again, as somebody may scroll.
  sight: (() => readonly Area[]) | undefined;
  directory: Directory;                    // what sheets, names and tables there are. It is another one after an edit of those
  #schedule!: Schedule;
  #formulas: Formulas;
  readonly #programs = new Programs(this);
  readonly #remembered = new Map<string, { readonly version: number; readonly value: unknown }>();
  readonly #blocked = new Set<Formula>();  // #SPILL!
  readonly #spills = new Map<Formula, number>();
  #spread = false;                         // something was spilled into new cells
  readonly #typed = new Set<number>();     // cells that got a value of their own where one had been spilled
  readonly #changed = new Set<number>();
  #isSameElsewhere = false;                // names, tables and sheets are as they were when the programs were made
  #touched: CellAddress[] = [];            // edits from before everything was set up
  #last: LastResults | undefined;          // of before the workbook was rearranged, until everything is set up again
  #until = Infinity;                       // when to leave the rest of the work for later
  #slices = 0;                             // how often there was time to work
  #sights = 0;                             // how often what is looked at got its values before the rest had them
  #work: Generator<void, void> | undefined;
  #placed = false;                         // all formulas are there, but may still wait for their functions
  #built = false;
  #all: boolean;
  #peeking = false;                        // read old values instead of waiting

  // `all`: calculate every formula, though the file has results.
  constructor(workbook: Workbook, { all = false }: { readonly all?: boolean } = {}) {
    this.workbook = workbook;
    this.#formulas = this.#noFormulas();
    this.directory = this.#newDirectory();  // for `isForSeveral`, which may be asked before anything is calculated
    this.#all = all || workbook.calculation.fullOnLoad === true;
  }

  // ---- for whoever shows the workbook ----

  // What a cell holds: text without its formatting, the result of a formula, undefined if nothing. While calculating, the
  // value from before.
  value(sheet: number, row: number, column: number): Scalar | undefined {
    if (!this.#built) {
      const cell = this.workbook.sheets[sheet]?.grid.cell(row, column);
      return (cell?.value !== undefined && cell.formula === undefined && !cell.table ? undefined : this.#last?.value(sheet, row, column)) ?? plain(cell?.value);
    }
    return this.#formulas.value(sheet, row, column) ?? undefined;
  }

  // The range that the formula of this cell fills, or that this cell is filled with.
  filled(sheet: number, row: number, column: number): CellRange | undefined {
    const area = this.#built ? this.#formulas.at(sheet, row, column)?.area : this.#last?.areaAt(sheet, row, column);
    return area && !isCell(area) ? area : undefined;
  }

  get done(): boolean {
    return this.#built && !this.#work && !this.#schedule.size;
  }

  // Works until everything is calculated or the time is up, and says whether it is done. It ends earlier once, when what is looked at
  // has its values, so that these can be shown. As long as formulas need functions
  // that are not loaded nothing is calculated, and values stay as they are: ask `load` after this.
  calculate(milliseconds = Infinity): boolean {
    this.#work ??= this.#run();
    this.#slices++;
    this.#until = performance.now() + milliseconds;
    while (!this.#work.next().done) if (performance.now() >= this.#until) return false;
    this.#work = undefined;
    return true;
  }

  // Calculates to the end, loading the functions it needs, and lets others work every few milliseconds. `show` is called when what is
  // looked at (see `sight`) has its values and the rest does not.
  async finish(pause: () => Promise<unknown> = () => new Promise((resolve) => setTimeout(resolve)), show?: () => void): Promise<void> {
    let shown = this.#sights;
    do {
      while (!this.calculate(12)) {
        if (shown !== this.#sights) show?.();
        shown = this.#sights;
        await pause();
      }
    } while (await this.load());
  }

  // Loads the functions that formulas use and that are not there yet. Says whether there were any: then there may be more to
  // calculate, and what `evaluate` gave may be different now.
  async load(): Promise<boolean> {
    if (!this.#programs.missing.size) return false;
    const names = await this.#programs.load();
    const affected = [...this.#formulas].filter(({ program }) => program && names.some((name) => program.functions.has(name)));
    if (this.#built) this.#meanwhile(() => {
      for (const formula of affected) this.#formulas.relink(formula);
      return affected;
    });
    else for (const formula of affected) formula.program = undefined;
    this.#work = undefined;
    return true;
  }

  // The cells whose values changed since the last time this was asked.
  takeChanges(): CellAddress[] {
    const list = Array.from(this.#changed, cellOf);
    this.#changed.clear();
    return list;
  }

  // Every formula anew, but for those that would lose what the file says.
  recalculate(): void {
    if (!this.#built) this.#all = true;
    else for (const formula of this.#formulas) if (!formula.program!.foreign) this.#schedule.mark(formula);
    this.#work = undefined;
  }

  // The result of a formula that is in no cell: of a conditional format, a validation, a name. Its relative places are as
  // seen from `base`, and move with `at`.
  evaluate(text: string, at: At): Result;
  evaluate(text: string, at: CellAddress, base?: CellAddress): Value | Matrix;
  evaluate(text: string, at: CellAddress | At, base: CellAddress = at): Result {
    if ('book' in at) return this.#evaluateText(text, at, base);
    return this.#peek(text, at, base, (result) => {
      if (!(result instanceof Reference)) return result instanceof Lambda || (result instanceof Matrix && !result.size) ? CALC : result ?? null;
      const [area] = result.areas;
      return !area || result.areas.length > 1 ? VALUE : isCell(area) ? this.read(area.sheet, area.top, area.left) : this.matrix(area);
    }, NUM);
  }

  // Where that is what a formula calls 'A1:B2', 'Sheet1!A1', 'Total' or 'Table1[Price]'. Nowhere if it is not a place.
  areasOf(text: string, at: CellAddress): readonly Area[] {
    return this.#peek(text, at, at, (result) => (result instanceof Reference ? result.areas : []), []);
  }

  // What a part of the formula in this cell comes to: a place if `asPlace`, else its values. `array`: it computes with all
  // values of a range, see compile.ts.
  resultOf(part: Node, at: CellAddress, array: boolean, asPlace: boolean): Value | Matrix | Reference {
    const where: At = { book: this, sheet: at.sheet, row: at.row, column: at.column, array };
    return this.#peeked(() => {
      const result = compile(part, at, at.sheet, array, this).run(where);
      if (!(result instanceof Reference)) return result instanceof Lambda ? CALC : result ?? null;
      return asPlace ? result : array ? this.#matrixOf(result) : crossing(result, where);
    }, NUM);
  }

  #peek<T>(text: string, at: CellAddress, base: CellAddress, look: (result: Result) => T, tooMuch: T): T {
    return this.#peeked(() => look(this.#evaluateText(text, { book: this, ...at, array: true }, base)), tooMuch);
  }
  // Values that are still to be calculated are what they were before.
  #peeked<T>(look: () => T, tooMuch: T): T {
    if (!this.#built) this.calculate();
    this.#peeking = true;
    try {
      return look();
    } catch (problem) {
      if (isTooMuch(problem)) return tooMuch;
      throw problem;
    } finally {
      this.#peeking = false;
    }
  }

  #evaluateText(text: string, at: At, base: { readonly row: number; readonly column: number }): Result {
    return this.#programs.ofText(text, at.sheet, base).run(at);
  }

  // The cells and ranges that a formula looks at, and the formulas that look at a cell.
  precedents({ sheet, row, column }: CellAddress): Area[] {
    if (!this.#built) this.calculate();
    const formula = this.#formulas.at(sheet, row, column);
    return formula ? [...precedentsOf(formula)] : [];
  }
  dependents({ sheet, row, column }: CellAddress): CellAddress[] {
    if (!this.#built) this.calculate();
    return [...this.usersOf(sheet, row, column)].map((formula) => ({ sheet: formula.sheet, row: formula.row, column: formula.column }));
  }
  usersOf(sheet: number, row: number, column: number): Set<Formula> {
    const found = new Set<Formula>();
    this.#formulas.graph.direct(sheet, row, column, (formula) => void found.add(formula));
    this.#formulas.graph.ranges(sheet, row, column, (range) => eachUser(range.users, (formula) => void found.add(formula)));
    return found;
  }

  // ---- for the compiler and for functions ----

  get sheets(): readonly SheetValues[] {
    return this.#formulas.sheets;
  }
  get date1904(): boolean {
    return this.workbook.calculation.date1904 === true;
  }

  read(sheet: number, row: number, column: number): Value {
    const value = this.sheets[sheet]?.get(row, column);
    if (value !== PENDING) return value ?? null;
    if (this.#peeking) return this.value(sheet, row, column) ?? null;
    throw new NotYet({ sheet, top: row, left: column, bottom: row, right: column });
  }

  each(area: Area, visit: (value: Value, row: number, column: number) => boolean | void): void {
    this.sheets[area.sheet]?.each(area.top, area.left, area.bottom, area.right, (stored, row, column) => {
      if (stored === PENDING && !this.#peeking) throw new NotYet(area);
      const value = stored === PENDING ? this.value(area.sheet, row, column) ?? null : stored;
      return value === null ? undefined : visit(value, row, column);
    });
  }

  matrix(area: Area): Matrix {
    const values = this.sheets[area.sheet];
    const rest = values instanceof LostValues ? REF : null;
    const rows = area.bottom - area.top + 1, columns = area.right - area.left + 1;
    const height = Math.min(rows, Math.max(0, (values?.rows ?? 0) - area.top)), width = Math.min(columns, Math.max(0, (values?.columns ?? 0) - area.left));
    if (!height || !width) return new Matrix(rows, columns, [], 0, 0, rest);
    const list = roomFor(height, width, true).fill(rest);
    this.each(area, (value, row, column) => void (list[(row - area.top) * width + column - area.left] = value));
    return new Matrix(rows, columns, list, height, width, rest);
  }

  remember<T>(area: Area, what: string, make: () => T): T {
    // A look at values during calculation can see the previous answers of pending cells. A formula must wait for them.
    if (this.#peeking && this.#schedule.size) return make();
    const key = `${what}:${area.sheet}:${area.top}:${area.left}:${area.bottom}:${area.right}`;
    const version = this.sheets[area.sheet]?.version(area.left, area.right) ?? 0;
    const known = this.#remembered.get(key);
    if (known?.version === version) return known.value as T;
    if (this.#remembered.size >= MOST_REMEMBERED) this.#remembered.clear();
    const value = make();
    this.#remembered.set(key, { version, value });
    return value;
  }

  sheetIndex(name: string): number | undefined {
    return this.directory.sheetIndex(name);
  }
  // Spill detection needs the signature without queuing the implementation for calculation.
  readonly functionInputs: typeof inputsOf = inputsOf;
  findFunction(name: string): Definition | undefined {
    return this.#programs.find(name);
  }
  spill(sheet: number, row: number, column: number): Area | undefined {
    const formula = this.#formulas.in(sheet, row, column);
    return formula?.kind === 'cell' ? undefined : formula?.area;
  }
  formulaAt(sheet: number, row: number, column: number, as?: 'displayed'): string | undefined {
    const formula = this.#formulas.at(sheet, row, column);
    if (!formula || (formula.kind === 'spill' && formula !== this.#formulas.in(sheet, row, column))) return undefined;
    const text = textOf(formula, this.workbook);
    if (!as) return text;
    if (formula.kind === 'array') return `{=${text}}`;
    return '=' + (formula.kind === 'cell' ? showIntersections(text, sheet, this) : text);
  }
  hidden(sheet: number, row: number, filtered: boolean): boolean {
    const { grid, filter, tables = [] } = this.workbook.sheets[sheet] ?? {};
    if (grid?.row(row)?.hidden !== true) return false;
    // While a filter leaves out something, all rows of the sheet that are hidden count as hidden by it, also those beside it.
    return !filtered || [filter, ...tables.map((table) => table.filter)]
      .some((one) => Object.values(one?.columns ?? {}).some(({ type }) => type !== 'none'));
  }

  // ---- following edits ----

  // `workbook` is the document after `ops`.
  update(workbook: Workbook, ops: readonly Op[]): void {
    const before = this.workbook, changes = changesOf(before, workbook, ops), { touched, lines, places, layout } = changes;
    this.workbook = workbook;
    this.#work = undefined;
    if (changes.anew || (!this.#built && (lines || places))) this.#setAside(before, ops, changes);
    if (!this.#built) {
      this.#placed = false;
      this.#touched = [...this.#touched.flatMap((cell) => changes.moves.cell(cell) ?? []), ...touched];
      for (const cell of touched) if (workbook.sheets[cell.sheet]!.grid.cell(cell.row, cell.column)?.value !== undefined) this.#typed.add(keyOf(cell));
      return;
    }
    const { volatile } = this.#formulas, edited = lines ? touched : touched.filter((cell) => this.#isEdited(before, cell));
    if (!lines && !places && !layout && !volatile.size && !this.#blocked.size && edited.every((cell) => this.#isValue(cell))) {
      this.#schedule.newRound();           // nothing uses other cells than before
      for (const cell of edited) this.#edit(cell);
      return;
    }
    this.#meanwhile(() => {
      const list = lines || places ? this.#rearrange(changes) : [];
      for (const cell of edited) list.push(...this.#edit(cell));
      if (layout) this.#formulas.each((formula) => void (formula.program?.position && list.push(formula))); // a new one is in the list
      return [...list, ...volatile];
    });
  }

  // Everything will be set up anew when there is time. What is known already goes along.
  #setAside(before: Workbook, ops: readonly Op[], { hold, tables, names, moves }: Changes): void {
    if (this.#built) this.#last = new LastResults(this.#formulas, before, new Set([...this.circular, ...this.#blocked]));
    else if (!this.#last) this.#all = true; // the results that the file has are of other places
    this.#last?.add(ops, hold, tables);
    this.#isSameElsewhere = names && (this.#built || this.#isSameElsewhere);
    this.#built = this.#placed = false;
    this.#moveNotes(moves);
  }
  #moveNotes(moves: Moves): void {
    for (const cells of [this.#changed, this.#typed]) {
      const moved = Array.from(cells, (key) => moves.cell(cellOf(key)));
      cells.clear();
      for (const cell of moved) if (cell) cells.add(keyOf(cell));
    }
  }

  // Changes formulas while nothing is waiting for its turn. `change` gives those that have to be calculated.
  #meanwhile(change: () => Iterable<Formula>): void {
    const waiting = this.#schedule.suspend();
    this.#schedule.resume([...waiting, ...change()].filter((formula) => this.#formulas.has(formula)));
  }

  // Rows or columns came or went, or names and tables changed. See rearrange.ts.
  #rearrange({ lines, moves, touched, isBack, places, alike, hold }: Changes): Formula[] {
    const { sheets } = this.workbook, list: Formula[] = [];
    this.directory = this.#newDirectory(this.directory);
    this.#programs.dropNamed();
    this.#remembered.clear();
    const apart = new Set(lines ? touched.flatMap((cell) => {
      const from = moves.origin(cell);
      return (from && this.#formulas.in(from.sheet, from.row, from.column)) ?? [];
    }) : []);
    const { anew, calculate } = rearranged(this.#formulas, apart, {
      lines, isBack, places, hold: hold && alike,
      programOf: (formula, row, column) => {
        const text = formula.table ? undefined : sheets[formula.sheet]!.grid.cell(row, column)?.formula;
        return text === undefined ? undefined : this.#programs.after(formula.program!, text, { ...formula, row, column });
      },
    });
    const known = anew.map(({ sheet, row, column }) => this.#formulas.value(sheet, row, column));
    for (const formula of anew) this.#remove(formula); // what is blocked is tried again anyway
    if (lines) {
      const freed = this.#schedule.notes();
      for (const formula of this.#formulas.move(lines)) if (this.#formulas.has(formula)) this.#formulas.graph.add(formula);
      for (const cell of freed) {
        const now = moves.cell(cell);
        if (now) this.#schedule.touch(now.sheet, now.row, now.column);
      }
      this.#moveNotes(moves);
    }
    const put = (sheet: number, row: number, column: number, cell: Cell | undefined, value: Value | undefined): void => {
      this.sheets[sheet]!.set(row, column, value);
      if (cell?.formula !== undefined || cell?.table) list.push(this.#place(sheet, row, column, cell));
    };
    for (const [i, { sheet, row, column }] of anew.entries()) {
      const cell = moves.cell({ sheet, row, column });
      if (cell) put(sheet, cell.row, cell.column, sheets[sheet]!.grid.cell(cell.row, cell.column), known[i]);
    }
    for (const [first, last] of lines?.news() ?? []) {
      const { sheet, isRows } = lines!, range = isRows ? { ...WHOLE_SHEET, top: first, bottom: last } : { ...WHOLE_SHEET, left: first, right: last };
      for (const [row, column, cell] of sheets[sheet]!.grid.cells(range)) if (cell.value !== undefined || cell.formula !== undefined || cell.table) {
        put(sheet, row, column, cell, plain(cell.value));
        this.#schedule.touch(sheet, row, column);
      }
    }
    return [...list, ...calculate, ...this.circular, ...this.#blocked];
  }

  // Whether more than the format of a cell is another now.
  #isEdited(before: Workbook, { sheet, row, column }: CellAddress): boolean {
    const cell = this.workbook.sheets[sheet]!.grid.cell(row, column), old = before.sheets[sheet]!.grid.cell(row, column);
    return cell?.formula !== old?.formula || cell?.value !== old?.value || cell?.array !== old?.array || cell?.table !== old?.table;
  }
  // Whether there is a value and there was one, or nothing.
  #isValue({ sheet, row, column }: CellAddress): boolean {
    const cell = this.workbook.sheets[sheet]!.grid.cell(row, column);
    return cell?.formula === undefined && !cell?.table && !this.#formulas.at(sheet, row, column);
  }

  // Gives the formulas that have to be calculated for it.
  #edit({ sheet, row, column }: CellAddress): Formula[] {
    const list: Formula[] = [], cell = this.workbook.sheets[sheet]!.grid.cell(row, column), formula = this.#formulas.at(sheet, row, column);
    if (formula && formula === this.#formulas.in(sheet, row, column)) list.push(...this.#remove(formula));
    else if (formula) {                    // typed over what another formula spilled
      if (cell?.value === undefined && cell?.formula === undefined) return list;
      this.#formulas.free(sheet, row, column);
      this.#typed.add(keyOf({ sheet, row, column }));
      list.push(formula);
    }
    if (cell?.formula !== undefined || cell?.table) list.push(this.#place(sheet, row, column, cell));
    else this.sheets[sheet]!.set(row, column, plain(cell?.value));
    this.#schedule.touch(sheet, row, column);
    this.#noteChange(sheet, row, column);
    for (const other of this.#blocked) if (contains(other.several!.wanted!, sheet, row, column)) list.push(other);
    return list;
  }

  #place(sheet: number, row: number, column: number, cell: Cell): Formula {
    const formula = this.#formulas.place(sheet, row, column, cell);
    this.#formulas.link(formula);
    return formula;
  }

  // Gives those that may have room now for all their values.
  #remove(formula: Formula): readonly Formula[] {
    this.#formulas.unlink(formula);
    for (const set of [this.#blocked, this.circular]) set.delete(formula);
    eachCell(formula.area, (row, column) => this.#release(formula, row, column));
    const { area, sheet, row, column } = formula;
    this.#noteArea(area);
    this.#formulas.spread(formula, { sheet, top: row, left: column, bottom: row, right: column });
    return this.#blockedIn(area);
  }
  #blockedIn(area: Area): readonly Formula[] {
    return this.#blocked.size ? [...this.#blocked].filter(({ several }) => intersect(several!.wanted!, area)) : [];
  }

  // A cell that a formula no longer fills is empty again.
  #release(formula: Formula, row: number, column: number): void {
    const { sheet } = formula;
    if (this.#formulas.at(sheet, row, column) !== formula) return;
    this.#formulas.free(sheet, row, column);
    this.sheets[sheet]!.set(row, column, undefined);
    this.#schedule.touch(sheet, row, column);
  }

  #noteChange(sheet: number, row: number, column: number): void {
    this.#changed.add(keyOf({ sheet, row, column }));
  }
  #noteArea(area: Area): void {
    eachCell(area, (row, column) => this.#noteChange(area.sheet, row, column));
  }

  // ---- setting up ----

  #noFormulas(): Formulas {
    return new Formulas(this.workbook, (formula) => (formula.table ? tableProgram(formula, this) : this.#programs.of(textOf(formula, this.workbook), formula)));
  }

  #newDirectory(before?: Directory): Directory {
    return new Directory(this.workbook, (values) => this.#formulas.sheets.push(values) - 1, before);
  }

  *#placeAll(): Generator<void, void> {
    this.#formulas = this.#noFormulas();
    this.directory = this.#newDirectory();
    this.#schedule = new Schedule(this.#formulas.graph, (formula) => {
      this.circular.delete(formula);
      this.#formulas.hide(formula);
    });
    if (!this.#isSameElsewhere) this.#programs.clear();
    for (const known of [this.#remembered, this.#blocked, this.circular]) known.clear();
    let count = 0;
    for (const [index, { grid }] of this.workbook.sheets.entries()) {
      const values = this.sheets[index]!;
      for (const [row, column, cell] of grid.cells()) {
        if (cell.value !== undefined) values.set(row, column, plain(cell.value));
        if (cell.formula !== undefined || cell.table) {
          const formula = this.#formulas.place(index, row, column, cell);
          if (cell.extra && !this.#all && !this.#last) {
            const mark = cellMark(cell.extra);
            if (mark.includes(CALCULATE_ARRAY)) this.#schedule.onLoad(formula, false);
            else if (mark.includes(CALCULATE_CELL)) this.#schedule.onLoad(formula, formula.kind === 'array');
          }
        }
        if (++count % 2000 === 0) yield;
      }
    }
    // The file may say of a cell that a formula fills it, and something was typed there since.
    for (const { sheet, row, column } of Array.from(this.#typed, cellOf)) if (!this.#formulas.in(sheet, row, column)) this.#formulas.free(sheet, row, column);
    this.#placed = true;
  }

  *#build(): Generator<void, void> {
    const formulas = [...this.#formulas];
    let count = 0;
    for (const formula of formulas) {
      this.#formulas.compile(formula);
      if (++count % 500 === 0) yield;
    }
    if (this.#programs.missing.size) return;
    const unknown: Formula[] = [];
    for (const formula of formulas) {
      this.#formulas.link(formula);
      if (!this.#isKnown(formula)) unknown.push(formula);
      if (++count % 200 === 0) yield;
    }
    this.#built = this.#isSameElsewhere = true;
    for (const formula of unknown) {
      this.#schedule.mark(formula);
      if (++count % 2000 === 0) yield;
    }
    // A formula that is there has either what it had, or is marked, and with it those that use it.
    this.#schedule.newRound();
    for (const { sheet, row, column } of [...this.#touched, ...this.#last?.filled() ?? []]) {
      const formula = this.#formulas.at(sheet, row, column);
      if (!formula) this.#schedule.touch(sheet, row, column);
      else if (!this.#last) this.#schedule.mark(formula);
    }
    this.#schedule.refresh();
    this.#touched = [];
    this.#all = false;
    this.#last = undefined;
  }

  // Whether a formula has its result from before, or from the file.
  #isKnown(formula: Formula): boolean {
    const { sheet, row, column, kind, program } = formula, values = this.sheets[sheet]!;
    const mayKeep = !this.#all || program!.foreign;
    if (!this.#last) return mayKeep && !program!.volatile && values.get(row, column) !== undefined;
    const filled = kind === 'spill' ? this.#last.areaAt(sheet, row, column) : undefined;
    if (filled && filled.top === row && filled.left === column) {
      if (!this.#isFree(formula, filled)) return false;
      const saved = formula.area;          // what it filled when the file was saved
      this.#formulas.spread(formula, filled);
      eachCell(saved, (r, c) => {
        if (contains(filled, sheet, r, c) || this.#formulas.at(sheet, r, c) !== formula) return;
        this.#formulas.free(sheet, r, c);
        values.set(r, c, undefined);
      });
      eachCell(filled, (r, c) => this.#formulas.fill(formula, r, c));
    }
    eachCell(formula.area, (r, c) => {
      if (this.#formulas.at(sheet, r, c) === formula) values.set(r, c, this.#last!.value(sheet, r, c));
    });
    return mayKeep && this.#last.holdsFor(formula, this.workbook);
  }

  // ---- calculating ----

  *#run(): Generator<void, void> {
    if (!this.#placed) yield* this.#placeAll();
    if (!this.#built) yield* this.#build();
    if (this.#programs.missing.size) return;
    this.#spills.clear();
    for (let round = 1; ; round++) {
      yield* this.#inOrder();
      for (const left of this.#schedule.dirty()) { // those that wait for each other, also what is added to them meanwhile
        yield* follow(left, this.#steps);
        yield* this.#inOrder();
      }
      if (!this.#spread || round >= MOST_SPILLS) break;
      // OFFSET and INDIRECT may have looked at cells that got their values later: nobody knew that these would be filled.
      this.#spread = false;
      this.#meanwhile(() => [...this.#formulas.volatile].filter(({ program }) => LATE.some((name) => program!.functions.has(name))));
    }
    if (!this.circular.size || !this.workbook.calculation.iterate) return;
    for (const { sheet, row, column } of iterate(this.circular, this.workbook.calculation, this)) {
      this.#noteChange(sheet, row, column);
      yield;
    }
  }

  // Calculates what needs nothing that is still to be calculated, until there is no such formula.
  *#inOrder(): Generator<void, void> {
    yield* this.#inSight();
    let formula: Formula | undefined, slice = this.#slices;
    for (let count = 1; (formula = this.#schedule.next()); count++) {
      this.#try(formula);
      if (!this.#isDue(count)) continue;
      yield;
      if (slice !== this.#slices) yield* this.#inSight();
      slice = this.#slices;
    }
  }
  // Says whether the formula has its value now, or has to wait for others.
  #try(formula: Formula): boolean {
    const result = this.#calculate(formula);
    if (result instanceof Needs) this.#schedule.wait(formula, result.formulas);
    else this.#finish(formula, result);
    return !(result instanceof Needs);
  }

  // Calculates what is looked at, and what that takes.
  *#inSight(): Generator<void, void> {
    const found = new Set<Formula>();
    for (const { sheet, top, left, bottom, right } of this.sight?.() ?? []) this.sheets[sheet]?.each(top, left, bottom, right, (value, row, column) => {
      if (value === PENDING) found.add(this.#formulas.at(sheet, row, column)!);
    });
    if (!found.size) return;
    let count = 0;
    for (const formula of found) {
      if (formula.dirty && this.#try(formula)) found.delete(formula);
      if (this.#isDue(++count)) yield;
    }
    for (const formula of found) yield* follow(formula, this.#steps);
    this.#sights++;
    this.#until = 0;
  }

  #isDue(count: number): boolean {
    return count % 32 === 0 || performance.now() >= this.#until;
  }

  #calculate({ program, sheet, row, column, kind, several }: Formula): Result | Needs {
    try {
      const at: At = { book: this, sheet, row, column, array: kind !== 'cell', fixed: kind === 'array' ? several?.area : undefined };
      const result = program!.run(at);
      return kind === 'cell' && result instanceof Reference ? crossing(result, at) : result instanceof Reference ? this.#matrixOf(result) : result;
    } catch (problem) {
      if (problem instanceof NotYet) return new Needs(this.#unknownIn(problem.area));
      if (isTooMuch(problem)) return NUM;
      throw problem;
    }
  }
  #matrixOf({ areas }: Reference): Value | Matrix {
    return areas.length !== 1 ? VALUE : isCell(areas[0]!) ? this.read(areas[0]!.sheet, areas[0]!.top, areas[0]!.left) : this.matrix(areas[0]!);
  }

  #unknownIn({ sheet, top, left, bottom, right }: Area): Formula[] {
    const found = new Set<Formula>();
    this.sheets[sheet]!.each(top, left, bottom, right, (value, row, column) => {
      if (value === PENDING) found.add(this.#formulas.at(sheet, row, column)!);
    });
    return [...found];
  }

  readonly #steps: Steps = {
    calculate: (formula) => this.#calculate(formula),
    finish: (formula, result) => this.#finish(formula, result),
    finishCircular: (formula) => {
      this.#finish(formula, this.workbook.calculation.iterate ? (formula.several ? formula.several.previous[0] : formula.previous) ?? 0 : 0);
      this.circular.add(formula);
    },
    isDue: (count) => this.#isDue(count),
  };

  // ---- results into cells ----

  #finish(formula: Formula, result: Result): void {
    const { sheet, kind, row, column } = formula;
    const values = this.sheets[sheet]!;
    if (kind === 'spill') return this.#spill(formula, result);
    if (kind === 'cell') {
      const value = this.#shown(formula, single(result));
      values.set(row, column, value);
      this.#schedule.complete(formula);
      if (value !== formula.previous) this.#noteChange(sheet, row, column);
      formula.previous = undefined;
      return;
    }
    const value = this.#fitted(formula, result), firstOnly = this.#schedule.firstOnly(formula);
    eachCell(formula.area, (r, c) => {
      if (this.#formulas.at(sheet, r, c) !== formula) return;
      const kept = firstOnly && (r !== row || c !== column) ? this.#formulas.value(sheet, r, c) : undefined;
      values.set(r, c, kept ?? value(r, c));
    });
    this.#schedule.complete(formula);
    this.#noteArea(formula.area);
  }

  // The value for each cell that the formula fills.
  #fitted(formula: Formula, result: Result): (row: number, column: number) => Value {
    const { top, left } = formula.area;
    if (!(result instanceof Matrix) || formula.kind === 'cell') {
      const value = this.#shown(formula, single(result));
      return () => value;
    }
    return (row, column) => this.#shown(formula, result.spread(row - top, column - left));
  }

  #shown({ sheet, row, column }: Formula, value: Value): Value {
    if (value === null) return 0;
    if (typeof value !== 'number' || !this.workbook.calculation.precisionAsDisplayed) return value;
    return roundAsShown(value, formatAt(this.workbook, this.workbook.sheets[sheet]!, row, column).number);
  }

  #spill(formula: Formula, result: Result): void {
    const { sheet, row, column, area: old } = formula;
    const values = this.sheets[sheet]!;
    const matrix = result instanceof Matrix ? result : Matrix.column([single(result)]);
    let area: Area = { sheet, top: row, left: column, bottom: row + matrix.rows - 1, right: column + matrix.columns - 1 };
    let value = this.#fitted(formula, matrix);
    this.#blocked.delete(formula);
    formula.several!.wanted = undefined;
    if (matrix.size === 0) [area, value] = [{ ...area, bottom: row, right: column }, () => CALC];
    else if (area.bottom >= MAX_ROWS || area.right >= MAX_COLUMNS || areaSize(area) > LARGEST_SPILL || !this.#formulas.mayFill(formula, area) || !this.#isFree(formula, area)) {
      formula.several!.wanted = area;
      this.#blocked.add(formula);
      [area, value] = [{ ...area, bottom: row, right: column }, () => SPILL];
    }
    // Those who use the cells it had are told first, then the ones it no longer has are emptied and the new ones filled.
    this.#schedule.complete(formula);
    this.#schedule.newRound();
    this.#formulas.spread(formula, area);
    eachCell(old, (r, c) => {
      if (!contains(area, sheet, r, c)) this.#release(formula, r, c);
    });
    const spills = (this.#spills.get(formula) ?? 0) + 1;
    this.#spills.set(formula, spills);
    eachCell(formula.area, (r, c) => {
      values.set(r, c, value(r, c));
      if (contains(old, sheet, r, c)) return;
      this.#formulas.fill(formula, r, c);
      this.#spread = true;
      if (spills < MOST_SPILLS) this.#schedule.touch(sheet, r, c);
    });
    this.#noteArea(old);
    this.#noteArea(area);
    if ((old.bottom > area.bottom || old.right > area.right) && spills < MOST_SPILLS) for (const other of this.#blockedIn(old)) if (other !== formula) this.#schedule.mark(other);
  }

  // Whether there is nothing else where a formula wants to put its values. The values that the file had there are its own.
  #isFree(formula: Formula, area: Area): boolean {
    const { sheet, row, column } = formula;
    const { grid } = this.workbook.sheets[sheet]!;
    const cached = parseRange(grid.cell(row, column)?.array ?? '');
    for (const [r, c, cell] of grid.cells(area)) {
      if (r === row && c === column) continue;
      const mine = cached && contains({ sheet, ...cached }, sheet, r, c) && !this.#typed.has(keyOf({ sheet, row: r, column: c }));
      if (cell.formula !== undefined || cell.table || (cell.value !== undefined && !mine)) return false;
    }
    let free = true;
    if (!isCell(area)) eachCell(area, (r, c) => (free &&= (this.#formulas.at(sheet, r, c) ?? formula) === formula));
    return free;
  }

  // ---- for what-if tables ----

  suppose(target: CellAddress, inputs: readonly Area[], values: readonly Value[], at: CellAddress): Value {
    return supposing(inputs, this.#formulas.at(at.sheet, at.row, at.column), this, (given) => given(values, target.sheet, target.row, target.column));
  }
  formulaIn(sheet: number, row: number, column: number): Formula | undefined {
    return this.#formulas.at(sheet, row, column);
  }
  attempt(formula: Formula): Needs | ((row: number, column: number) => Value) {
    const result = this.#calculate(formula);
    return result instanceof Needs ? result : this.#fitted(formula, result);
  }
}

// ---- helpers ----

// A cell as one number.
const keyOf = ({ sheet, row, column }: CellAddress): number => (sheet * MAX_ROWS + row) * MAX_COLUMNS + column;
const cellOf = (key: number): CellAddress => {
  const line = Math.floor(key / MAX_COLUMNS);
  return { sheet: Math.floor(line / MAX_ROWS), row: line % MAX_ROWS, column: key % MAX_COLUMNS };
};

const plain = (value: CellValue | undefined): Scalar | undefined => (isRichText(value) ? plainText(value) : value);

function single(result: Result): Value {
  if (result instanceof Matrix) return result.size ? result.at(0, 0) : CALC;
  return result instanceof Lambda ? CALC : result instanceof Reference ? VALUE : result ?? null;
}
