// The way from points on pages to positions in the document and back, for the editor: where a click goes, where the
// caret is, what a selection covers, and where the arrow keys lead.
//
// One position may be in two places, at the end of a line and at the start of the next. `side` tells them apart: -1 is
// after the character before it, 1 before the character after it.
import { get, samePath, type Path, type TextPosition } from '../../core/document/op.ts';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { invertMatrix, multiply, transformPoint, translation, type Matrix, type Rect } from '../../core/paint/scene.ts';
import { caretAt, endOf, lineAt, offsetAt, selectionRects as rectsOf, type Line, type ParagraphLayout } from '../../core/text/layout.ts';
import { blockStarts, locate } from '../../core/text/text.ts';
import type { Note } from '../model.ts';
import { areasOf, areasWith, cellColumns, cellsOf, rootsOf, tablesOf, type TextArea } from './areas.ts';
import type { WordLayout } from './layout.ts';
import type { PageNumber } from './format.ts';
import type { LinkedBox } from './linked.ts';
import type { Cursor, LaidPage, ParagraphFragment, StoryFragment } from './types.ts';

interface AreaOnPage {
  readonly area: TextArea;
  readonly page: LaidPage;
}

export interface PlacedPosition extends TextPosition {
  readonly side: -1 | 1;
}
export interface CaretPlace {
  readonly page: number;
  readonly x: number;                      // its upper end
  readonly y: number;
  readonly height: number;
  readonly angle: number;                  // of the text, in degrees clockwise: 0, except in what is turned
  readonly rtl: boolean;
}
// Rectangles as the text sees them; `matrix` takes them to the page.
export interface PlacedRects {
  readonly page: number;
  readonly matrix: Matrix;
  readonly rects: readonly Rect[];
}

// ---- from points to positions ----

// The position nearest to a point of a page. `part` keeps it within the body, say, while that is being edited.
export function positionAt(layout: WordLayout, page: number, x: number, y: number, part?: TextArea['kind']): PlacedPosition | undefined {
  const laid = layout.pageAt(page);
  if (!laid) return undefined;
  const all = [...areasOf(layout.context, laid)].filter((area) => !part || rootOf(area).kind === part);
  const hit = all.findLast((area) => distance(area, x, y) === 0);
  const roots = all.filter((area) => !area.parent && (part || area.kind === 'body'));
  const area = hit ?? nearest(roots, x, y);
  return area && positionIn(layout, area, ...toArea(area, x, y));
}

// The nearest one in a text that somebody writes in already: that of a title in a chart, say, which `positionAt` does not lead to.
export function positionWithin(layout: WordLayout, path: Path, page: number, x: number, y: number): PlacedPosition | undefined {
  const laid = layout.pageAt(page), area = laid && nearest([...areasWith(layout.context, laid, path)], x, y);
  return area && positionIn(layout, area, ...toArea(area, x, y));
}

const toArea = (area: TextArea, x: number, y: number): [number, number] => transformPoint(invertMatrix(area.matrix), x, y);
const outside = (value: number, from: number, length: number): number => Math.max(from - value, 0, value - from - length);

function distance(area: TextArea, x: number, y: number): number {
  const [left, top] = toArea(area, x, y), { box } = area;
  return Math.hypot(outside(left, box.x, box.width), outside(top, box.y, box.height));
}
const nearest = (areas: readonly TextArea[], x: number, y: number): TextArea | undefined =>
  areas.reduce<{ area?: TextArea; away: number }>((best, area) => {
    const away = distance(area, x, y);
    return away < best.away ? { area, away } : best;
  }, { away: Infinity }).area;

function rootOf(area: TextArea): TextArea {
  while (area.parent) area = area.parent;
  return area;
}

function positionIn(layout: WordLayout, area: TextArea, x: number, y: number): PlacedPosition | undefined {
  const { fragment, path } = area, { blocks, fromLeft } = fragment;
  let i = -1;
  for (let index = blocks.length - 1; index >= 0; index--) {
    const block = blocks[index]!;
    if (block.type === 'empty') continue;
    i = index;
    if (fromLeft ? y < block.y + block.height : block.y <= y) break;
  }
  const block = blocks[i];
  if (!block || block.type === 'empty') return { path, offset: blockStarts(fragment.text)[Math.min(fragment.from.block, fragment.text.blocks.length - 1)]!, side: 1 };
  if (block.type === 'table') {
    const table = [...tablesOf(area)].find((entry) => entry.table === block)!, [pageX, pageY] = transformPoint(area.matrix, x, y);
    const whole = nearest([...cellsOf(table, area)], pageX, pageY);
    const cell = whole?.fragment.columns ? nearest([...cellColumns(whole)], pageX, pageY) : whole;
    return cell && positionIn(layout, cell, ...toArea(cell, pageX, pageY));
  }
  const { lines } = block.layout, first = lines[block.first]!, last = lines[block.last - 1]!;
  const top = fromLeft ? last : first, bottom = fromLeft ? first : last;
  const down = Math.min(Math.max(y - topOf(block), top.top), bottom.top + bottom.height - 0.01);
  const { offset, side } = offsetAt(block.layout, x - block.x, down, layout.context.fonts);
  return { path, offset: blockStarts(fragment.text)[fragment.from.block + i]! + offset, side };
}

// The paragraph a position is in, as it is laid out, and the matrix from there to the page. core/math finds places within
// equations in it, as others may in objects of their own.
export interface PlacedParagraph {
  readonly page: number;
  readonly start: number;                  // its offset in the text
  readonly layout: ParagraphLayout;
  readonly matrix: Matrix;
}
export function placedParagraph(layout: WordLayout, position: TextPosition, side: -1 | 1 = 1, page?: number): PlacedParagraph | undefined {
  const found = find(layout, position, side, page);
  if (!found) return undefined;
  const { area, paragraph, start } = found;
  return { page: found.page.index, start, layout: paragraph.layout, matrix: multiply(area.matrix, translation(paragraph.x, topOf(paragraph))) };
}

// ---- from positions to places ----

interface Found {
  readonly page: LaidPage;
  readonly area: TextArea;
  readonly paragraph: ParagraphFragment;
  readonly start: number;                  // of the paragraph in the text
  readonly line: Line;
}

// On one of these pages only, if some are given: whether it is there is known without a layout of those before it.
export function caret(layout: WordLayout, position: TextPosition, side: -1 | 1 = 1, page?: number, pages?: readonly LaidPage[]): CaretPlace | undefined {
  const found = find(layout, position, side, page, pages);
  if (!found) return undefined;
  const { area, paragraph, start } = found, { layout: lines } = paragraph;
  const { x, y, height, rtl } = caretAt(lines, position.offset - start, layout.context.fonts, side);
  const [left, top] = transformPoint(area.matrix, paragraph.x + x, topOf(paragraph) + y);
  return { page: found.page.index, x: left, y: top, height, rtl, angle: (Math.atan2(area.matrix[1], area.matrix[0]) * 180) / Math.PI };
}

// Where the first line of a layout would be, if all of it were here.
const topOf = (paragraph: ParagraphFragment): number => paragraph.y + paragraph.textTop - paragraph.layout.lines[paragraph.first]!.top;

// `page`: which one to look at first, for a header is on many.
function find(layout: WordLayout, { path, offset }: TextPosition, side: -1 | 1, preferred?: number, pages: Iterable<LaidPage> = pagesWith(layout, path, offset, preferred)): Found | undefined {
  // The editor asks about all the pages already laid out, often for each keystroke on the last one.
  if (pages === layout.pages && path.length === 1 && path[0] === 'body') pages = pagesAt(layout, path, offset, true);
  for (const page of pages) {
    for (const area of areasWith(layout.context, page, path)) {
      const paragraph = paragraphAt(area, offset, side);
      if (paragraph) return { page, area, ...paragraph };
    }
  }
  return undefined;
}

function paragraphAt({ fragment }: TextArea, offset: number, side: -1 | 1): Pick<Found, 'paragraph' | 'start' | 'line'> | undefined {
  const starts = blockStarts(fragment.text), { from, blocks } = fragment;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const paragraph = blocks[i]!, start = starts[from.block + i]!;
    if (paragraph.type !== 'paragraph' || start > offset) continue;
    const { lines } = paragraph.layout, own = offset - start, index = lineAt(paragraph.layout, own, side);
    if (index < paragraph.first || index >= paragraph.last || own > lines.at(-1)!.end) return undefined;
    return { paragraph, start, line: lines[index]! };
  }
  return undefined;
}

// The pages a text, or a place in the body, may be on. Lays out as many as it takes to know.
function* pagesWith(layout: WordLayout, path: Path, offset: number, preferred?: number): Generator<LaidPage> {
  const wanted = preferred === undefined ? undefined : layout.pageAt(preferred);
  if (wanted) yield wanted;
  const boxes = boxesWith(layout, path);
  if (boxes.length < 2) yield* pagesAt(layout, path, offset);
  else yield* new Set(boxes.flatMap((box) => [...pagesAt(layout, box.path, 0)]));
}

function* pagesAt(layout: WordLayout, path: Path, offset: number, laidOnly = false): Generator<LaidPage> {
  const { body } = layout.document, inNote = path[0] === 'body' && path.length > 1 ? noteIn(layout, path)?.note : undefined;
  if (path[0] !== 'body' || inNote) {
    for (let i = 0, page; (page = layout.pageAt(i)); i++) {
      if (inNote ? page.notes.some(({ note }) => note === inNote) : [page.header, page.footer].some((part) =>
        part?.id === path[1])) yield page;
    }
    return;
  }
  // A single paragraph can span hundreds of pages. Search by its actual text offset, including the two sides
  // of a line break. For a nested text keep all the pages of its enclosing block, e.g. every row of a table.
  const { pages } = layout, starts = blockStarts(body), nested = path.length > 1, wanted = nested ? starts[locate(body, path[1] as number).index]! : offset;
  const compare = (at: Cursor): number => (starts[at.block] ?? Infinity) + (nested ? 0 : at.offset ?? 0) - wanted;
  while (!laidOnly && !layout.complete && (!pages.length || compare(pages.at(-1)!.next!.at) <= 0)) layout.pageAt(pages.length);
  if (!pages.length) return;
  let low = 0, high = pages.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (compare(pages[middle]!.start.at) <= 0) low = middle;
    else high = middle - 1;
  }
  let first = low;
  while (first > 0 && compare(pages[first]!.start.at) === 0) first--;
  for (let i = first; i <= low; i++) yield pages[i]!;
}

// The note whose text a path leads into.
function noteIn({ document }: WordLayout, path: Path): { readonly note: Note; readonly position: TextPosition } | undefined {
  for (let end = path.indexOf('content'); end > 0; end = path.indexOf('content', end + 1)) {
    const value = get(document, path.slice(0, end)) as { readonly type?: string } | undefined;
    if (value?.type === 'footnote' || value?.type === 'endnote') return { note: value as Note, position: { path: path.slice(0, end - 1), offset: path[end - 1] as number } };
  }
  return undefined;
}

// A note uses the page of its mark even if its text continues on another page
// or stands at the end of the book (word-page-fields.docx PF7h, PF7i, PF8a/b).
export function pageForField(layout: WordLayout, path: Path, offset: number): number | undefined {
  const note = path.length > 1 && path[0] === 'body' ? noteIn(layout, path) : undefined;
  const page = find(layout, note?.position ?? { path, offset }, 1)?.page.index;
  if (page !== undefined || path[0] !== 'body' || path.length !== 1) return page;
  // A hidden paragraph has no caret of its own. Its bookmark goes with the
  // first text that follows, even at a page break (word-hidden-paragraphs HP3).
  const { body } = layout.document;
  let next = locate(body, offset).index + 1;
  while (next < body.blocks.length && layout.context.source.body.format(next).kind === 'empty') next++;
  return next < body.blocks.length ? find(layout, { path, offset: blockStarts(body)[next]! }, 1)?.page.index : undefined;
}

// A field or bookmark before a chapter heading is still in the old chapter,
// even if the page header already gives the new one.
export function numberForField(layout: WordLayout, page: LaidPage, path: Path, offset: number): PageNumber {
  if (!page.section.props.pageNumbers?.chapterStyle || path[0] !== 'body') return page.number;
  const index = locate(layout.document.body, typeof path[1] === 'number' ? path[1] : offset).index;
  return layout.context.source.pageNumber(page.number.value, page.section.props, Math.max(page.start.at.block, index));
}

// The boxes that show a text, if they are linked.
function boxesWith({ document, context }: WordLayout, path: Path): readonly LinkedBox[] {
  const shape = path.at(-1) === 'text' ? get(document, path.slice(0, -1)) as Shape | undefined : undefined;
  return shape?.textFlow ? context.source.linked(shape) : [];
}

// What a selection from one offset of a text to another covers. Tables within it are covered whole.
export function selectionRects(layout: WordLayout, path: Path, from: number, to: number,
  pages: Iterable<LaidPage> = pagesBetween(layout, path, from, to)): PlacedRects[] {
  const found: PlacedRects[] = [];
  for (const page of pages) {
    for (const { fragment, matrix } of areasWith(layout.context, page, path)) {
      const starts = blockStarts(fragment.text), rects: Rect[] = [];
      for (const [i, block] of fragment.blocks.entries()) {
        const start = starts[fragment.from.block + i]!;
        if (start >= to) break;
        if (block.type === 'table' && start >= from) rects.push({ x: block.x, y: block.y, width: block.width, height: block.height });
        if (block.type !== 'paragraph') continue;
        const { lines } = block.layout, first = lines[block.first]!, last = lines[block.last - 1]!, top = topOf(block);
        const low = Math.max(from - start, first.start), high = Math.min(to - start, block.last === lines.length ? Infinity : last.end);
        if (low >= high) continue;
        const above = fragment.fromLeft ? last : first, below = fragment.fromLeft ? first : last;
        for (const rect of rectsOf(block.layout, low, high, layout.context.fonts)) {
          if (rect.y >= above.top - 0.01 && rect.y < below.top + below.height) rects.push({ ...rect, x: block.x + rect.x, y: top + rect.y });
        }
      }
      if (rects.length) found.push({ page: page.index, matrix, rects });
    }
  }
  return found;
}

function* pagesBetween(layout: WordLayout, path: Path, from: number, to: number): Generator<LaidPage> {
  if (path.length > 1) return yield* pagesWith(layout, path, from);
  const first = pagesWith(layout, path, from).next().value as LaidPage | undefined;
  let last = first;
  for (const page of pagesWith(layout, path, to)) last = page;
  if (first && last) for (let i = first.index; i <= last.index; i++) yield layout.pages[i]!;
}

// ---- moving about ----

// Where the line of a position begins and ends.
export function lineEdges(layout: WordLayout, position: TextPosition, side: -1 | 1 = 1,
  page?: number): { readonly start: PlacedPosition; readonly end: PlacedPosition } | undefined {
  const found = find(layout, position, side, page);
  if (!found) return undefined;
  // A line may begin within an equation: the caret of the text is then before or after all of that.
  const { line, start } = found, { path } = position;
  return { start: { path, offset: start + Math.ceil(line.start), side: 1 }, end: { path, offset: start + endOf(line).offset, side: -1 } };
}

// Where lines begin after one offset of a text and before another, for whoever has it read aloud line by line.
export function lineStarts(layout: WordLayout, path: Path, from: number, to: number): number[] {
  const found = new Set<number>();         // a header is on many pages
  for (const page of pagesBetween(layout, path, from, to)) {
    for (const { fragment: { text, from: { block }, blocks } } of areasWith(layout.context, page, path)) {
      const starts = blockStarts(text);
      for (const [i, paragraph] of blocks.entries()) {
        const start = starts[block + i]!;
        if (paragraph.type !== 'paragraph' || start >= to || start + paragraph.layout.lines.at(-1)!.end < from) continue;
        for (const line of paragraph.layout.lines.slice(paragraph.first, paragraph.last)) found.add(start + Math.ceil(line.start));
      }
    }
  }
  return [...found].filter((offset) => offset > from && offset < to).sort((a, b) => a - b);
}

const STEP = 4; // points: less than any line is high

// A line up or down, to the place nearest `x`, which the caller keeps while the arrow is pressed again.
export function moveLine(layout: WordLayout, position: TextPosition, direction: -1 | 1, side: -1 | 1 = 1, x?: number,
  page?: number): (PlacedPosition & { readonly x: number; readonly page: number }) | undefined {
  const found = find(layout, position, side, page), from = found && caret(layout, position, side, found.page.index);
  if (!found || !from) return undefined;
  let area = found.area;
  // Leave a cell for the row below, unless its text carries on in another column.
  while (area.parent && area.kind === 'cell') {
    if (area.column !== undefined && area.parent.fragment.columns?.[area.column + direction]) break;
    area = area.parent;
  }
  const goal = toArea(area, x ?? from.x, from.y), [, top] = toArea(area, from.x, from.y), here = found;
  const before = area.fragment.fromLeft ? area.fragment.height - top - from.height : top;
  let y = direction > 0 ? before + from.height + 1 : before - 1;
  for (let current: AreaOnPage | undefined = { area, page: found.page }; current;) {
    const { height, fromLeft } = current.area.fragment;
    for (; y > -STEP && y < height + STEP; y += direction * STEP) {
      const next = positionIn(layout, current.area, goal[0], Math.min(Math.max(fromLeft ? height - y : y, 0), height));
      if (!next) break;
      const at = find(layout, next, next.side, current.page.index);
      const same = at && at.line === here.line && at.paragraph === here.paragraph, ahead = at && isAhead(here, at, direction);
      if (at && !same && ahead) return { ...next, x: x ?? from.x, page: at.page.index };
    }
    current = beyond(layout, current, direction);
    if (current) y = direction > 0 ? 0 : current.area.fragment.height;
  }
  return undefined;
}

// A line further up or down on the page, or on another page or column.
function isAhead(from: Found, to: Found, direction: -1 | 1): boolean {
  if (from.page !== to.page || from.area.part !== to.area.part || from.area.column !== to.area.column || rootOf(from.area).fragment !== rootOf(to.area).fragment) return true;
  const place = ({ area, paragraph, line }: Found): number =>
    transformPoint(area.matrix, 0, topOf(paragraph) + line.top + line.baseline)[1];
  return (place(to) - place(from)) * direction > 0.5 || from.area.matrix[0] === 0;
}

// The column of the body that text goes on in, or the box if it is in linked ones.
function beyond(layout: WordLayout, { area, page }: AreaOnPage, direction: -1 | 1): AreaOnPage | undefined {
  const { part, column } = area;
  if (column !== undefined) {
    if (area.kind === 'cell' && area.parent) {
      const next = [...cellColumns(area.parent)][column + direction];
      return next && { area: next, page };
    }
    const sibling = [...areasWith(layout.context, page, area.path)].find((one) => one.part === part && one.column === column + direction);
    if (sibling) return { area: sibling, page };
  }
  if (part !== undefined) return [...placesOf(layout, area.path)].filter((place) => place.area.part === part + direction).at(direction > 0 ? 0 : -1);
  if (area.kind !== 'body') return undefined;
  const columns = (laid: LaidPage): TextArea[] => [...rootsOf(layout.context, laid)].filter(({ kind }) => kind === 'body');
  const own = columns(page), next = own[own.findIndex(({ fragment }) => fragment === area.fragment) + direction];
  if (next) return { area: next, page };
  for (let i = page.index + direction, laid; i >= 0 && (laid = layout.pageAt(i)); i += direction) {
    const first = columns(laid).at(direction > 0 ? 0 : -1);
    if (first) return { area: first, page: laid };
  }
  return undefined;
}

// Everywhere a text is.
function* placesOf(layout: WordLayout, path: Path): Generator<AreaOnPage> {
  for (const page of pagesWith(layout, path, 0)) {
    for (const area of areasWith(layout.context, page, path)) yield { area, page };
  }
}

// Into a shape, to the start of the text that is in it.
export function enterShape(layout: WordLayout, path: Path): PlacedPosition | undefined {
  const shape = get(layout.document, path) as Drawing | undefined;
  const boxes = shape?.type === 'shape' ? layout.context.source.linked(shape) : [];
  const part = boxes.findIndex((box) => box.shape === shape), text = [...(boxes[0]?.path ?? path), 'text'];
  const place = [...placesOf(layout, text)].find(({ area }) => part < 0 || area.part === part);
  return place && { path: text, offset: startOf(place.area.fragment), side: 1 };
}

const startOf = ({ text, from }: StoryFragment): number => blockStarts(text)[from.block]! + (from.offset ?? 0);

// Out of the shape a position is in, to before or after the place in the text that it is anchored at.
export function leaveShape(layout: WordLayout, position: TextPosition, direction: -1 | 1, side: -1 | 1 = 1): PlacedPosition | undefined {
  const { part } = find(layout, position, side)?.area ?? {}, boxes = boxesWith(layout, position.path);
  const path = (part === undefined ? undefined : boxes[part]?.path) ?? position.path, at = path.lastIndexOf('drawing') - 1;
  if (at < 0) return undefined;
  const offset = path[at] as number, before: Path = path.slice(0, at);
  return direction > 0 ? { path: before, offset: offset + 1, side: -1 } : { path: before, offset, side: 1 };
}

// A page up or down, to the same place on it.
export function movePage(layout: WordLayout, position: TextPosition, direction: -1 | 1, side: -1 | 1 = 1,
  x?: number): (PlacedPosition & { readonly x: number; readonly page: number }) | undefined {
  const from = caret(layout, position, side), page = from && layout.pageAt(from.page + direction);
  if (!from || from.page + direction < 0 || !page) return undefined;
  const next = positionAt(layout, page.index, x ?? from.x, from.y + from.height / 2, 'body');
  return next && { ...next, x: x ?? from.x, page: page.index };
}
