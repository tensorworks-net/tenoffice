// What keys and the pointer do to the drawings on a sheet, by the commands of core/drawing/edit, which `editDrawings` shows them to as
// plain drawings with frames. This is loaded when there are drawings.
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
import { drawingsIn, nextDrawing } from '../../core/drawing/edit/keys.ts';
import { insertPicture } from '../../core/drawing/edit/insert.ts';
import { remove } from '../../core/drawing/edit/lists.ts';
import { pictureFrom } from '../../core/drawing/edit/media.ts';
import { drawingAt as drawingOf, type DrawingSelection } from '../../core/drawing/edit/places.ts';
import { DrawingPointer, paintGrips, type GripLook } from '../../core/drawing/edit/pointer/index.ts';
import { pressDrawings, turnDrawings } from '../../core/drawing/edit/press.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Scene } from '../../core/paint/scene.ts';
import type { KeyPress, Press } from '../../core/text/edit/input/index.ts';
import { editDrawings, insertDrawings } from '../edit/drawings.ts';
import { selected, type SheetSelection } from '../edit/selection.ts';
import { cellRect } from '../layout/geometry.ts';
import { drawingAt } from '../layout/hit.ts';
import type { Workbook } from '../model.ts';
import type { SheetView } from './moving.ts';
import { sheetOf } from './selection.ts';

type DrawingEdit = Edit<DrawingSelection>;
type Page = Workbook & { readonly drawings: readonly Drawing[] };
const NONE: DrawingSelection = { drawings: [] }, LIST: Path = ['drawings'], ASIDE = 12; // points that a copy is beside what it is of

export interface SheetShown {
  readonly document: Workbook;
  readonly selection: DrawingSelection;
}

export class SheetDrawings {
  readonly #view: () => SheetView;
  readonly #zoom: () => number;
  readonly pointer: DrawingPointer<Page>;  // for tools that draw something new, and to edit the points of a shape or the crop of a picture
  #index = 0;                              // the sheet that this is about
  #isDown = false;                         // the button, on a drawing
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

  // Drawings of this workbook, as they were when they were copied: beside where they were then, or there on another sheet.
  paste(document: Workbook, index: number, { sheet, drawings }: CopiedDrawings): DrawingEdit {
    const { fonts } = this.#view().environment, by = sheet === index ? ASIDE : 0;
    return insertDrawings(document, index, drawings.map((drawing) => ({ ...drawing, frame: { ...drawing.frame!, x: drawing.frame!.x + by, y: drawing.frame!.y + by } }) as Parameters<typeof insertDrawings>[2][number]), fonts);
  }
  copy(document: Workbook, selection: DrawingSelection): CopiedDrawings {
    let drawings: readonly Drawing[] = [];
    this.#on(selection).#edit(document, selection, (page, own) => { drawings = own.drawings.flatMap(({ path }) => drawingOf(page, path.slice(0, 2)) ?? []); return undefined; });
    return { sheet: this.#index, drawings: [...new Set(drawings)] };
  }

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

export interface CopiedDrawings {
  readonly sheet: number;
  readonly drawings: readonly Drawing[];
}
