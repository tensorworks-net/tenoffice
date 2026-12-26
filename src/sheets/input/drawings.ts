// What keys and the pointer do to the drawings on a sheet, by the commands of core/drawing/edit, which `editDrawings` shows them to as
// plain drawings with frames. This is loaded when there are drawings.
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { drawingsIn, nextDrawing } from '../../core/drawing/edit/keys.ts';
import { insertPicture } from '../../core/drawing/edit/insert.ts';
import { remove } from '../../core/drawing/edit/lists.ts';
import { pictureFrom } from '../../core/drawing/edit/media.ts';
import { drawingAt as drawingOf, type DrawingSelection } from '../../core/drawing/edit/places.ts';
import { DrawingPointer, paintGrips, type GripLook } from '../../core/drawing/edit/pointer/index.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { pressDrawings, turnDrawings } from '../../core/drawing/edit/press.ts';
import { boundsOf, type Point } from '../../core/drawing/edit/transform.ts';
import type { Drawing, Frame } from '../../core/drawing/model.ts';
import { bringDrawings, type DrawingClip } from '../../core/edit/clipboard.ts';
import { union } from '../../core/paint/bounds.ts';
import type { Scene } from '../../core/paint/scene.ts';
import type { Clipboard, KeyPress, Press } from '../../core/text/edit/input/index.ts';
import { copyDrawings } from '../edit/clipboard/drawings.ts';
import { editDrawings, insertDrawings } from '../edit/drawings.ts';
import { selected, type SheetSelection } from '../edit/selection.ts';
import { frameOfDrawing } from '../layout/anchors.ts';
import { cellRect, geometryOf } from '../layout/geometry.ts';
import { drawingAt } from '../layout/hit.ts';
import type { SheetDrawing, Workbook } from '../model.ts';
import type { Place } from '../refs.ts';
import type { SheetView } from './moving.ts';
import { sheetOf } from './selection.ts';

type DrawingEdit = Edit<DrawingSelection>;
type Page = Workbook & { readonly drawings: readonly Drawing[] };
const NONE: DrawingSelection = { drawings: [] }, LIST: Path = ['drawings'], ASIDE = 12; // points that a copy is beside what it is of

export interface SheetShown {
  readonly document: Workbook;
  readonly selection: DrawingSelection;
}

interface Copied {
  readonly clip: DrawingClip;
  readonly sheet: number;
  readonly items: readonly SheetDrawing[];
  readonly frames: readonly Frame[];
}

export class SheetDrawings {
  readonly #view: () => SheetView;
  readonly #zoom: () => number;
  readonly pointer: DrawingPointer<Page>;  // for tools that draw something new, and to edit the points of a shape or the crop of a picture
  #index = 0;                              // the sheet that this is about
  #isDown = false;                         // the button, on a drawing
  #copied: Copied | undefined;
  #last: { readonly of: readonly unknown[]; readonly shown: SheetShown | undefined } | undefined;

  constructor(view: () => SheetView, zoom: () => number) {
    this.#view = view;
    this.#zoom = zoom;
    this.pointer = new DrawingPointer<Page>({
      hit: (page, at) => this.#hit(page, at),
      list: () => LIST,
      options: () => { const { presets } = view().environment; return presets ? { presets } : {}; },
      tolerance: () => 5 / zoom(),
    });
  }

  // From the outermost group to what is hit in it.
  #hit(page: Page, [x, y]: Point): Path[] {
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

  // ---- keys ----

  first(document: Workbook, index: number): DrawingSelection | undefined {
    this.#index = index;
    return this.#edit(document, NONE, (page) => { const selection = nextDrawing(page, undefined, drawingsIn(page, LIST)); return selection && { ops: [], selection }; })?.selection;
  }

  press(document: Workbook, selection: DrawingSelection, press: Press): DrawingEdit | undefined {
    return this.#on(selection).#edit(document, selection, (page, own) => {
      if (press.does === 'delete') return remove(page, own);
      if (press.does === 'all') return { ops: [], selection: { drawings: drawingsIn(page, LIST).map((path) => ({ path })) } };
      return pressDrawings(page, own, press.does === 'drawings' ? { does: 'tab', back: false } : press);
    });
  }

  turn(document: Workbook, selection: DrawingSelection, event: KeyPress): DrawingEdit | undefined { return this.#on(selection).#edit(document, selection, (page, own) => turnDrawings(page, own, event)); }

  // ---- the pointer ----

  // `at` is on the sheet. Undefined: it is about the cells.
  point(document: Workbook, index: number, selection: DrawingSelection | undefined, press: Parameters<DrawingPointer<Page>['point']>[2]): DrawingEdit | undefined {
    this.#index = index;
    this.#last = undefined;
    const edit = this.#edit(document, selection ?? NONE, (page, own) => this.pointer.point(page, own, press));
    this.#isDown = press.phase !== 'up' && edit !== undefined;
    return edit;
  }

  // As it would be if what is dragged were let go of now.
  shown(document: Workbook, selection: DrawingSelection | undefined): SheetShown | undefined {
    if (!this.#isDown) return undefined;
    const of = [document, selection];
    if (!this.#last || this.#last.of.some((one, i) => one !== of[i])) {
      const edit = this.#edit(document, selection ?? NONE, (page, own) => this.pointer.dragged(page, own)?.edit);
      this.#last = { of, shown: edit && { document: applyAll(document, edit.ops), selection: edit.selection } };
    }
    return this.#last.shown;
  }

  // What is to be drawn over the sheet. `dragged`: where they would be.
  marks(document: Workbook, selection: DrawingSelection, dragged: SheetShown | undefined, look: GripLook): Scene {
    let scene: Scene = [];
    this.#edit(document, selection, (page, own) => {
      const moved = this.pointer.dragged(page, own);
      if (!moved) scene = paintGrips(this.pointer.grips(page, own), undefined, { zoom: this.#zoom(), ...look });
      if (moved && dragged) this.#edit(dragged.document, dragged.selection, (page, own) => { scene = paintGrips(this.pointer.grips(page, own), moved, { zoom: this.#zoom(), ...look }); return undefined; });
      return undefined;
    });
    return scene;
  }

  cursor(document: Workbook, index: number, selection: DrawingSelection | undefined, at: Point): string | undefined {
    let cursor: string | undefined;
    this.#index = index;
    this.#edit(document, selection ?? NONE, (page, own) => { cursor = this.pointer.cursor(page, own, at); return undefined; });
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
