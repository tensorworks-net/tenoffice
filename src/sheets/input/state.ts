// What is going on in a sheet that is not in the workbook: what is being written, dragged and pointed at.
import { applyAll, type Op } from '../../core/document/op.ts';
import { PIXELS_PER_POINT } from '../../core/paint/show.ts';
import type { EditorInputOptions, Pointer } from '../../core/text/edit/input/index.ts';
import { select, type EditContext, type SheetSelection } from '../edit/selection.ts';
import type { SlicerProblem } from '../edit/slicers.ts';
import { geometryOf } from '../layout/geometry.ts';
import type { SheetHit } from '../layout/hit.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import type { SheetDrawings } from './drawings.ts';
import type { Knob } from './fingers.ts';
import type { SheetView } from './moving.ts';
import type { Written } from './picking.ts';
import { areCells, sheetOf, type WorkbookSelection } from './selection.ts';

export interface Editing extends Written {
  readonly isNew: boolean;                 // it began with typing over the cell, so that the arrows lead out of it
  readonly picked?: Picked;
  readonly sheet?: string;                 // the id of the sheet that is looked at for references, if it is not the one of the cell
  readonly problem?: Error;         // it was to be entered, and this is why it could not be, until something else is written
}

// The reference that was pointed at last: another takes its place until something is typed.
export interface Picked {
  readonly at: number;                     // in the text
  readonly end: number;
  readonly cells: SheetSelection;
}

export interface SheetInputOptions extends EditorInputOptions<Workbook, WorkbookSelection> {
  readonly view: () => SheetView;          // of the sheet `input.sheet`
  readonly pointAt: (event: MouseEvent) => readonly [x: number, y: number] | undefined;
  readonly context?: EditContext;
  // What the sheet cannot do by itself: open the menu of a filter or a list, follow a link, press a button that is drawn on it. True:
  // it was that. There is no pointer if it was a key.
  readonly hit?: (hit: SheetHit, pointer?: Pointer<WorkbookSelection>) => boolean | void;
  readonly refused?: (why: SlicerProblem) => void; // a click on a slicer changed nothing: the sheet is protected, say
  readonly scale?: () => number;           // CSS pixels for a point of the window: what drawings are taken by is as large at any. Default: 96 / 72
  readonly completes?: boolean;            // what is typed, by what stands in the column already. Default true
  readonly canWrite?: (selection: SheetSelection) => boolean; // asked when somebody begins to write in a cell. False: nothing is begun. Absent: always
  readonly check?: (document: Workbook, selection: SheetSelection) => string | undefined; // why the cell may not have what was written, with the workbook as it would be: it is `problem` then, and stays open
}

// A selection that is needed again later, when others have changed something: where it is then, or undefined if its sheet is gone.
export type Held = () => SheetSelection | undefined;

export type Actions = typeof import('./actions.ts');
export type SlicerCommands = typeof import('../edit/slicers.ts');

const hasDrawing = ({ sheets }: Workbook, isMeant: (item: SheetDrawing) => boolean): boolean => sheets.some(({ drawings }) => drawings?.some(isMeant));

export class SheetState {
  readonly #options: Pick<SheetInputOptions, 'editor' | 'view' | 'scale' | 'context'>;
  #loading: Promise<SheetDrawings> | undefined;
  #begun: Promise<void> | undefined;
  #tried: { readonly of: Workbook; readonly trying: SheetState['trying']; readonly shown: Workbook } | undefined;
  editing: Editing | undefined;
  drawings: SheetDrawings | undefined;     // loaded when there are some, or somebody wants to draw one
  slicers: SlicerCommands | undefined;     // loaded when there are some
  actions: Actions | undefined;            // loaded when somebody begins to work here
  trying: ((document: Workbook) => readonly Op[]) | undefined; // what comes of dragging if it ends here: the size of a column
  extends = false;                         // F8: the arrows select as with Shift
  adding: Held | undefined;                // Shift+F8: what stays selected beside what is selected next
  extended: SheetSelection | undefined;    // what was made larger last, for that end of it to be seen
  tabbed: { readonly column: number; readonly to: SheetSelection } | undefined; // where Tab began, for Enter goes back below that
  onlyValues = false;                      // Ctrl+Shift+V is on its way
  isFinger = false;                        // was the last thing that did something here

  constructor(options: Pick<SheetInputOptions, 'editor' | 'view' | 'scale' | 'context'>) { this.#options = options; }

  // CSS pixels for a point of the sheet.
  get zoom(): number {
    const { view, scale = () => PIXELS_PER_POINT } = this.#options;
    return view().window.zoom * scale();
  }

  load(): Promise<SheetDrawings> {
    const { editor, view, context } = this.#options;
    return (this.#loading ??= import('./drawings.ts').then(({ SheetDrawings }) =>
      (this.drawings = new SheetDrawings({ editor, view, zoom: () => this.zoom, slicers: () => this.slicers, ...(context && { context }) }))).catch((problem: unknown) => {
      this.#loading = undefined;           // without a network the next time tries again
      throw problem;
    }));
  }

  // By which a finger takes what is selected further. They are there once one has touched it.
  knobs(document: Workbook, selection: WorkbookSelection | undefined): readonly Knob[] {
    if (!this.isFinger || !this.actions || this.editing || !selection || !areCells(selection)) return [];
    return this.actions.knobsOf(document, selection, this.#options.view().window);
  }

  begin(): Promise<void> {
    return this.#begun ??= this.actions ? Promise.resolve() : import('./actions.ts').then((all) => { this.actions = all; }).catch((problem: unknown) => {
      this.#begun = undefined;
      throw problem;
    });
  }

  // What the pointer needs in this workbook. Without the drawings, should they not come, there are still the cells.
  isReady(workbook: Workbook): boolean {
    return this.actions !== undefined && (this.drawings !== undefined || !hasDrawing(workbook, () => true)) &&
      (this.slicers !== undefined || !hasDrawing(workbook, ({ slicer }) => slicer !== undefined));
  }
  async prepare(workbook: Workbook): Promise<void> {
    const drawings = hasDrawing(workbook, () => true) && this.load().catch(() => {});
    const slicers = !this.slicers && hasDrawing(workbook, ({ slicer }) => slicer !== undefined) &&
      import('../edit/slicers.ts').then((all) => { this.slicers = all; }, () => {});
    await this.begin();
    await drawings;
    await slicers;
  }

  hold(selection: SheetSelection): Held {
    const { editor } = this.#options, { document } = editor, kept = editor.keep(selection);
    return () => {
      const now = editor.document === document ? selection : editor.restore(kept);
      return now && areCells(now) ? now : undefined;
    };
  }

  // Somebody else may have deleted the sheet in which this one worked, and what was being written there with it. Then it goes on in
  // the first that is to be seen.
  settle(): void {
    const { editor } = this.#options, { sheets } = editor.document;
    if (editor.selection || !sheets.length) return;
    this.editing = this.trying = undefined;
    editor.selection = select(Math.max(0, sheets.findIndex(({ state = 'visible' }) => state === 'visible')), 'A1');
  }

  // Which sheet is looked at.
  sheet({ sheets }: Workbook, selection: WorkbookSelection | undefined): number {
    const id = this.editing?.sheet, other = id === undefined ? -1 : sheets.findIndex((sheet) => sheet.id === id);
    return other >= 0 ? other : selection ? sheetOf(selection) : 0;
  }

  // The workbook as it would be if what is dragged was let go of here.
  shown(document: Workbook): Workbook {
    const { trying } = this;
    if (!trying) return document;
    if (this.#tried?.of !== document || this.#tried.trying !== trying) this.#tried = { of: document, trying, shown: applyAll(document, trying(document)) };
    return this.#tried.shown;
  }

  // For what goes by the sheet of the cell, also while another is looked at.
  viewOf(document: Workbook, index: number): SheetView {
    const { window, environment } = this.#options.view();
    if (this.editing?.sheet === undefined) return { window, environment };
    return { environment, window: { ...window, geometry: geometryOf(document, document.sheets[index]!, environment.fonts) } };
  }
}
