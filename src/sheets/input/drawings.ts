// What keys and the pointer do to the drawings on a sheet, by the commands of core/drawing/edit, which `editDrawings` shows them to as
// plain drawings with frames. This is loaded when there are drawings.
import type { ChartSelection } from '../../core/chart/edit/context.ts';
import type { PartEditing } from '../../core/chart/edit/pointer/index.ts';
import { applyAll, chain, samePath, type Edit, type Path } from '../../core/document/op.ts';
import { drawingsIn, nextDrawing } from '../../core/drawing/edit/keys.ts';
import { insertPicture } from '../../core/drawing/edit/insert.ts';
import { remove } from '../../core/drawing/edit/lists.ts';
import { pictureFrom } from '../../core/drawing/edit/media.ts';
import { drawingAt as drawingOf, isLocked, type DrawingSelection } from '../../core/drawing/edit/places.ts';
import { DrawingPointer, paintGrips, type DrawingPress, type Grip, type GripLook } from '../../core/drawing/edit/pointer/index.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { pressDrawings, turnDrawings } from '../../core/drawing/edit/press.ts';
import { boundsOf, type Point } from '../../core/drawing/edit/transform.ts';
import type { Drawing, Frame } from '../../core/drawing/model.ts';
import type { TextCaret } from '../../core/drawing/paint/text-places.ts';
import { bringDrawings, type DrawingClip } from '../../core/edit/clipboard.ts';
import { union } from '../../core/paint/bounds.ts';
import type { Scene } from '../../core/paint/scene.ts';
import type { Clipboard, KeyPress, Pointer, Press, Typing } from '../../core/text/edit/input/index.ts';
import type { TextEdit, TextSelection } from '../../core/text/edit/index.ts';
import { copyDrawings } from '../edit/clipboard/drawings.ts';
import { editDrawings, insertDrawings } from '../edit/drawings.ts';
import { selected, type SheetSelection } from '../edit/selection.ts';
import { frameOfDrawing } from '../layout/anchors.ts';
import { withCells } from '../layout/chart-data.ts';
import { cellsFor, chartEnvironmentFor } from '../layout/drawings.ts';
import { cellRect, geometryOf } from '../layout/geometry.ts';
import { drawingAt } from '../layout/hit.ts';
import { paneAt, toWindow } from '../layout/panes.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import type { Place } from '../refs.ts';
import type { SheetView } from './moving.ts';
import { isText, sheetOf, type WorkbookSelection } from './selection.ts';
import { placed, shapeOf, ShapeText } from './shape-text.ts';

type DrawingEdit = Edit<DrawingSelection>;
type Page = Workbook & { readonly drawings: readonly Drawing[] };
const NONE: DrawingSelection = { drawings: [] }, LIST: Path = ['drawings'], ASIDE = 12; // points that a copy is beside what it is of

type Drawn = Exclude<WorkbookSelection, SheetSelection>;
type Touch = Pointer<unknown>['touch'];
type DrawnPress = DrawingPress & { readonly clicks: number; readonly touch?: Touch };
type Pair = readonly [Point, Point];
export type ChartCommand = (document: Workbook, chart: ChartSelection) => Edit<ChartSelection> | undefined;
const BLUE = [38, 110, 230, 1] as const, FINGER = 1.6; // times as large is what a finger takes drawings by

const drawnIn = (selection: Drawn | undefined): DrawingSelection => (!selection ? NONE : isText(selection) ? shapeOf(selection) : selection);

export interface DrawnOptions {
  readonly view: () => SheetView;
  readonly zoom: () => number;             // CSS pixels for a point
  readonly editor: { readonly document: Workbook; keep(selection: WorkbookSelection): unknown; restore(kept: unknown): WorkbookSelection | undefined };
}

export interface SheetShown {
  readonly document: Workbook;
  readonly selection: Drawn;
}

interface Copied {
  readonly clip: DrawingClip;
  readonly sheet: number;
  readonly items: readonly SheetDrawing[];
  readonly frames: readonly Frame[];
}

export class SheetDrawings {
  readonly #options: DrawnOptions;
  readonly text: ShapeText;                // what is done in a shape that somebody writes in
  readonly pointer: DrawingPointer<Page>;  // for tools that draw something new, and to edit the points of a shape or the crop of a picture
  #index = 0;                              // the sheet that this is about
  #down: { readonly does: 'write'; readonly from: unknown } | { readonly does: 'drag'; readonly opens: boolean } | undefined; // while the button is. `opens`: a click goes into the text
  #charts: Promise<typeof import('./charts.ts') | void> | undefined;
  #partEditing: typeof PartEditing | undefined; // loaded when a chart is selected
  #parts: PartEditing | undefined;         // of the chart that is
  #isFinger = false;                       // was the last thing that did something here
  #copied: Copied | undefined;
  #last: { readonly of: readonly unknown[]; readonly shown: SheetShown | undefined } | undefined;

  constructor(options: DrawnOptions) {
    const { view, zoom } = this.#options = options;
    this.text = new ShapeText(view);
    this.pointer = new DrawingPointer<Page>({
      hit: (page, at) => this.#hit(page, at),
      list: () => LIST,
      options: () => { const { presets } = view().environment; return presets ? { presets } : {}; },
      tolerance: () => (this.#isFinger ? 12 : 5) / zoom(),
    });
  }

  #view(): SheetView { return this.#options.view(); }
  #zoom(): number { return this.#options.zoom(); }

  // From the outermost group to what is hit in it.
  #hit(page: Workbook, [x, y]: Point): Path[] {
    const { window: { geometry }, environment } = this.#view(), { item, hits = [] } = drawingAt(page, this.#index, geometry, x, y, environment, 3 / this.#zoom()) ?? {};
    if (!item) return [];
    let path: Path = [...LIST, page.sheets[this.#index]!.drawings!.indexOf(item)];
    return hits.map(({ drawing }, i) => {
      const { drawing: group } = hits[i - 1] ?? {};
      return (path = group?.type === 'group' ? [...path, 'children', group.children.indexOf(drawing)] : path);
    });
  }

  // Undefined: the command knows nothing to do.
  #edit(document: Workbook, selection: DrawingSelection, command: (page: Page, selection: DrawingSelection) => DrawingEdit | undefined): DrawingEdit | undefined {
    if (!document.sheets[this.#index]) return undefined; // somebody has removed it
    let isKnown = false;
    const edit = editDrawings(document, this.#index, selection, this.#view().environment.fonts, (page, own) => {
      const made = command(page, own);
      isKnown = made !== undefined;
      return made ?? { ops: [], selection: own };
    });
    return isKnown ? edit : undefined;
  }
  #on(selection: DrawingSelection): this {
    if (selection.drawings.length) this.#index = sheetOf(selection);
    return this;
  }

  // ---- charts ----

  // The chart that is all that is selected, or in which somebody writes, with the part of it that is.
  chart(document: Workbook, selection: Drawn | undefined): ChartSelection | undefined {
    const { drawings: [only, ...more] } = drawnIn(selection);
    if (!only || more.length || drawingOf(document, only.path)?.type !== 'chart') return undefined;
    return this.#partsOf(document, selection)?.within(document, drawnIn(selection)) ?? { path: only.path };
  }
  onChart(document: Workbook, selection: Drawn, command: ChartCommand): Edit<Drawn> | undefined {
    const chart = this.chart(document, selection), edit = chart && command(document, chart);
    if (!edit) return undefined;
    this.#parts?.select(applyAll(document, edit.ops), edit.selection);
    return { ops: edit.ops, selection: { ...selection } };
  }

  // Its parts can be chosen as long as it is selected, unless something else is edited.
  #partsOf(document: Workbook, selection: Drawn | undefined): PartEditing | undefined {
    const { pointer } = this, { drawings: [only, ...more] } = drawnIn(selection), isChart = only !== undefined && !more.length && drawingOf(document, only.path)?.type === 'chart';
    if (isChart && !pointer.mode && this.#partEditing) pointer.edit(this.#parts = this.#newParts(this.#partEditing));
    else if (isChart) void this.loadCharts();
    else if (this.#parts) {
      if (pointer.mode === this.#parts) pointer.edit(undefined);
      this.#parts = undefined;
    }
    return pointer.mode === this.#parts ? this.#parts : undefined;
  }
  loadCharts(): Promise<unknown> {
    return (this.#charts ??= import('./charts.ts').then(({ PartEditing }) => { this.#partEditing = PartEditing; }).catch(() => { this.#charts = undefined; }));
  }
  #newParts(Parts: typeof PartEditing): PartEditing {
    const { editor, view } = this.#options;
    return new Parts(() => chartEnvironmentFor(editor.document, view().environment), (chart) => withCells(chart, cellsFor(editor.document, this.#index, undefined, view().environment)));
  }

  // Whether the selected part of a chart is at a point, and has a text to write in.
  #isOnWritten(document: Workbook, selection: Drawn | undefined, at: Point): boolean {
    const parts = this.#partsOf(document, selection), [own] = drawnIn(selection).drawings, found = parts && own && placed(document, own.path, this.#view().environment);
    return found !== undefined && parts!.isOnText({ path: own!.path, ...found }, this.#gripAt(document, drawnIn(selection), at));
  }

  // ---- keys ----

  // Into the text of what is selected: of a shape, or of the title or label that is chosen in a chart, all of which is selected then.
  // `at`: where the pointer is.
  open(document: Workbook, selection: Drawn, at?: Point, clicks = 1): TextEdit | undefined {
    const parts = this.#partsOf(document, selection), own = drawnIn(selection), found = parts && placed(document, own.drawings[0]!.path, this.#view().environment);
    if (!found) return this.text.open(document, own, at, clicks);
    const opened = parts!.open(document, own, found.frame);
    return opened && chain<Workbook, TextSelection>(document, opened.selection, () => opened, (now, selection) =>
      ({ ops: [], selection: (at && this.text.placeAt(now, selection.focus.path, at, clicks)) ?? selection }));
  }

  // While a drawing is selected typing goes on behind what is written in it, or takes the place of the title that is chosen.
  type(document: Workbook, selection: Drawn, typing: Typing): Edit<Drawn> | undefined {
    if (isText(selection)) return this.text.type(document, selection, typing);
    const opened = typing.text ? this.open(document, selection) : undefined;
    return opened && chain<Workbook, TextSelection>(document, opened.selection, () => opened, (now, selection) => this.text.write(now, selection, typing.text));
  }

  first(document: Workbook, index: number): DrawingSelection | undefined {
    this.#index = index;
    return this.#edit(document, NONE, (page) => { const selection = nextDrawing(page, undefined, drawingsIn(page, LIST)); return selection && { ops: [], selection }; })?.selection;
  }

  press(document: Workbook, selection: DrawingSelection, press: Press): DrawingEdit | undefined {
    const parts = this.#partsOf(document, selection), found = parts && placed(document, selection.drawings[0]!.path, this.#view().environment);
    const inChart = found && parts!.press(document, selection, press, found.frame);
    if (inChart) return inChart;
    return this.#on(selection).#edit(document, selection, (page, own) => {
      if (press.does === 'delete') return remove(page, own);
      if (press.does === 'all') return { ops: [], selection: { drawings: drawingsIn(page, LIST).map((path) => ({ path })) } };
      return pressDrawings(page, own, press.does === 'drawings' ? { does: 'tab', back: false } : press);
    });
  }

  remove(document: Workbook, selection: DrawingSelection): DrawingEdit | undefined { return this.#on(selection).#edit(document, selection, remove); }

  // What Enter does first, with a tool that goes from click to click.
  finish(document: Workbook, index: number, selection: Drawn | undefined): DrawingEdit | undefined {
    this.#index = index;
    return this.pointer.tool && this.#edit(document, drawnIn(selection), (page, own) => this.pointer.finish(page, own));
  }

  // What Escape does first. False: nothing is being dragged, drawn or edited.
  cancel(): boolean {
    const { pointer } = this, { mode } = pointer, isParts = mode !== undefined && mode === this.#parts;
    if (isParts) pointer.edit(undefined);  // there is nothing in that to be called off
    const isCalledOff = pointer.cancel();
    if (isParts) pointer.edit(mode);
    return isCalledOff;
  }
  // Something else has come between: what was being dragged stays where it was. The tool, or what is edited, remains.
  leave(): boolean {
    this.#down = undefined;
    return this.pointer.isBusy && this.pointer.cancel();
  }

  turn(document: Workbook, selection: DrawingSelection, event: KeyPress): DrawingEdit | undefined { return this.#on(selection).#edit(document, selection, (page, own) => turnDrawings(page, own, event)); }

  // ---- the pointer ----

  // `at` is on the sheet. Undefined: it is about the cells.
  point(document: Workbook, index: number, selection: Drawn | undefined, press: DrawnPress): Edit<Drawn> | undefined {
    const { at, phase, clicks } = press, { editor } = this.#options, down = this.#down;
    this.#index = index;
    this.#last = undefined;
    if (phase === 'down') {
      this.#isFinger = press.touch !== undefined;
      return this.#pressed(document, selection, press);
    }
    if (phase === 'up') this.#down = undefined;
    if (down?.does === 'write') { // on to the letter that the pointer is over
      const from = phase === 'drag' ? editor.restore(down.from) : undefined, next = from && isText(from) ? this.text.placeAt(document, from.focus.path, at, clicks, from) : undefined;
      return next && { ops: [], selection: next };
    }
    const { tool } = this.pointer, isMoved = this.#dragged(document, selection) !== undefined, edit = this.#onDrawings(document, selection, press);
    if (phase === 'drag' || !edit) return edit;
    if (down?.opens && !isMoved && !edit.ops.length && !isText(edit.selection)) return this.open(document, edit.selection, at, clicks) ?? edit;
    const [made] = tool && edit.ops.length && !isText(edit.selection) ? edit.selection.drawings : [];
    return made ? this.#opened(document, edit, made.path) : edit;
  }

  #pressed(document: Workbook, selection: Drawn | undefined, press: DrawnPress): Edit<Drawn> | undefined {
    const { at, event, clicks, touch } = press, { editor } = this.#options, own = drawnIn(selection), parts = this.#partsOf(document, selection);
    const isBusy = this.pointer.tool !== undefined || (this.pointer.mode !== undefined && !parts), isOnPart = !isBusy && this.#isOnWritten(document, selection, at);
    const [path, on] = isBusy || (this.#gripAt(document, own, at) && !(isOnPart && selection && isText(selection))) ? [] : this.#under(document, at), adds = event.ctrlKey || event.metaKey || event.shiftKey;
    const isAlone = path !== undefined && own.drawings.length === 1 && samePath(own.drawings[0]!.path, path), old = selection && isText(selection) && isAlone ? selection : undefined;
    const drawing = path && drawingOf(document, path), isLetters = on === 'text' && drawing?.type === 'shape' && drawing.textBox === true;
    let edit: Edit<Drawn> | undefined;
    if (old) {
      const next = this.text.placeAt(document, old.focus.path, at, clicks, event.shiftKey ? old : undefined);
      edit = next && { ops: [], selection: next };
    } else if (path && !adds && ((isLetters && (!touch || isAlone)) || (clicks === 2 && isAlone && touch !== 'hold'))) edit = this.text.open(document, { drawings: [{ path }] }, at, clicks);
    if (edit) {
      this.#down = { does: 'write', from: editor.keep(old && event.shiftKey ? old : edit.selection) };
      return edit;
    }
    this.#down = { does: 'drag', opens: !adds && touch !== 'hold' && (isOnPart || (isAlone && on === 'text')) };
    return this.#onDrawings(document, selection, press);
  }

  // Who takes the shape by its grips goes on writing in it.
  #onDrawings(document: Workbook, selection: Drawn | undefined, press: DrawnPress): Edit<Drawn> | undefined {
    const own = drawnIn(selection), isGrip = press.phase !== 'down' || this.#gripAt(document, own, press.at), edit = this.#edit(document, own, (page, own) => this.pointer.point(page, own, press));
    if (!edit) this.#down = undefined;
    return edit && selection && isText(selection) && isGrip ? { ops: edit.ops, selection: { ...selection } } : edit;
  }

  // In a text box that has just been drawn one goes on to write.
  #opened(document: Workbook, edit: Edit<Drawn>, path: Path): Edit<Drawn> {
    return chain<Workbook, Drawn>(document, edit.selection, () => edit, (now, selection) => {
      const drawing = drawingOf(now, path);
      return (drawing?.type === 'shape' && drawing.textBox ? this.text.open(now, { drawings: [{ path }] }) : undefined) ?? { ops: [], selection };
    });
  }

  // The innermost drawing at a point, and what of it is there.
  #under(document: Workbook, [x, y]: Point): readonly [path?: Path, on?: 'line' | 'fill' | 'text'] {
    const { environment, window: { geometry } } = this.#view(), path = this.#hit(document, [x, y]).at(-1);
    return path ? [['sheets', this.#index, 'drawings', path[1]!, 'drawing', ...path.slice(2)], drawingAt(document, this.#index, geometry, x, y, environment, 3 / this.#zoom())?.hits?.at(-1)?.on] : [];
  }
  #gripAt(document: Workbook, own: DrawingSelection, at: Point): Grip | undefined {
    let grip: Grip | undefined;
    this.#edit(document, own, (page, own) => { grip = this.pointer.gripAt(page, own, at); return undefined; });
    return grip;
  }
  #dragged(document: Workbook, selection: Drawn | undefined): DrawingEdit | undefined {
    return this.#edit(document, drawnIn(selection), (page, own) => this.pointer.dragged(page, own)?.edit);
  }

  // What is selected goes along with a finger, and so does what it can be taken by. All else scrolls, also the text that one writes in.
  grabs(document: Workbook, index: number, selection: Drawn | undefined, at: Point): boolean {
    const own = drawnIn(selection);
    this.#index = index;
    this.#isFinger = true;
    this.#partsOf(document, selection);
    if (this.pointer.tool || this.#gripAt(document, own, at)) return true;
    const [path] = selection && !isText(selection) ? this.#under(document, at) : [], mine = path && own.drawings.find((one) => one.path.every((key, i) => key === path[i]));
    const drawing = mine && drawingOf(document, mine.path);
    return drawing !== undefined && !isLocked(drawing, 'move');
  }

  // By two fingers what is selected is turned and made larger or smaller.
  pinch(document: Workbook, selection: Drawn, phase: DrawingPress['phase'], from: Pair, to: Pair): DrawingEdit | undefined {
    this.#last = undefined;
    return this.#on(drawnIn(selection)).#edit(document, drawnIn(selection), (page, own) => this.pointer.pinch(page, own, phase, from, to));
  }

  // As it would be if what is dragged were let go of now.
  shown(document: Workbook, selection: Drawn | undefined): SheetShown | undefined {
    if (this.#down?.does !== 'drag' && !this.pointer.isBusy && !this.pointer.tool) return undefined;
    const of = [document, selection];
    if (!this.#last || this.#last.of.some((one, i) => one !== of[i])) {
      const edit = this.#dragged(document, selection);
      this.#last = { of, shown: edit && { document: applyAll(document, edit.ops), selection: selection && isText(selection) ? selection : edit.selection } };
    }
    return this.#last.shown;
  }

  // What is to be drawn over the sheet. `dragged`: where they would be.
  marks(document: Workbook, selection: Drawn, dragged: SheetShown | undefined, { color = BLUE, ...look }: GripLook): Scene {
    this.#partsOf(document, selection);
    const how = { zoom: this.#zoom(), color, ...(this.#isFinger && { size: FINGER }), ...look }, now = dragged ?? { document, selection }, letters = isText(now.selection) ? this.text.marks(now.document, now.selection, color) : [];
    let grips: Scene = [];
    this.#edit(document, drawnIn(selection), (page, own) => {
      const moved = this.pointer.dragged(page, own);
      if (!moved) grips = paintGrips(this.pointer.grips(page, own), undefined, how);
      if (moved && dragged) this.#edit(dragged.document, drawnIn(dragged.selection), (page, own) => { grips = paintGrips(this.pointer.grips(page, own), moved, how); return undefined; });
      return undefined;
    });
    return [...letters, ...grips];
  }

  // Where somebody writes, in the window.
  caret(document: Workbook, selection: TextSelection): TextCaret | undefined {
    const caret = this.text.caret(document, selection), { window } = this.#view(), { panes, zoom } = window;
    if (!caret) return undefined;
    const pane = panes.find((pane) => paneAt(window, ...toWindow(pane, zoom, ...caret.from)) === pane) ?? panes.at(-1)!;
    return { ...caret, from: toWindow(pane, zoom, ...caret.from), to: toWindow(pane, zoom, ...caret.to) };
  }

  cursor(document: Workbook, index: number, selection: Drawn | undefined, at: Point): string | undefined {
    let cursor: string | undefined;
    this.#index = index;
    if (this.#down?.does === 'write') return 'text';
    this.#partsOf(document, selection);
    const own = drawnIn(selection), isGrip = this.#gripAt(document, own, at), [path, on] = isGrip || this.pointer.tool ? [] : this.#under(document, at), drawing = path && drawingOf(document, path);
    if (on === 'text' && drawing?.type === 'shape' && (drawing.textBox || (selection && isText(selection) && samePath(own.drawings[0]!.path, path!)))) return 'text';
    this.#edit(document, own, (page, own) => { cursor = this.pointer.cursor(page, own, at); return undefined; });
    return cursor;
  }

  // ---- the clipboard ----

  // Loaded with the drawings, for a copy event does not wait.
  copy(document: Workbook, selection: DrawingSelection): Clipboard {
    const { environment } = this.#view(), index = sheetOf(selection), { drawings = [] } = document.sheets[index]!;
    const items = [...new Set(selection.drawings.map(({ path }) => path[3] as number))].sort((a, b) => a - b).flatMap((i) => drawings[i] ?? []);
    const { clip, clipboard } = copyDrawings(document, index, items, environment);
    const geometry = geometryOf(document, document.sheets[index]!, environment.fonts);
    this.#copied = items.some(({ slicer }) => slicer) ? undefined : { clip, sheet: index, items, frames: items.map((item) => frameOfDrawing(item, geometry)) }; // a slicer is only pasted as a picture
    return clipboard;
  }

  // At a cell, or without one beside where they were copied. Those of this workbook are as they were, with all that they do here.
  paste(document: Workbook, index: number, at: Place | undefined, clip: DrawingClip): DrawingEdit {
    const { fonts } = this.#view().environment, own = this.#copied?.clip === clip ? this.#copied : undefined, draft = new Draft<Workbook>(document), geometry = geometryOf(document, document.sheets[index]!, fonts);
    const drawings = own ? own.items.map(({ drawing }, i) => ({ ...drawing, frame: own.frames[i]! })) : bringDrawings(draft, clip);
    const box = drawings.map(({ frame }) => boundsOf(frame!)).reduce(union), there = (document.sheets[index]!.drawings ?? []).map((item) => boundsOf(frameOfDrawing(item, geometry)));
    let by = 0;
    if (!at) do by += ASIDE; while (there.some(({ x, y }) => Math.abs(box.x + by - x) < 1 && Math.abs(box.y + by - y) < 1)); // a copy that was put in before
    const { x, y } = at ? cellRect(geometry, at.row, at.column) : { x: box.x + by, y: box.y + by };
    this.#index = index;
    const { ops, selection } = insertDrawings(draft.document, index, drawings.map((drawing) => ({ ...drawing, frame: { ...drawing.frame!, x: drawing.frame!.x + x - box.x, y: drawing.frame!.y + y - box.y } })), fonts);
    draft.add(ops);
    for (const [i, { path }] of selection.drawings.entries()) {
      const { drawing: _, anchor: __, ...more } = own?.items[i] ?? {};
      draft.patch(path.slice(0, 4), more);
    }
    return { ops: draft.ops, selection };
  }
  isBeside(clip: DrawingClip, index: number): boolean { return this.#copied?.clip === clip && this.#copied.sheet === index; }

  // A picture from a file, with its corner at the active cell.
  putPicture(document: Workbook, selection: SheetSelection, data: Uint8Array, type: string, name: string): DrawingEdit | undefined {
    const { index, active } = selected(document, selection), media = pictureFrom(data, type, name), { geometry, panes, zoom } = this.#view().window, { rect } = panes.at(-1)!;
    this.#index = index;
    return this.#edit(document, NONE, (page) => {
      const { x, y } = cellRect(geometry, active.row, active.column), made = insertPicture(page, LIST, media, { x, y, width: rect.width / zoom, height: rect.height / zoom });
      const [{ path }] = made.selection.drawings as [{ path: Path }], { width, height } = drawingOf(applyAll(page, made.ops), path)!.frame!;
      return insertPicture(page, LIST, media, { x, y, width: rect.width / zoom, height: rect.height / zoom }, { at: [x + width / 2, y + height / 2] });
    });
  }
}
