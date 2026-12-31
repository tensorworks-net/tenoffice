// The changes that have been tracked: which there are, going from one to the next, and accepting or rejecting them.
import { applyAll, type Op, type Path } from '../../core/document/op.ts';
import { setProps } from '../../core/document/patch.ts';
import { append } from '../../core/lists.ts';
import { applyDelta, mapOffset, offsetsAfter, type Delta, type Patch } from '../../core/text/delta.ts';
import {
  deletion, deltaOf, difference, isCaret, isMarker, lastMark, lookOf, mapSelection, markersIn, paragraphEnd, piecesIn, select, textOf, textsIn,
  type Piece, type Splice, type TextEdit, type TextRange, type TextSelection,
} from '../../core/text/edit/index.ts';
import type { CharacterProps, ParagraphProps, Revision } from '../../core/text/properties.ts';
import { embedAt, isParagraph, locate, textLength, type Block, type Embed, type Paragraph, type RichText } from '../../core/text/text.ts';
import { gridCells } from '../layout/grid.ts';
import { mathRevisions, settleMath, type MathRevisionKind } from '../../core/math/revisions.ts';
import { sectionOf, type CellProps, type MathEmbed, type RowProps, type SectionProps, type Table, type TableProps, type WordDocument } from '../model.ts';
import { isNested } from './check.ts';
import { cellsIn, rangesOf, selectCells, selectedCells } from './cells.ts';
import { compare, type Place } from './order.ts';
import { whole } from './whole.ts';
import { setCell, setRow, spanPatch, widthBetween } from './tables/parts.ts';

export type RevisionKind = 'inserted' | 'deleted' | 'movedFrom' | 'movedTo' | 'formatChange';
export const REVISIONS: readonly RevisionKind[] = ['inserted', 'deleted', 'movedFrom', 'movedTo', 'formatChange'];

// A stretch of text, or a table by where it is in the text around it. The last section is behind the end of the body.
export interface RevisionAt extends TextRange {
  readonly kind: RevisionKind;
  readonly of: 'text' | 'paragraph' | 'section' | 'table' | 'row' | 'cell' | 'equation'; // the last: within one
  readonly row?: number;
  readonly cell?: number;
  readonly revision: Revision;
}

type Marked = { readonly [K in RevisionKind]?: Revision };

// ---- which there are ----

// All of them, in the order of the document. What one person did in one go is one, even if it looks different in places.
export function revisionsIn(document: WordDocument): RevisionAt[] {
  const found: RevisionAt[] = [];
  for (const { path, text } of textsIn(document)) {
    const last = new Map<string, number>(); // where in `found` the one is that may go on
    const add = (of: RevisionAt['of'], props: Marked, { offset, length }: Pick<Piece, 'offset' | 'length'>, joins = false): void => {
      for (const kind of REVISIONS) {
        const revision = props[kind];
        if (!revision) continue;
        const key = `${of} ${kind}`, at = last.get(key), before = at === undefined ? undefined : found[at]!;
        if (joins && before?.to === offset && isSame(before.revision, revision)) found[at!] = { ...before, to: offset + length };
        else last.set(key, found.push({ path, from: offset, to: offset + length, kind, of, revision }) - 1);
      }
    };
    for (const piece of piecesIn(text, 0, textLength(text))) {
      const { props, mark, paragraph, embed, offset } = piece;
      add('text', props, piece, true);
      if (mark) add('paragraph', paragraph!.props as Marked, piece);
      if (mark && sectionOf(paragraph!.props)) add('section', sectionOf(paragraph!.props) as Marked, piece);
      if (embed?.type === 'table') for (const one of inTable(path, offset, embed as Table)) found.push(one);
      if (embed?.type === 'math') append(found, mathRevisions((embed as MathEmbed).omml).map((one): RevisionAt => ({ path, from: offset, to: offset + 1, of: 'equation', ...one })));
    }
  }
  if (document.section.formatChange) {
    const end = textLength(document.body);
    found.push({ path: ['body'], from: end, to: end, kind: 'formatChange', of: 'section', revision: document.section.formatChange });
  }
  return found.map((one) => ({ one, start: startOf(one) })).sort((a, b) => compare(a.start, b.start)).map(({ one }) => one);
}

// Whether there are any, which is known as soon as the first of them is found.
export function hasRevisions(document: WordDocument): boolean {
  const isMarked = (props: object | undefined): boolean => props !== undefined && REVISIONS.some((kind) => (props as Marked)[kind] !== undefined);
  if (document.section.formatChange) return true;
  for (const { path, text } of textsIn(document)) {
    for (const { props, mark, paragraph, embed, offset } of piecesIn(text, 0, textLength(text))) {
      if (isMarked(props) || (mark && (isMarked(paragraph!.props) || isMarked(sectionOf(paragraph!.props)))) || (embed?.type === 'table' && inTable(path, offset, embed as Table).length)
        || (embed?.type === 'math' && mathRevisions((embed as MathEmbed).omml).length)) return true;
    }
  }
  return false;
}

const isSame = (a: Revision, b: Revision): boolean => a.author === b.author && a.date === b.date;

function inTable(path: Path, from: number, table: Table): RevisionAt[] {
  const found: RevisionAt[] = [];
  const add = (props: Marked, where: Pick<RevisionAt, 'of' | 'row' | 'cell'>): void => {
    for (const kind of REVISIONS) if (props[kind]) found.push({ path, from, to: from + 1, kind, ...where, revision: props[kind] });
  };
  // The old grid belongs to the table's formatting change. A grid on its own has no author or date.
  add(table.previousColumns && !table.props.formatChange ? { formatChange: {} } : table.props as Marked, { of: 'table' });
  for (const [row, { props, cells }] of table.rows.entries()) {
    add(props as Marked, { of: 'row', row });
    for (const [cell, { props }] of cells.entries()) add(props as Marked, { of: 'cell', row, cell });
  }
  return found;
}

// ---- order ----

const startOf = ({ path, from, row, cell }: RevisionAt): Place => [...path, from, ...(row === undefined ? [] : ['rows', row, ...(cell === undefined ? [] : ['cells', cell])])];
const endOf = ({ path, to, row, cell }: RevisionAt): Place => (row === undefined ? [...path, to] : [...path, to - 1, 'rows', row, 'cells', cell ?? Infinity, Infinity]);

// Those that a selection touches: of a stretch of text the part that is selected, at a caret the whole of the innermost.
export function revisionsAt(document: WordDocument, selection: TextSelection, all = revisionsIn(document)): RevisionAt[] {
  const cells = selectedCells(document, selection), key = (path: Path): string => path.join('/');
  if (isCaret(selection)) {
    const { path, offset } = selection.focus, here = key(path);
    const touching = all.filter((one) => one.row === undefined && one.of !== 'table' && key(one.path) === here && one.from <= offset && offset <= one.to);
    if (touching.length || !cells) {
      const inside = touching.filter(({ to }) => offset < to);
      return inside.length ? inside : touching;
    }
  }
  const ranges = new Map(rangesOf(document, selection).map((range) => [key(range.path), range]));
  const covered = new Set(cells ? [...cellsIn(cells, true)].flatMap(({ row, cell }) => [key([...cells.path, row]), key([...cells.path, row, cell])]) : []);
  return all.flatMap((one): RevisionAt[] => {
    if (cells && one.row !== undefined && covered.has(key([...one.path, one.from, one.row, ...(one.cell === undefined ? [] : [one.cell])]))) return [one];
    const range = ranges.get(key(one.path));
    if (!range || one.from >= range.to || one.to <= range.from) return [];
    return [one.of === 'text' ? { ...one, from: Math.max(one.from, range.from), to: Math.min(one.to, range.to) } : one];
  });
}

export function nextRevision(document: WordDocument, selection: TextSelection, direction: -1 | 1): TextSelection | undefined {
  const { anchor, focus } = selection, ends: Place[] = [anchor, focus].map(({ path, offset }) => [...path, offset]);
  const [start, end] = compare(ends[0]!, ends[1]!) <= 0 ? ends : ends.toReversed(), all = revisionsIn(document);
  const next = direction > 0 ? all.find((one) => compare(startOf(one), end!) >= 0) : all.findLast((one) => compare(endOf(one), start!) <= 0);
  return next && selectRevision(document, next);
}

export function selectRevision(document: WordDocument, { path, from, to, row, cell }: RevisionAt): TextSelection {
  if (row === undefined) return select(path, from, to);
  const table = embedAt(textOf(document, path), from) as Table, place = cell === undefined ? undefined : gridCells(table)[row]![cell]!;
  const columns = place ? { left: place.column, right: place.column + place.span } : { left: 0, right: Infinity };
  return selectCells(document, [...path, from], { top: row, bottom: row + 1, ...columns }) ?? select(path, from, to);
}

// ---- accepting and rejecting ----

// Those of the selection (`revisionsAt`), of one author, or all.
export const acceptRevisions = (document: WordDocument, selection: TextSelection, which: readonly RevisionAt[] = revisionsIn(document)): TextEdit =>
  resolve(document, selection, which, true);
export const rejectRevisions = (document: WordDocument, selection: TextSelection, which: readonly RevisionAt[] = revisionsIn(document)): TextEdit =>
  resolve(document, selection, which, false);

function resolve(document: WordDocument, selection: TextSelection, which: readonly RevisionAt[], accept: boolean): TextEdit {
  const byText = new Map<string, RevisionAt[]>();
  for (const one of which) {
    const key = one.path.join('/'), list = byText.get(key);
    if (list) list.push(one);
    else byText.set(key, [one]);
  }
  // The texts within others first: they are where they are as long as those around them do not change.
  const texts = [...byText.values()].sort((a, b) => b[0]!.path.length - a[0]!.path.length || compare(b[0]!.path, a[0]!.path));
  const ops = texts.flatMap((list) => inText(document, list[0]!.path, list, accept));
  return whole(document, { ops, selection: mapSelection(selection, ops, document) });
}

const goes = (kind: RevisionKind, accept: boolean): boolean => (accept ? kind === 'deleted' || kind === 'movedFrom' : kind === 'inserted' || kind === 'movedTo');

function inText(document: WordDocument, path: Path, list: readonly RevisionAt[], accept: boolean): Op[] {
  const ops: Op[] = [], gone: TextRange[] = [], end = textLength(textOf(document, path));
  let text = textOf(document, path);
  const change = (splices: readonly Splice[]): Delta => {
    const delta = deltaOf(splices);
    if (delta.some((item) => !('retain' in item) || item.props || item.paragraph)) {
      ops.push({ path, delta });
      text = applyDelta(text, delta);
    }
    return delta;
  };

  const tables = new Map<number, RevisionAt[]>(), equations = new Map<number, RevisionAt[]>();
  for (const one of list) {
    const holders = one.of === 'equation' ? equations : one.of === 'table' || one.of === 'row' || one.of === 'cell' ? tables : undefined;
    if (holders) {
      const its = holders.get(one.from);
      if (its) its.push(one);
      else holders.set(one.from, [one]);
    } else if (one.of === 'section' && one.from === end) append(ops, lastSection(document, accept));
  }
  for (const [offset, its] of tables) {
    const done = inOneTable(embedAt(text, offset) as Table, its, accept);
    if (done) append(ops, done.map((op) => ({ ...op, path: [...path, offset, ...op.path] })));
    else gone.push({ path, from: offset, to: offset + 1 });
  }

  for (const [offset, its] of equations) {
    const omml = settleMath((embedAt(text, offset) as MathEmbed).omml, accept, its.map(({ kind, revision }) => ({ kind: kind as MathRevisionKind, revision })));
    if (omml === undefined) gone.push({ path, from: offset, to: offset + 1 });
    else append(ops, setProps<MathEmbed>(document, [...path, offset], { omml }));
  }

  // One kind after the other, for they may overlap. Offsets stay the same until something goes.
  const pieces = (one: RevisionAt): Piece[] => [...piecesIn(text, one.from, one.to)];
  const formats = (of: RevisionAt['of']): RevisionAt[] => list.filter((one) => one.of === of && one.kind === 'formatChange' && one.from < end);
  change(formats('text').flatMap(pieces).flatMap(({ offset, length, props }): Splice[] =>
    (props.formatChange ? [{ at: offset, retain: length, props: settled<CharacterProps>(props, accept) }] : [])));
  change(formats('paragraph').flatMap(pieces).flatMap(({ offset, paragraph }): Splice[] =>
    (paragraph?.props.formatChange ? [{ at: offset, retain: 1, paragraph: settled<ParagraphProps>(paragraph.props, accept, ['section']) }] : [])));
  change(formats('section').flatMap(pieces).flatMap(({ offset, paragraph }): Splice[] => {
    const section = paragraph && sectionOf(paragraph.props);
    return section?.formatChange ? [{ at: offset, retain: 1, paragraph: { section: settledSection(section, accept) } }] : [];
  }));
  for (const kind of REVISIONS) {
    const its = list.filter((one) => one.of === 'text' && one.kind === kind && kind !== 'formatChange');
    if (goes(kind, accept)) for (const one of its) gone.push(one);
    else change(its.map(({ from, to }) => ({ at: from, retain: to - from, props: { [kind]: null } })));
  }
  const settledMoves = movesWithout(text, gone, list), deltas = remove(gone);
  change(settledMoves.flatMap((offset) => {
    const at = deltas.reduce<number | undefined>((at, delta) => (at === undefined ? at : mapOffset(delta, at, 1, true)), offset);
    return at === undefined ? [] : [{ at, delete: 1 }];
  }));
  return ops;

  // What has no end of a paragraph and no markers in it or beside it just goes, all at once. With the rest, one may depend on
  // the next, for paragraphs that join may join with others that do. So it goes in rounds, each with those that share no
  // paragraph: if every one joins two, that leaves half of them for the next.
  function remove(ranges: readonly TextRange[]): Delta[] {
    const all = withHolders(text, joined(text, ranges)).map((range) => fromStart(text, range)), isSimpleOne = all.map(({ from, to }) => isSimple(text, from, to)), deltas: Delta[] = [];
    const go = (splices: readonly Splice[], left: readonly TextRange[]): TextRange[] => {
      const delta = change(splices), after = offsetsAfter(delta);
      deltas.push(delta);
      return left.map((range) => ({ ...range, from: after(range.from, 1), to: after(range.to, -1) })).filter(({ from, to }) => from < to);
    };
    const simple = all.flatMap(({ from, to }, i) => (isSimpleOne[i] ? [{ at: from, delete: to - from }] : []));
    let left = go([...simple, ...halvesApart(text, all).map((at) => ({ at, delete: 1 }))], all.filter((_, i) => !isSimpleOne[i]));
    while (left.length) {
      const kept: Splice[] = [], splices: Splice[] = [], later: TextRange[] = [];
      let last = -1; // the last paragraph that those of this round touch
      for (const range of left) {
        if (locate(text, range.from).index <= last) later.push(range);
        else {
          last = locate(text, range.to).index;
          const its = removal(text, range, accept);
          for (const splice of its.kept) kept.push(splice); // there may be more than a call takes
          for (const splice of its.splices) splices.push(splice);
        }
      }
      change(kept);
      left = go(splices, later);
    }
    return deltas;
  }
}

// What takes out a stretch, and what no longer marks that of it which has to stay, such as the last mark of a text or half of a pair.
function removal(text: RichText, { from, to }: TextRange, accept: boolean): { readonly splices: readonly Splice[]; readonly kept: readonly Splice[] } {
  // At the end of a text whole paragraphs go with the controls around them, after another that stays: nothing has to end there.
  const isEnding = to === textLength(text) && to > lastMark(text) + 1 && locate(text, from).offset === 0 && paragraphBefore(text, from);
  if (isEnding && markersIn(text).pairs.every(({ start, end }) => start >= from === end >= from)) return { splices: [{ at: from, delete: to - from }], kept: [] };
  const splices = deletion(text, from, to, false, true).filter((splice) => accept || !('retain' in splice)), deleted = new Set(splices.flatMap((splice) => ('delete' in splice ? [splice.at] : [])));
  // Paragraphs at the end of a text go with their marks. If there are places in one that goes, such as where a comment ends, they
  // move to the end of the paragraph before, whose mark goes in place of its own.
  const before = paragraphBefore(text, from), left = before ? [...piecesIn(text, before.next, to)].filter(({ offset }) => !deleted.has(offset)) : [];
  const own = left.findIndex(({ mark }) => mark), places = left.slice(0, own), last = left[own];
  let look: ReturnType<typeof lookOf>;
  if (before && last && places.every(({ embed }) => isPlace(embed)) && (places.length ? before.end + 1 === before.next : last.offset === lastMark(text))) {
    const gone = places.length ? before.end : last.offset;
    if (places.length) {
      const { section = null } = before.paragraph.props; // that of the one that goes ends with it
      look = lookOf(before.paragraph, last.paragraph!);
      if (section || last.paragraph!.props.section) look = { ...look, paragraph: { ...look?.paragraph, section } };
    }
    splices.push({ at: gone, delete: 1 });
    deleted.add(gone);
  }
  const stays = [...piecesIn(text, from, to)].filter(({ offset, props }) => !deleted.has(offset) && REVISIONS.some((kind) => goes(kind, accept) && props[kind]));
  const settled = accept ? { deleted: null, movedFrom: null } : { inserted: null, movedTo: null };
  return { splices, kept: stays.map(({ offset, length }) => ({ at: offset, retain: length, ...(offset === last?.offset && look), props: { ...(offset === last?.offset && look?.props), ...settled } })) };
}

const isPlace = (embed: Embed | undefined): boolean => embed !== undefined && isMarker(embed) && !embed.block && !isNested(embed);

// The stretches put together that touch, or have nothing but places such as bookmarks between them.
function joined(text: RichText, ranges: readonly TextRange[]): TextRange[] {
  const result: TextRange[] = [];
  for (const range of ranges.toSorted((a, b) => a.from - b.from || a.to - b.to)) {
    const last = result.at(-1);
    if (last && (range.from <= last.to || [...piecesIn(text, last.to, range.from)].every(({ embed, props }) => isPlace(embed) && !props.inserted && !props.deleted))) {
      result[result.length - 1] = { ...last, to: Math.max(last.to, range.to) };
    } else result.push(range);
  }
  return result;
}

// The one of the stretches, which are in their order, that an offset is in.
function rangeAt(ranges: readonly TextRange[], offset: number): TextRange | undefined {
  let low = 0, high = ranges.length; // the first that begins after it
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle]!.from <= offset) low = middle + 1;
    else high = middle;
  }
  const last = ranges[low - 1];
  return last && last.to > offset ? last : undefined;
}

// Bookmarks, comments and controls around paragraphs go if all that is in them does.
function withHolders(text: RichText, ranges: readonly TextRange[]): readonly TextRange[] {
  const found = new Map<number, TextRange>();
  const past = (at: number): number | undefined => {
    if (found.has(at)) return found.get(at)!.to;
    return rangeAt(ranges, at)?.to ?? (isPlace(embedAt(text, at)) ? at + 1 : undefined);
  };
  for (const { start, end, embed } of markersIn(text).pairs.toReversed()) { // those within others first
    if (end === start + 1 || (isNested(embed) && !embed.block)) continue;
    let at: number | undefined = start + 1;
    while (at !== undefined && at < end) at = past(at);
    if (at !== undefined) found.set(start, { path: [], from: start, to: end + 1 });
  }
  return found.size ? joined(text, [...ranges, ...found.values()]) : ranges;
}

// A paragraph that goes takes along the places at its beginning.
function fromStart(text: RichText, range: TextRange): TextRange {
  const { index, offset } = locate(text, range.from), start = range.from - offset, block = text.blocks[index];
  const isWhole = offset > 0 && isParagraph(block) && range.to > paragraphEnd(text, index) && [...piecesIn(text, start, range.from)].every(({ embed }) => isPlace(embed));
  return isWhole ? { ...range, from: start } : range;
}

// The paragraph before the one an offset is in, and where the two end and start. There may be ends of controls between them.
function paragraphBefore(text: RichText, at: number): { readonly paragraph: Paragraph; readonly end: number; readonly next: number } | undefined {
  const { index, offset } = locate(text, at);
  let before = index - 1;
  while (before >= 0 && isEnd(text.blocks[before]!)) before--;
  const paragraph = text.blocks[before];
  return isParagraph(paragraph) && !paragraph.open ? { paragraph, end: at - offset - (index - before), next: at - offset } : undefined;
}
const isEnd = (block: Block): boolean => isMarker(block) && block.type.endsWith('End');

function isSimple(text: RichText, from: number, to: number): boolean {
  const beside = [from - 1, to].some((offset) => {
    const embed = offset >= 0 && offset < textLength(text) ? embedAt(text, offset) : undefined;
    return embed !== undefined && isMarker(embed);
  });
  return !beside && [...piecesIn(text, from, to)].every(({ mark, embed }) => !mark && !(embed && (embed.block || isMarker(embed))));
}

// Both halves of fields and the like around something that stays. Each stretch alone would keep its half.
function halvesApart(text: RichText, ranges: readonly TextRange[]): number[] {
  return markersIn(text).pairs.flatMap(({ start, end, embed }) => {
    if (embed.block) return [];
    const at = rangeAt(ranges, start), other = at && rangeAt(ranges, end);
    return !other || other === at ? [] : [start, end];
  });
}

// The markers around what has moved, from here or to here, of which nothing is left to settle.
function movesWithout(text: RichText, gone: readonly TextRange[], list: readonly RevisionAt[]): number[] {
  const settled = list.filter(({ kind, of }) => of === 'text' && (kind === 'movedFrom' || kind === 'movedTo'));
  if (!settled.length) return [];
  const isIn = (ranges: readonly TextRange[], offset: number): boolean => ranges.some(({ from, to }) => from <= offset && offset < to);
  return markersIn(text).pairs.flatMap(({ start, end, embed }) => {
    const kind = embed.type === 'moveFromStart' ? 'movedFrom' : embed.type === 'moveToStart' ? 'movedTo' : undefined;
    if (!kind || !settled.some(({ from, to }) => from < end && to > start)) return [];
    return [...piecesIn(text, start + 1, end)].some(({ props, offset }) => props[kind] && !isIn(gone, offset)) ? [] : [start, end];
  });
}

// ---- formatting ----

// The change that leaves the properties as they are, or as they were before.
function settled<P extends { readonly formatChange?: Revision & { readonly before: P } }>(props: P, accept: boolean, apart: readonly (keyof P)[] = []): Patch<P> {
  const back = accept ? undefined : difference<P>(props, props.formatChange!.before, [...REVISIONS as readonly (keyof P)[], ...apart]);
  return { ...back, formatChange: null } as Patch<P>;
}

function settledSection(section: SectionProps, accept: boolean): SectionProps {
  const { formatChange, headers, footers, ...now } = section;
  return { ...(accept ? now : formatChange!.before), ...(headers && { headers }), ...(footers && { footers }) };
}

const lastSection = (document: WordDocument, accept: boolean): Op[] =>
  (document.section.formatChange ? setProps<SectionProps>(document, ['section'], settled<SectionProps>(document.section, accept, ['headers', 'footers'])) : []);

// ---- tables ----

// Paths are from the table down. Undefined if nothing is left of it.
function inOneTable(table: Table, list: readonly RevisionAt[], accept: boolean): Op[] | undefined {
  const ops: Op[] = [];
  let grid: readonly number[] | undefined;
  const rows = new Set<number>(), cells = table.rows.map(() => new Set<number>());
  for (const { of, kind, row, cell } of list) {
    if (of === 'table' && kind === 'formatChange' && table.previousColumns) {
      grid = table.previousColumns;
      if (!table.props.formatChange) continue;
    }
    if (goes(kind, accept)) {
      if (cell !== undefined) cells[row!]!.add(cell);
      else if (row !== undefined) rows.add(row);
      continue;
    }
    const at = of === 'table' ? ['props'] : of === 'row' ? ['rows', row!, 'props'] : ['rows', row!, 'cells', cell!, 'props'];
    const props = of === 'table' ? table.props : of === 'row' ? table.rows[row!]!.props : table.rows[row!]!.cells[cell!]!.props;
    type Any = TableProps & RowProps & CellProps & { readonly formatChange?: Revision & { readonly before: Any } };
    append(ops, setProps<Any>(table, at, kind === 'formatChange' ? settled<Any>(props as Any, accept) : { [kind]: null }));
  }
  for (const [row, its] of cells.entries()) if (its.size && its.size === table.rows[row]!.cells.length) rows.add(row);
  if (rows.size === table.rows.length) return undefined;

  if (cells.some(({ size }) => size)) append(ops, withoutColumns(table, rows, cells, !accept && !!grid));
  // A cell deletion can itself remove columns. Restore the exact old grid after those removals.
  if (grid) {
    ops.push({ path: ['previousColumns'], set: undefined });
    if (!accept) ops.push({ path: ['columns'], at: 0, remove: table.columns.length, insert: grid });
  }
  for (const [row, its] of cells.entries()) if (its.size && !rows.has(row)) removeRuns(ops, ['rows', row, 'cells'], [...its]);
  removeRuns(ops, ['rows'], [...rows]);
  // A merged cell whose beginning is gone, or no longer above it, begins in the first row that is left.
  if (!table.rows.some(({ cells }) => cells.some(({ props }) => props.merge === 'continue'))
    && !ops.some((op) => 'set' in op && op.set === 'continue' && op.path.at(-1) === 'merge')) return ops;
  const after = applyAll(table, ops);
  for (const [row, places] of gridCells(after).entries()) {
    for (const [cell, { rows: height }] of places.entries()) {
      if (height && after.rows[row]!.cells[cell]!.props.merge === 'continue') append(ops, setCell(after, [], row, cell, { merge: height > 1 ? 'start' : null }));
    }
  }
  return ops;
}

// One splice per stretch of cells, rows or columns, starting at the end so the earlier indices still hold.
function removeRuns(ops: Op[], path: Path, indices: number[]): void {
  indices.sort((a, b) => a - b);
  for (let i = indices.length - 1; i >= 0; i--) {
    const last = indices[i]!;
    while (i && indices[i - 1] === indices[i]! - 1) i--;
    ops.push({ path, at: indices[i]!, remove: last - indices[i]! + 1, insert: [] });
  }
}

// The columns that were theirs alone go too. A cell over such a column and others covers the others; one that has no other
// keeps its columns.
function withoutColumns(table: Table, rows: ReadonlySet<number>, cells: readonly ReadonlySet<number>[], restoringGrid: boolean): Op[] {
  const touched = new Set<number>(), ops: Op[] = [], staying: { readonly row: number; readonly cell: number; readonly column: number; readonly span: number }[] = [];
  for (const [row, places] of gridCells(table).entries()) {
    if (rows.has(row)) continue;
    for (const [cell, { column, span }] of places.entries()) {
      if (cells[row]!.has(cell)) for (let i = column; i < column + span; i++) touched.add(i);
      else staying.push({ row, cell, column, span });
    }
  }
  // Inspect only the columns the cell spans. The set only shrinks, so a cell already safe stays safe.
  const goneIn = (from: number, to: number): number[] => {
    const gone: number[] = [];
    if (to - from <= touched.size) {
      for (let column = from; column < to; column++) if (touched.has(column)) gone.push(column);
    } else {
      for (const column of touched) if (column >= from && column < to) gone.push(column);
    }
    return gone;
  };
  for (const { column, span } of staying) {
    if (!touched.size) return ops;
    const gone = goneIn(column, column + span);
    if (gone.length === span) for (const one of gone) touched.delete(one);
  }
  for (const { row, cell, column, span } of staying) {
    const gone = goneIn(column, column + span), { width, formatChange } = table.rows[row]!.cells[cell]!.props;
    if (!gone.length) continue;
    const less = gone.reduce((sum, one) => sum + (table.columns[one] ?? 0), 0);
    append(ops, setCell(table, [], row, cell, { ...spanPatch(span - gone.length), ...(typeof width === 'number' && !formatChange && { width: widthBetween(table, column, column + span) - less }) }));
  }
  for (const [row, { props: { columnsBefore = 0, columnsAfter = 0 } }] of table.rows.entries()) {
    const last = gridCells(table)[row]!.at(-1), end = last ? last.column + last.span : columnsBefore, before = goneIn(0, columnsBefore).length, after = goneIn(end, end + columnsAfter).length;
    if (!rows.has(row)) append(ops, setRow(table, [], row, { ...(before && { columnsBefore: columnsBefore - before || null }), ...(after && { columnsAfter: columnsAfter - after || null }) }));
  }
  if (!restoringGrid) removeRuns(ops, ['columns'], goneIn(0, table.columns.length));
  return ops;
}
