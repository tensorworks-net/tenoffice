// Drawings in a Word document under the pointer: core/drawing/edit/pointer does it, on pages. Its points are counted as if the pages were
// stacked without gaps, for a drag may lead from one to the next.
import { applyAll, chain, get, samePath, type Edit, type Path } from '../../core/document/op.ts';
import type { NewDrawing } from '../../core/drawing/edit/insert.ts';
import { duplicate } from '../../core/drawing/edit/lists.ts';
import { DrawingPointer, paintGrips, type Dragged, type GripLook } from '../../core/drawing/edit/pointer/index.ts';
import { isLocked, type DrawingSelection } from '../../core/drawing/edit/places.ts';
import { groupsAround, type Point } from '../../core/drawing/edit/transform.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { multiply, type Matrix, type Scene } from '../../core/paint/scene.ts';
import type { PagePoint } from '../../core/paint/stack.ts';
import { caret } from '../../core/text/edit/index.ts';
import type { Pointer } from '../../core/text/edit/input/index.ts';
import { inText, insertDrawing, moveDrawing, moveObject } from '../edit/drawings.ts';
import { drawingAt } from '../layout/hits.ts';
import type { WordLayout } from '../layout/layout.ts';
import { positionAt } from '../layout/positions.ts';
import type { InlineDrawing, WordDocument } from '../model.ts';
import { moveDrawings, writeIn } from './drawings.ts';
import { areaOf } from './moving.ts';
import { isDrawn, textAt, type WordSelection } from './selection.ts';

export interface WordShown {
  readonly document: WordDocument;
  readonly selection: WordSelection;
}

export class WordPointer {
  readonly #layout: () => WordLayout;
  readonly #zoom: () => number;
  readonly drawings: DrawingPointer<WordDocument>; // for tools that draw something new, and to edit the points of a shape or the crop of a picture
  #own: WordLayout | undefined;            // of the document as it is while the application shows what it would be
  #at: PagePoint = { page: 0, x: 0, y: 0 };
  #last: { readonly of: Dragged; readonly shown: WordShown } | undefined;

  constructor(layout: () => WordLayout, zoom: () => number) {
    this.#layout = layout;
    this.#zoom = zoom;
    this.drawings = new DrawingPointer<WordDocument>({
      hit: (document, at) => this.#hit(this.#layoutOf(document), at),
      matrix: (document, path) => this.#matrix(this.#layoutOf(document), path),
      move: (document, selection, by) => this.#move(this.#layoutOf(document), selection, by),
      duplicate: (document, selection, by) => this.#duplicate(this.#layoutOf(document), selection, by),
      insert: (document, drawing) => this.#insert(this.#layoutOf(document), drawing),
      options: () => { const { presets } = layout().context.environment; return presets ? { presets } : {}; },
      tolerance: () => 5 / zoom(),
    });
  }

  #layoutOf(document: WordDocument): WordLayout {
    const now = this.#layout();
    if (now.document === document) return now;
    return this.#own?.document === document ? this.#own : (this.#own = (this.#own ?? now).update(document));
  }

  // ---- places ----

  #top(page: number): number {
    let top = 0;
    for (const { height } of this.#layout().expected.slice(0, page)) top += height;
    return top;
  }
  #piled({ page, x, y }: PagePoint): Point { return [x, y + this.#top(page)]; }
  #onPage([x, y]: Point): PagePoint {
    const pages = this.#layout().expected;
    let page = 0;
    while (page < pages.length - 1 && y >= pages[page]!.height) y -= pages[page++]!.height;
    return { page, x, y };
  }

  // Where text is that has nothing to do with a drawing, a click is for the text: in the box, over what is behind it, and on the body
  // over what the header has there.
  #hit(layout: WordLayout, at: Point): Path[] {
    const { page, x, y } = this.#onPage(at), found = drawingAt(layout, page, x, y);
    if (!found || found.on === 'text') return [];
    const { path, area, offset } = found, { anchor } = get(layout.document, [...area.path, offset]) as InlineDrawing;
    if (anchor?.behind || positionAt(layout, page, x, y)?.path[0] !== path[0]) return [];
    return [...groupsAround(layout.document, path).map((group) => group.path).reverse(), path];
  }

  // The corner of a drawing is where its frame begins, and what is in a group is seen from there too.
  #matrix(layout: WordLayout, path: Path): Matrix | undefined {
    const object = path.slice(0, path.lastIndexOf('drawing') + 1), area = areaOf(layout, object, this.#at.page);
    if (!area) return undefined;
    const { x = 0, y = 0 } = (get(layout.document, object) as Drawing).frame ?? {};
    return multiply([1, 0, 0, 1, 0, this.#top(area.page)], multiply(area.area.matrix, [1, 0, 0, 1, area.frame.x - x, area.frame.y - y]));
  }

  // ---- what is done to them ----

  // One that stands in the line goes to where the pointer is in the text. One that is moved to another page hangs on a paragraph there.
  #move(layout: WordLayout, selection: DrawingSelection, by: Point): Edit<DrawingSelection> {
    const { document } = layout, [first, ...more] = selection.drawings, area = first && !more.length && first.path.at(-1) === 'drawing' ? areaOf(layout, first.path) : undefined, { page, x, y } = this.#at;
    if (area?.inline) {
      const to = positionAt(layout, page, x, y);
      return to ? moveObject(document, first!.path.slice(0, -1), to) : { ops: [], selection };
    }
    if (!area || area.page === page) return moveDrawings(layout, selection, by, page);
    const { matrix, frame: { width, height } } = area, { x: left, y: top } = this.#onPage([matrix[4] + by[0], matrix[5] + this.#top(area.page) + by[1]]);
    const to = positionAt(layout, page, left + width / 2, top + height / 2);
    return to ? moveDrawing(document, selection, to, { x: { relativeTo: 'page', offset: left }, y: { relativeTo: 'page', offset: top } }) : { ops: [], selection };
  }

  #duplicate(layout: WordLayout, selection: DrawingSelection, by: Point): Edit<DrawingSelection> {
    const { document } = layout, { drawings } = selection, { page, x, y } = this.#at;
    if (drawings.some(({ path }) => path.at(-1) !== 'drawing')) return inText(document, selection, (document, selection) => duplicate(document, selection, { by }));
    const moved = applyAll(document, moveDrawings(layout, selection, by, page).ops), copies: Path[] = [];
    // From the last to the first, so that the others stay where they are.
    const { ops } = chain(document, selection, ...[...drawings].sort((a, b) => ((b.path.at(-2) as number) - (a.path.at(-2) as number))).map((place) => (document: WordDocument): Edit<DrawingSelection> => {
      const object = place.path.slice(0, -1), holder = object.slice(0, -1), { drawing, anchor } = get(moved, object) as InlineDrawing, { z: _, ...own } = anchor ?? {};
      const to = anchor || drawings.length > 1 ? { path: holder, offset: (object.at(-1) as number) + 1 } : positionAt(layout, page, x, y);
      if (!to) return { ops: [], selection };
      for (const [i, copy] of copies.entries()) if (samePath(copy.slice(0, -2), to.path)) copies[i] = [...to.path, (copy.at(-2) as number) + 1, 'drawing'];
      copies.push([...to.path, to.offset, 'drawing']);
      return { ops: insertDrawing(document, caret(to.path, to.offset), drawing as NewDrawing, anchor && own).ops, selection };
    }));
    return { ops, selection: { drawings: copies.map((path) => ({ path })) } };
  }

  // What has just been drawn is over the text, where it was drawn.
  #insert(layout: WordLayout, drawing: NewDrawing): Edit<DrawingSelection> {
    const { x: left = 0, y: top = 0, ...size } = drawing.frame ?? {}, { page, x, y } = this.#onPage([left, top]), to = positionAt(layout, page, x, y);
    if (!to) return { ops: [], selection: { drawings: [] } };
    const { ops } = insertDrawing(layout.document, caret(to.path, to.offset), { ...drawing, frame: { ...size, x: 0, y: 0 } } as NewDrawing, { x: { relativeTo: 'page', offset: x }, y: { relativeTo: 'page', offset: y } });
    return { ops, selection: { drawings: [{ path: [...to.path, to.offset, 'drawing'] }] } };
  }

  // ---- for the input ----

  // Undefined: it is about the text.
  point(document: WordDocument, selection: WordSelection | undefined, { event, phase, clicks }: Pointer<WordSelection>, place: PagePoint | undefined): Edit<WordSelection> | undefined {
    this.#at = place ?? this.#at;
    if (phase === 'down') this.#own = undefined;
    const drawings = drawnIn(selection), at = this.#piled(this.#at), layout = this.#layoutOf(document);
    if (phase === 'down' && clicks === 2 && drawings?.drawings.length === 1) {
      const into = samePath(this.#hit(layout, at).at(-1) ?? [], drawings.drawings[0]!.path) ? writeIn(layout, drawings) : undefined;
      if (into) return into;
    }
    const edit = this.drawings.point(document, drawings, { at, phase, event });
    return edit && this.#settled(document, selection, edit);
  }

  // What is selected goes along with a finger, and so do its grips and a tool that draws. All else scrolls.
  grabs(document: WordDocument, selection: WordSelection | undefined, place: PagePoint | undefined): boolean {
    const own = drawnIn(selection), at = place && this.#piled(place);
    if (!at || (!own && !this.drawings.tool)) return false;
    if (this.drawings.tool || this.drawings.gripAt(document, own!, at)) return true;
    const path = this.#hit(this.#layoutOf(document), at).at(-1);
    return own!.drawings.some((one) => path && one.path.every((key, i) => key === path[i]) && !isLocked(get(document, one.path) as Drawing, 'move'));
  }

  // By two fingers what is selected is turned and made larger or smaller.
  pinch(document: WordDocument, selection: WordSelection | undefined, phase: 'down' | 'drag' | 'up', from: readonly (PagePoint | undefined)[], to: readonly (PagePoint | undefined)[]): Edit<WordSelection> | undefined {
    const [a, b, c, d] = [...from, ...to].map((place) => place && this.#piled(place));
    const edit = a && b && c && d ? this.drawings.pinch(document, drawnIn(selection), phase, [a, b], [c, d]) : undefined;
    return edit && this.#settled(document, selection, edit);
  }

  // In a text a drawing has no place of its own; and if none is selected any more, there is a caret.
  #settled(document: WordDocument, before: WordSelection | undefined, edit: Edit<DrawingSelection>): Edit<WordSelection> {
    const { ops, selection } = edit.ops.length ? inText(document, edit.selection, () => edit) : edit;
    return { ops, selection: selection.drawings.length || !before ? selection : textAt(before) };
  }

  // As it would be if what is dragged were let go of now.
  shown(document: WordDocument, selection: WordSelection | undefined): WordShown | undefined {
    const dragged = this.drawings.dragged(document, drawnIn(selection));
    if (!dragged) return undefined;
    // The same object as long as it is the same, for it is laid out.
    if (this.#last?.of !== dragged) {
      const { ops, selection: after } = this.#settled(document, selection, dragged.edit);
      this.#last = { of: dragged, shown: { document: applyAll(document, ops), selection: after } };
    }
    return this.#last.shown;
  }

  // What is to be drawn over a page.
  marks({ document, selection }: WordShown, page: number, dragged: WordShown | undefined, look: GripLook): Scene {
    if (!isDrawn(selection)) return [];
    const layout = this.#layoutOf(document), own = { drawings: selection.drawings.filter(({ path }) => areaOf(layout, path.slice(0, path.lastIndexOf('drawing') + 1), page)?.page === page) };
    if (!own.drawings.length) return [];
    return [{ type: 'group', transform: [1, 0, 0, 1, 0, -this.#top(page)], items: paintGrips(this.drawings.grips(document, own), dragged && { edit: { ops: [], selection: own } }, { zoom: this.#zoom(), ...look }) }];
  }

  cursor(document: WordDocument, selection: WordSelection | undefined, place: PagePoint): string | undefined {
    return this.drawings.cursor(document, drawnIn(selection), this.#piled(place));
  }
}

const drawnIn = (selection: WordSelection | undefined): DrawingSelection | undefined => (selection && isDrawn(selection) ? selection : undefined);
