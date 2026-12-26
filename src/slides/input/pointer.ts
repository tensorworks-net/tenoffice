// The pointer on a slide: in text it places the caret and selects, between the rows and columns of a table it makes them larger, and
// all else is up to core/drawing/edit/pointer. While something is dragged the presentation stays as it is, and `shown` is what it
// would become.
import { applyAll, chain, samePath, type Edit, type Path } from '../../core/document/op.ts';
import type { ChartSelection } from '../../core/chart/edit/context.ts';
import type { PartEditing } from '../../core/chart/edit/pointer/index.ts';
import { DrawingPointer, paintGrips, type Dragged, type GripLook } from '../../core/drawing/edit/pointer/index.ts';
import { drawingAt, isLocked, placedIn, type DrawingSelection } from '../../core/drawing/edit/places.ts';
import type { SnapOptions } from '../../core/drawing/edit/snap.ts';
import { resizeColumn, resizeRow, selectCells } from '../../core/drawing/edit/table.ts';
import { groupsAround, type Point } from '../../core/drawing/edit/transform.ts';
import type { Editing } from '../../core/edit/editing.ts';
import type { Rgba } from '../../core/color.ts';
import { rectPath, solid, type Scene } from '../../core/paint/scene.ts';
import type { TextSelection } from '../../core/text/edit/index.ts';
import { isMac, selectTo, type Pointer, type Press } from '../../core/text/edit/input/index.ts';
import { onSlides } from '../edit/context.ts';
import { duplicateDrawings, insertDrawing } from '../edit/drawings.ts';
import { dropText } from '../edit/paste-in.ts';
import { settled } from '../edit/settle.ts';
import { openText } from '../edit/text.ts';
import { fitting, hitTest, offsetAt, sizeOfSheet, tableEdges, type Hit } from '../layout/index.ts';
import type { Presentation } from '../model.ts';
import { laid, said, selectedRects, type SlideView } from './moving.ts';
import { drawnIn, isDrawn, isText, type PresentationSelection } from './selection.ts';

export interface SlideShown {
  readonly document: Presentation;
  readonly selection: PresentationSelection;
}

export interface SlidePointerOptions {
  readonly editor: Editing<Presentation, PresentationSelection>;
  readonly view: (document: Presentation) => SlideView | undefined;
  readonly zoom: () => number;
  readonly snap?: ((document: Presentation) => SnapOptions | undefined) | undefined;
  readonly parts?: () => PartEditing | undefined; // for a chart that is selected, once it is loaded
}

type PresentationEdit = Edit<PresentationSelection>;
interface TableEdge {
  readonly of: 'columns' | 'rows';
  readonly path: Path;
  readonly index: number;                  // the row or column before it
}
interface Pulled {
  readonly at: TableEdge;
  readonly kept: unknown;                  // the table, through what others change
  readonly from: Point;
  readonly to: Point;
}

interface Carried {
  readonly kept: unknown;                  // the text that is selected
  readonly from: Point;
  readonly to?: TextSelection['focus'] | undefined;
  readonly isMoved: boolean;
}

const REACH = 5;                           // pixels
const SELECTED = 0.25;                     // how much of the color is over selected text

export class SlidePointer {
  readonly drawings: DrawingPointer<Presentation>; // for tools that draw something new, and to edit the points of a shape or the crop of a picture
  readonly #options: SlidePointerOptions;
  #parts: PartEditing | undefined;         // of the chart that is selected
  #does: 'text' | 'carry' | 'edge' | 'drawings' | undefined; // while the button is down
  #begun: unknown;                         // what was selected where it was pressed, kept through what others change
  #edge: Pulled | undefined;
  #carried: Carried | undefined;
  #shown: { readonly of: readonly unknown[]; readonly shown: SlideShown } | undefined;

  constructor(options: SlidePointerOptions) {
    this.#options = options;
    const { view, snap, zoom } = options, listOf = (document: Presentation): Path => [...(view(document)?.sheet.path ?? []), 'shapes'];
    this.drawings = new DrawingPointer<Presentation>({
      hit: (document, at) => { const path = this.#hit(document, at)?.path; return path ? [...groupsAround(document, path).map((group) => group.path).reverse(), path] : []; },
      options: (document) => onSlides(document, view(document)?.environment.presets),
      list: (document) => (view(document) ? listOf(document) : undefined),
      rectangle: true,
      snap: (document) => { const own = view(document); return snap ? snap(document) : own && standard(own); },
      tolerance: () => REACH / zoom(),
      duplicate: duplicateDrawings,
      insert: (document, drawing) => insertDrawing(document, listOf(document), drawing),
    });
  }

  get #reach(): number { return REACH / this.#options.zoom(); }

  #hit(document: Presentation, [x, y]: Point): Hit | undefined {
    const view = this.#options.view(document);
    return view && hitTest(view.sheet, x, y, view.environment, { tolerance: (this.#reach * 3) / 5 });
  }

  // ---- what is there ----

  // The text at a point. A table is taken by its outer edge, and what is locked is not written in.
  #textAt(document: Presentation, at: Point): TextSelection['focus'] | undefined {
    const view = this.#options.view(document), hit = this.#hit(document, at);
    if (!view || !hit?.text || hit.part !== 'text') return undefined;
    const drawing = drawingAt(document, hit.path);
    if (!drawing || isLocked(drawing, 'text') || (drawing.type === 'table' && this.#isAtBorder(view, hit.path, at))) return undefined;
    const place = said(view, hit.text);
    return drawing.type === 'diagram' && samePath(place.path, hit.text.path) ? undefined : place; // a shape there that shows no text of its own
  }

  #isAtBorder(view: SlideView, path: Path, [x, y]: Point): boolean {
    const edges = tableEdges(view.sheet, path, view.environment), near = (at: number | undefined, value: number): boolean => at !== undefined && Math.abs(at - value) < (this.#reach * 3) / 5;
    return edges !== undefined && (near(edges.columns[0], x) || near(edges.columns.at(-1), x) || near(edges.rows[0], y) || near(edges.rows.at(-1), y));
  }

  // Between two cells: the edge that can be dragged. There is none within merged ones.
  #edgeAt(document: Presentation, at: Point): TableEdge | undefined {
    const view = this.#options.view(document), hit = this.#hit(document, at), edges = view && hit?.drawing.type === 'table' ? tableEdges(view.sheet, hit.path, view.environment) : undefined;
    if (!edges || !hit || isLocked(hit.drawing, 'resize')) return undefined;
    const reach = (this.#reach * 3) / 5;
    for (const [of, axis] of [['columns', 0], ['rows', 1]] as const) {
      const index = edges[of].findIndex((edge, i) => i > 0 && i < edges[of].length - 1 && Math.abs(edge - at[axis]) < reach) - 1;
      const beside = (by: number): string => { const cell = this.#hit(document, axis ? [at[0], at[1] + by] : [at[0] + by, at[1]])?.cell; return `${cell?.row} ${cell?.column}`; };
      if (index >= 0 && beside(-2 * reach) !== beside(2 * reach)) return { of, path: hit.path, index };
    }
    return undefined;
  }

  // ---- charts ----

  // As long as a chart is all that is selected, its parts can be chosen, unless something else is edited.
  #partsOf(document: Presentation, selection: PresentationSelection | undefined): PartEditing | undefined {
    const isChart = selection && isDrawn(selection) && chartOf(document, selection) !== undefined, { mode } = this.drawings;
    if (isChart && !mode) this.drawings.edit(this.#parts = this.#options.parts?.());
    else if (!isChart && this.#parts) {
      if (mode === this.#parts) this.drawings.edit(undefined);
      this.#parts = undefined;
    }
    return this.drawings.mode === this.#parts ? this.#parts : undefined;
  }

  // The chart that is selected, with the part of it that is.
  chart(document: Presentation, selection: PresentationSelection): ChartSelection | undefined {
    return isDrawn(selection) ? this.#partsOf(document, selection)?.within(document, selection) ?? chartOf(document, selection) : undefined;
  }

  onChart(document: Presentation, selection: PresentationSelection, command: ChartCommand): PresentationEdit | undefined {
    const chart = this.chart(document, selection), edit = chart && command(document, chart);
    if (!edit) return undefined;
    this.#parts?.select(applyAll(document, edit.ops), edit.selection);
    return { ops: edit.ops, selection: { ...selection } };
  }

  pressChart(document: Presentation, selection: DrawingSelection, press: Press): Edit<DrawingSelection> | undefined {
    const parts = this.#partsOf(document, selection), [first] = parts ? placedIn(document, selection, onSlides(document)) : [];
    return first && parts!.press(document, selection, press, first.frame);
  }

  // For CSS. Undefined: there is nothing.
  cursor(document: Presentation, selection: PresentationSelection | undefined, at: Point): string | undefined {
    if (this.#does === 'edge') return this.#edge?.at.of === 'rows' ? 'row-resize' : 'col-resize';
    const own = drawnIn(document, selection);
    this.#partsOf(document, selection);
    if (this.#does !== 'drawings' && !this.drawings.tool && !this.drawings.gripAt(document, own, at)) {
      const edge = this.#edgeAt(document, at);
      if (edge) return edge.of === 'rows' ? 'row-resize' : 'col-resize';
      if (this.#textAt(document, at)) return 'text';
    }
    return this.drawings.cursor(document, own, at);
  }

  // ---- what is done ----

  point(document: Presentation, selection: PresentationSelection | undefined, { event, phase, clicks }: Pointer<PresentationSelection>, at: Point | undefined): PresentationEdit | undefined {
    if (phase === 'down') this.#does = this.#edge = this.#carried = undefined;
    if (!at) {
      if (phase === 'up' && this.#does) this.cancel();
      return undefined;
    }
    if (phase === 'down') return this.#press(document, selection, at, event, clicks);
    const does = this.#does;
    if (phase === 'up') this.#does = undefined;
    if (does === 'text') return phase === 'drag' ? this.#select(document, at, clicks) : undefined;
    if (does === 'carry' && this.#carried) return this.#carry(document, this.#carried, at, phase, isMac() ? event.altKey : event.ctrlKey);
    if (does === 'edge' && this.#edge) {
      const edge = this.#edge = { ...this.#edge, to: at }, now: PresentationSelection = selection ?? { drawings: [] };
      if (phase === 'drag') return { ops: [], selection: { ...now } };
      this.#edge = undefined;
      return { ops: this.#resized(document, edge), selection: now };
    }
    return does === 'drawings' ? this.#onDrawings(document, selection, at, phase, event) : undefined;
  }

  #press(document: Presentation, selection: PresentationSelection | undefined, at: Point, event: MouseEvent, clicks: number): PresentationEdit | undefined {
    const { editor } = this.#options, own = drawnIn(document, selection), adds = event.shiftKey || event.ctrlKey || event.metaKey;
    const isEdited = !this.#partsOf(document, selection) && this.drawings.mode !== undefined;
    if (!this.drawings.tool && !isEdited && !this.drawings.gripAt(document, own, at)) {
      const edge = adds ? undefined : this.#edgeAt(document, at);
      if (edge) {
        this.#does = 'edge';
        this.#edge = { at: edge, kept: editor.keep({ drawings: [{ path: edge.path }] }), from: at, to: at };
        return { ops: [], selection: selection ?? { drawings: [] } };
      }
      const place = this.#textAt(document, at), old = selection && isText(selection) ? selection : undefined;
      const isSame = place && old && samePath(drawnIn(document, old).drawings[0]?.path ?? [], this.#hit(document, at)!.path);
      if (place && (!adds || isSame)) {
        if (old && !event.shiftKey && clicks === 1 && isWithin(place, old)) {
          this.#does = 'carry';
          this.#carried = { kept: editor.keep(old), from: at, isMoved: false };
          return { ops: [], selection: old };
        }
        const next = selectTo(document, place, clicks, event.shiftKey ? old : undefined);
        this.#does = 'text';
        this.#begun = editor.keep(event.shiftKey && old ? old : next);
        return { ops: [], selection: next };
      }
      const path = clicks === 2 && !adds ? this.#hit(document, at)?.path : undefined, isAlone = path && own.drawings.length === 1 && samePath(own.drawings[0]!.path, path);
      const opened = isAlone ? openText(document, { path }) : undefined;
      if (opened?.selection) return { ops: opened.ops, selection: opened.selection };
    }
    this.#does = 'drawings';
    return this.#onDrawings(document, selection, at, 'down', event);
  }

  // The selected text goes where it is let go of. A click only takes the caret there.
  #carry(document: Presentation, carried: Carried, at: Point, phase: 'drag' | 'up', copies: boolean): PresentationEdit | undefined {
    const text = this.#options.editor.restore(carried.kept), to = this.#textAt(document, at), isMoved = carried.isMoved || Math.hypot(at[0] - carried.from[0], at[1] - carried.from[1]) >= this.#reach / 2;
    this.#carried = phase === 'drag' ? { ...carried, isMoved, to } : undefined;
    if (!text || !isText(text)) return undefined;
    if (phase === 'drag') return { ops: [], selection: { ...text } };
    if (!isMoved) return to && { ops: [], selection: selectTo(document, to, 1) };
    return to ? dropText(document, text, to, copies) : { ops: [], selection: { ...text } };
  }

  // Where a caret is to be shown for text that is dragged.
  get goal(): TextSelection['focus'] | undefined { return this.#carried?.isMoved ? this.#carried.to : undefined; }

  #select(document: Presentation, [x, y]: Point, clicks: number): PresentationEdit | undefined {
    const from = this.#options.editor.restore(this.#begun), view = this.#options.view(document);
    if (!view || !from || !isText(from)) return undefined;
    // Over another cell of the same table it is that cell. Wherever else the pointer is, the text goes on to its end.
    const over = this.#hit(document, [x, y]), own = drawnIn(document, from).drawings[0]?.path ?? [], isCell = over?.cell && over.text && samePath(over.path, own);
    const place = isCell ? over.text : offsetAt(view.sheet, laid(view, from.anchor).path, x, y, view.environment);
    if (!place) return undefined;
    const there = said(view, place);
    return { ops: [], selection: samePath(there.path, from.anchor.path) ? selectTo(document, there, clicks, from) : { anchor: from.anchor, focus: there } };
  }

  #onDrawings(document: Presentation, selection: PresentationSelection | undefined, at: Point, phase: 'down' | 'drag' | 'up', event: MouseEvent): PresentationEdit | undefined {
    const { tool } = this.drawings, own = drawnIn(document, selection), isGrip = phase !== 'down' || this.drawings.gripAt(document, own, at) !== undefined;
    const edit = this.drawings.point(document, own, { at, phase, event });
    if (!edit) return undefined;
    // Who sizes the shape goes on writing in it.
    if (isGrip && selection && isText(selection) && edit.selection === own) return { ops: edit.ops, selection: { ...selection } };
    const [made] = phase === 'up' && tool && edit.ops.length ? edit.selection.drawings : [];
    return made ? this.#opened(document, edit, made) : edit;
  }

  // Into a text box that has just been drawn one goes on to write.
  #opened(document: Presentation, edit: Edit<DrawingSelection>, made: DrawingSelection['drawings'][number]): PresentationEdit {
    return chain<Presentation, PresentationSelection>(document, edit.selection, () => edit, (document, selection) => {
      const drawing = drawingAt(document, made.path), { ops, selection: caret } = drawing?.type === 'shape' && drawing.textBox ? openText(document, made) : { ops: [], selection: undefined };
      return { ops, selection: caret ?? selection };
    });
  }

  // What Enter does first, with a tool that goes from click to click.
  finish(document: Presentation, selection: PresentationSelection): PresentationEdit | undefined { return this.drawings.finish(document, drawnIn(document, selection)); }

  #resized(document: Presentation, { at: { of, index }, kept, from, to }: Pulled): PresentationEdit['ops'] {
    const table = this.#options.editor.restore(kept), path = table && isDrawn(table) ? table.drawings[0]?.path : undefined;
    if (!path) return [];
    const cells = selectCells(path, { top: 0, left: 0, bottom: 0, right: 0 });
    return (of === 'columns' ? resizeColumn(document, cells, index, to[0] - from[0]) : resizeRow(document, cells, index, to[1] - from[1])).ops;
  }

  // What Escape does first. False: nothing is being dragged or drawn.
  cancel(): boolean {
    if (this.#edge || this.#carried) {
      this.#edge = this.#carried = this.#does = undefined;
      return true;
    }
    this.#does = undefined;
    const { mode } = this.drawings, isChart = mode !== undefined && mode === this.#parts;
    if (isChart) this.drawings.edit(undefined); // there is nothing in that to be called off
    const isCalledOff = this.drawings.cancel();
    if (isChart) this.drawings.edit(mode);
    return isCalledOff;
  }

  // ---- what is seen ----

  #dragged(document: Presentation, selection: PresentationSelection): Dragged | undefined {
    if (this.#edge) return { edit: { ops: this.#resized(document, this.#edge), selection: { drawings: [] } } };
    return this.drawings.dragged(document, drawnIn(document, selection));
  }

  // As it would be if what is dragged were let go of now. Undefined: nothing is.
  shown(document: Presentation, selection: PresentationSelection): SlideShown | undefined {
    const of = [document, selection, this.#edge ?? this.drawings.dragged(document, drawnIn(document, selection))];
    if (this.#shown && of.every((one, i) => one === this.#shown!.of[i])) return this.#shown.shown;
    const dragged = this.#dragged(document, selection), view = this.#options.view(document);
    if (!dragged || !view) return undefined;
    const { ops } = settled(document, dragged.edit, fitting(view.environment)), stays = this.#edge !== undefined || (isText(selection) && dragged.edit.selection.drawings.length === 1);
    this.#shown = { of, shown: { document: applyAll(document, ops), selection: stays ? selection : dragged.edit.selection } };
    return this.#shown.shown;
  }

  // What is to be painted over the slide: the letters or cells that are selected, and what drawings are taken by. `document` and
  // `selection` are those of the editor.
  marks(document: Presentation, selection: PresentationSelection, look: GripLook = {}): Scene {
    this.#partsOf(document, selection);
    const dragged = this.#dragged(document, selection), now = this.shown(document, selection) ?? { document, selection }, view = this.#options.view(now.document);
    if (!view) return [];
    const { color = BLUE } = look, fill = solid([color[0], color[1], color[2], SELECTED]);
    const letters: Scene = isText(now.selection) ? selectedRects(view, now.selection).map(({ rects, matrix }) => ({
      type: 'group', transform: matrix, items: rects.map((rect) => ({ type: 'path', fill, path: rectPath(rect) })),
    })) : [];
    return [...letters, ...paintGrips(this.drawings.grips(now.document, drawnIn(now.document, now.selection)), dragged, { zoom: this.#options.zoom(), ...look })];
  }
}

export type ChartCommand = (document: Presentation, chart: ChartSelection) => Edit<ChartSelection> | undefined;

function chartOf(document: Presentation, { drawings: [only, ...more] }: DrawingSelection): ChartSelection | undefined {
  const drawing = only && !more.length ? drawingAt(document, only.path) : undefined;
  return drawing?.type === 'chart' || (drawing?.type === 'object' && drawing.chart) ? { path: only!.path } : undefined;
}

const isWithin = (at: TextSelection['focus'], { anchor, focus }: TextSelection): boolean =>
  samePath(at.path, anchor.path) && samePath(at.path, focus.path) && at.offset > Math.min(anchor.offset, focus.offset) && at.offset < Math.max(anchor.offset, focus.offset);
const BLUE: Rgba = [38, 110, 230, 1];

// To the slide, and the guides that are on it.
function standard({ sheet }: SlideView): SnapOptions {
  const { presentation, notesMaster, layout, master } = sheet, { width, height } = sizeOfSheet(sheet);
  const guides = notesMaster ? presentation.notesGuides ?? [] : [...(presentation.guides ?? []), ...(master?.guides ?? []), ...(layout?.guides ?? [])];
  return { within: { x: 0, y: 0, width, height }, guides };
}
