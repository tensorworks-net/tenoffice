// Tracked changes. Commands know nothing of them: `tracked` takes what a command came to and turns it into the same with what
// is deleted still there and marked, what is new signed, and what looks different knowing what it looked like before.
//
// What the command thinks is gone but is not is a gap in its idea of the document. Everything it says afterwards is about
// places in a text, or a table's rows, without these gaps, and is moved past them.
import { apply, get, inLetters, mapPath, samePath, type MoveOp, type Op, type Path, type SetOp, type TextOp } from '../../core/document/op.ts';
import { equal } from '../../core/equal.ts';
import { applyDelta, mapOffset, offsetsAfter, patch, toDelta, type DeltaItem, type Patch } from '../../core/text/delta.ts';
import { blockAt, deltaOf, edited, insertedLength, isCaret, isMarker, markersIn, newMark, omit, piecesIn, textOf, type Insertion, type Piece, type Splice, type TextEdit, type TextSelection } from '../../core/text/edit/index.ts';
import type { CharacterProps, ParagraphProps, Revision } from '../../core/text/properties.ts';
import { blockStarts, isParagraph, textLength, type Embed } from '../../core/text/text.ts';
import { sectionOf, type SectionProps, type Table, type TableCell, type TableRow, type WordDocument } from '../model.ts';
import { by } from './comments.ts';
import { REVISIONS } from './revisions.ts';
import { headersKept } from './sections.ts';
import { whole } from './whole.ts';

// Who changes something now, to the minute as Word has it: what someone types in one go is to be one change.
export function revisionBy(author: string, now = new Date()): Revision {
  const { initials: _, ...who } = by(author, new Date(Math.floor(now.getTime() / 60_000) * 60_000));
  return who;
}

// `offset` as the command counts, in a text or a list. `start` is where it is in the document as it was, for what is first deleted.
interface Gap { readonly offset: number; readonly length: number; readonly start?: number }

// Those in one text or list, in their order.
class Gaps {
  readonly path: Path;
  readonly list: readonly Gap[];
  readonly #sums: readonly number[];       // how long the ones before each are, and all of them

  constructor(path: Path, list: readonly Gap[]) {
    this.path = path;
    this.list = list.toSorted((a, b) => a.offset - b.offset);
    let sum = 0;
    this.#sums = [0, ...this.list.map(({ length }) => (sum += length))];
  }

  // How many there are before an offset, with those right there or without.
  before(offset: number, there: boolean): number {
    let low = 0, high = this.list.length;
    while (low < high) {
      const middle = (low + high) >> 1, at = this.list[middle]!.offset;
      if (at < offset || (there && at === offset)) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  past = (offset: number, there: boolean): number => offset + this.#sums[this.before(offset, there)]!;
}

// `mapPath` for many: where what is in an object of a text is afterwards. Undefined if the object is gone.
function inText(path: Path, depth: number, after: (offset: number, side?: -1 | 1) => number): Path | undefined {
  const key = path[depth];
  if (typeof key !== 'number') return path;
  const now = after(key);
  return after(key + 1, -1) <= now ? undefined : now === key ? path : path.with(depth, now);
}

// Those of all texts and lists, by the path that the command has for them. A document may have them in thousands of cells.
class AllGaps {
  readonly #gaps = new Map<string, Gaps>();
  readonly #within = new Map<string, Set<string>>(); // the paths of those in something

  get size(): number { return this.#gaps.size; }
  get = (path: Path): Gaps | undefined => (this.#gaps.size ? this.#gaps.get(path.join('/')) : undefined);

  set(gaps: Gaps): void {
    const key = gaps.path.join('/');
    this.#gaps.set(key, gaps);
    gaps.path.forEach((_, i) => {
      const around = gaps.path.slice(0, i + 1).join('/'), known = this.#within.get(around);
      if (known) known.add(key);
      else this.#within.set(around, new Set([key]));
    });
  }

  // Those of what is at a path and of all that is in it, which are no longer here.
  takeWithin(path: Path): Gaps[] {
    const keys = [...this.#within.get(path.join('/')) ?? []];
    return keys.map((key) => {
      const gaps = this.#gaps.get(key)!;
      this.#gaps.delete(key);
      gaps.path.forEach((_, i) => this.#within.get(gaps.path.slice(0, i + 1).join('/'))!.delete(key));
      return gaps;
    });
  }
}

export function tracked(document: WordDocument, selection: TextSelection, edit: TextEdit, revision: Revision): TextEdit {
  const { selection: after } = edit, all = inLetters(document, edit.ops), prompt = all.findIndex((op) => 'set' in op && op.set === true && op.path.at(-1) === 'placeholder'), ops = prompt < 0 ? all : all.slice(0, prompt);
  if (edit.untracked || !isTrackable(ops)) return edit;
  const tracker = new Tracker(document, revision), extra = headersKept(document, ops); // the ends of sections stay for now
  for (const op of ops) if (!extra.some((other) => equal(op, other))) tracker.add(op);
  const { anchor, focus } = selection, caret = isCaret(selection) ? focus : undefined;
  // What Delete takes away is before the caret afterwards, what Backspace does behind it.
  const behind = (path: Path, offset: number): boolean => caret !== undefined && samePath(caret.path, path) && tracker.gapsAt(path, offset).some(({ start }) => start === caret.offset);
  const place = ({ path, offset }: typeof anchor): typeof anchor => ({ path: tracker.there(path), offset: tracker.past(path, offset, behind(path, offset)) });
  return whole(document, { ops: tracker.ops, selection: { ...after, anchor: place(after.anchor), focus: place(after.focus) } });
}

// Cells that are merged or split are not recorded, in Word neither, as text that becomes a table is not: only whole columns
// that come or go.
function isTrackable(ops: readonly Op[]): boolean {
  if (ops.some((op) => 'set' in op && op.path.at(-1) === 'merge')) return false;
  const lists = ops.filter((op) => 'insert' in op || 'move' in op), on = (key: string): Op[] => lists.filter(({ path }) => path.at(-1) === key);
  if (!on('cells').length) return !on('columns').length;
  const columns = on('columns'), kinds = new Set([...columns, ...on('cells')].map((op) => ('move' in op ? 'move' : 'at' in op && op.remove && op.insert.length ? 'both' : 'at' in op && op.remove ? 'remove' : 'insert')));
  return columns.length > 0 && kinds.size === 1 && !kinds.has('move') && !kinds.has('both');
}

// What rows and cells say of the columns.
const GRID = new Set(['span', 'width', 'columnsBefore', 'columnsAfter']);

class Tracker {
  readonly ops: Op[] = [];
  readonly #gaps = new AllGaps();
  #document: WordDocument;
  readonly #revision: Revision;
  readonly #author: string | undefined;

  constructor(document: WordDocument, revision: Revision) {
    this.#document = document;
    this.#revision = revision;
    this.#author = revision.author;
  }

  add(op: Op): void {
    const path = this.there(op.path);
    if ('delta' in op) this.#text(op, path);
    else if ('insert' in op && (op.path.at(-1) === 'rows' || op.path.at(-1) === 'cells')) this.#list(op.path, path, op.at, op.remove, op.insert as readonly (TableRow | TableCell)[]);
    else if ('move' in op && op.path.at(-1) === 'rows') this.#move(op, path);
    else if ('insert' in op && op.path.at(-1) === 'columns' && op.remove) this.#grid(op);
    else if ('set' in op) this.#set(op, path);
    else this.#do({ ...op, path });
    this.#forget(op);
  }

  // ---- where things are ----

  // An offset in the document for one that the command means. `there`: behind a gap that is right there.
  past(path: Path, offset: number, there = true): number {
    return this.#gaps.get(path)?.past(offset, there) ?? offset;
  }

  there(path: Path): Path {
    if (!this.#gaps.size) return path;
    return path.map((key, i) => (typeof key === 'number' ? this.past(path.slice(0, i), key) : key));
  }

  gapsAt(path: Path, offset: number): readonly Gap[] {
    const gaps = this.#gaps.get(path);
    return gaps ? gaps.list.slice(gaps.before(offset, false), gaps.before(offset, true)) : [];
  }

  // After an operation, the gaps that there were are where the command would now say they are. Those it made itself are already.
  #forget(op: Op): void {
    const made = this.#made, old = this.#gaps.takeWithin(op.path);
    this.#made = [];
    const after = 'delta' in op && old.length ? offsetsAfter(op.delta) : undefined;
    for (const gaps of old) {
      const path = after ? inText(gaps.path, op.path.length, after) : mapPath(gaps.path, op), here = path && samePath(path, op.path);
      const moved = here && after ? gaps.list.map((gap) => ({ ...gap, offset: this.#moved.get(gap) ?? after(gap.offset, -1) }))
        : here && 'insert' in op ? gaps.list.map((gap) => ({ ...gap, offset: gap.offset <= op.at ? gap.offset : Math.max(op.at, gap.offset - op.remove) + op.insert.length }))
        : here && 'move' in op ? gaps.list.map((gap) => ({ ...gap, offset: beside(gap.offset, op) })) : gaps.list;
      if (path) this.#gaps.set(path === gaps.path && moved === gaps.list ? gaps : new Gaps(path, moved));
    }
    this.#moved.clear();
    if (made.length) this.#gaps.set(new Gaps(op.path, [...this.#gaps.get(op.path)?.list ?? [], ...made]));
  }
  #made: Gap[] = [];                       // by the present operation, where it is
  readonly #moved = new Map<Gap, number>(); // by it, and where to

  #do(...ops: readonly Op[]): void {
    for (const op of ops) {
      this.#document = apply(this.#document, op);
      this.ops.push(op);
    }
  }

  #isOwn(props: { readonly inserted?: Revision; readonly deleted?: Revision }): boolean {
    return props.inserted !== undefined && props.inserted.author === this.#author && !props.deleted;
  }

  // ---- text ----

  #text({ path: said, delta }: TextOp, path: Path): void {
    const splices: Splice[] = [], revision = this.#revision, own: { offset: number; now: number }[] = []; // marks that are just gone
    const onlyMarkers = isAboutMarkers(delta, (from, to) => this.#pieces(said, path, from, to));
    // Markers that go because the other half is in what has been deleted stay as long as that does.
    const waits = onlyMarkers && this.#gaps.size > 0;
    let at = 0, now = 0, joined = false; // `now`: where it is once this is done
    let from = 0; // where in the document what stays before this ends: from there on there are only gaps
    let table: number | undefined, isLine = false; // where the last table put in here went, and whether a mark has been put in since
    for (const item of delta) {
      if ('insert' in item) {
        const end = this.past(said, at), isTable = typeof item.insert === 'object' && item.insert.block === true;
        if (isTable && !isLine) table = this.#aside(said, at, table ?? this.#lineStart(path, from, end), end, now + 1);
        else table = isTable ? end : undefined;
        isLine = item.insert === '\n';
        splices.push({ at: table ?? end, insert: onlyMarkers ? [item] : signed([item], revision) });
        now += insertedLength([item]);
        continue;
      }
      if ('retain' in item) [table, isLine] = [undefined, false];
      const length = 'delete' in item ? item.delete : item.retain, pieces = 'delete' in item || item.props || item.paragraph ? this.#pieces(said, path, at, at + length) : [];
      for (const piece of pieces) {
        if ('delete' in item) {
          const { kept, splice } = waits ? { kept: true, splice: undefined } : onlyMarkers ? { kept: false, splice: { at: piece.offset, delete: piece.length } } : this.#deleted(path, piece);
          if (splice) splices.push(splice);
          if (!kept && piece.mark && !onlyMarkers) own.push({ offset: piece.offset, now });
          if (!kept) continue;
          joined ||= piece.mark === true;
          this.#made.push({ offset: now, length: piece.length, start: piece.offset });
        } else if (!(joined && item.retain === 1 && piece.mark)) {
          // The end of the paragraph that another runs on into looks like that one's, but only once they are one.
          const isBreak = item.retain === 1 && this.#endsSection(piece, item, said, at + 1), splice = isBreak || this.#formatted(piece, item);
          if (splice) splices.push(splice);
          if (isBreak && 'insert' in isBreak) this.#made.push({ offset: now + 1, length: 1 });
        }
      }
      if ('retain' in item && !(item.retain === 1 && item.paragraph)) joined = false;
      at += length;
      if ('retain' in item) [now, from] = [now + length, this.past(said, at, false)];
    }
    this.#keepMarks(path, splices, own);
    this.#do(...edited(path, splices));
  }

  // That a section ends with a paragraph that was there before cannot be recorded. So it gets one of its own after it, with nothing
  // in it: that is what Word does with a break before a paragraph. What the command says of the section later is about that one.
  #endsSection({ offset, props, paragraph, mark }: Piece, { paragraph: by }: Extract<DeltaItem, { retain: number }>, said: Path, next: number): Splice | undefined {
    if (!mark || !by?.section || sectionOf(paragraph!.props) || this.#isOwn(props)) return undefined;
    const at = offset + 1, [after] = this.gapsAt(said, next).length ? piecesIn(textOf(this.#document, this.there(said)), at, at + 1) : [];
    return after?.mark && this.#isOwn(after.props) && sectionOf(after.paragraph!.props) ? { at, retain: 1, paragraph: { section: by.section } }
      : { at, insert: signed([newMark({ section: by.section })], this.#revision) };
  }

  // A mark that one has put in oneself has to stay if there is text of others before it that does, and no paragraph after it.
  #keepMarks(path: Path, splices: Splice[], own: readonly { readonly offset: number; readonly now: number }[]): void {
    if (!own.length) return;
    const text = textOf(this.#document, path), closed = new Set<number>();
    const delta = deltaOf(splices), { blocks } = applyDelta(text, delta), starts = blockStarts({ blocks });
    for (const { offset, now } of own.toReversed()) {
      const index = starts.findLastIndex((start) => start < mapOffset(delta, offset, -1)!), block = blocks[index];
      if (!block || !isParagraph(block) || !block.open || closed.has(index)) continue;
      closed.add(index);
      splices[splices.findIndex((splice) => 'delete' in splice && splice.at === offset)] = { at: offset, retain: 1, props: { deleted: this.#revision } };
      this.#made.push({ offset: now, length: 1, start: offset });
    }
  }

  // Where the paragraph begins of which there is nothing but gaps, if there is one.
  #lineStart(path: Path, from: number, end: number): number {
    const text = textOf(this.#document, path), { index, offset } = blockAt(text, end), start = end - offset;
    return start < from || !isParagraph(text.blocks[index]) ? end : start;
  }

  // A table is between paragraphs. If all of the one before it is only deleted, it goes before that, and the gaps are behind it.
  #aside(said: Path, at: number, start: number, end: number, now: number): number {
    if (start === end) return end;
    let place = this.past(said, at, false);
    for (const gap of this.gapsAt(said, at)) {
      if (place >= start) this.#moved.set(gap, now);
      place += gap.length;
    }
    this.#made = this.#made.map((gap) => (gap.start !== undefined && gap.start >= start ? { ...gap, offset: now } : gap));
    return start;
  }

  // What is in the document where the command means a stretch of the text.
  #pieces(said: Path, path: Path, from: number, to: number): Piece[] {
    const text = textOf(this.#document, path), gaps = this.#gaps.get(said), edges = [from, ...(gaps ? gaps.list.slice(gaps.before(from, true), gaps.before(to, false)).map(({ offset }) => offset) : []), to];
    return edges.slice(1).flatMap((end, i) => [...piecesIn(text, this.past(said, edges[i]!), this.past(said, end, false))]);
  }

  // What one has put in oneself is just gone.
  #deleted(path: Path, { offset, length, props, embed, paragraph }: Piece): { readonly kept: boolean; readonly splice?: Splice } {
    const gone: Splice = { at: offset, delete: length };
    if (embed && !paragraph) {
      if (embed.type !== 'table') return this.#isAllOwn(path, offset) ? { kept: false, splice: gone } : { kept: true };
      const { rows } = embed as Table;
      if (rows.every((row) => this.#isOwn(row.props))) return { kept: false, splice: gone };
      for (const [row, { props }] of rows.entries()) if (!props.deleted) this.#do({ path: [...path, offset, 'rows', row, 'props', 'deleted'], set: this.#revision });
      return { kept: true };
    }
    if (this.#isOwn(props) && this.#isOwn(this.#otherHalf(path, offset, embed) ?? props)) return { kept: false, splice: gone };
    return props.deleted || (embed && isPlace(embed)) ? { kept: true } : { kept: true, splice: { at: offset, retain: length, props: { deleted: this.#revision } } };
  }

  // Whether everything between a marker that stands between paragraphs and its other half is one's own.
  #isAllOwn(path: Path, offset: number): boolean {
    const text = textOf(this.#document, path), pair = markersIn(text).at.get(offset);
    return pair !== undefined && [...piecesIn(text, pair.start + 1, pair.end)].every(({ props, paragraph, embed }) =>
      (paragraph ? this.#isOwn(props) : embed?.type === 'table' ? (embed as Table).rows.every((row) => this.#isOwn(row.props)) : embed !== undefined && isMarker(embed)));
  }

  // Only one of the two may have been accepted. What is left of a field or control has to be both.
  #otherHalf(path: Path, offset: number, embed: Embed | undefined): CharacterProps | undefined {
    if (!embed || !isMarker(embed)) return undefined;
    const text = textOf(this.#document, path), pair = markersIn(text).at.get(offset), other = pair?.start === offset ? pair.end : pair?.start;
    return other === undefined ? undefined : [...piecesIn(text, other, other + 1)][0]?.props;
  }

  #formatted({ offset, length, props, mark, paragraph }: Piece, by: Extract<DeltaItem, { retain: number }>): Splice | undefined {
    if (!paragraph) return undefined;
    const section = sectionOf(paragraph.props), next = by.paragraph?.section as SectionProps | null | undefined;
    if (section && next && !next.formatChange && !equal(layoutOf(section), layoutOf(next))) {
      by = { ...by, paragraph: { ...by.paragraph, section: { ...next, formatChange: { ...this.#revision, before: section.formatChange?.before ?? layoutOf(section) } } } };
    }
    const characters = by.props && this.#change<CharacterProps>(props, by.props, this.#isOwn(props));
    const paragraphs = mark && by.paragraph ? this.#change<ParagraphProps>(paragraph.props, by.paragraph, this.#isOwn(props), ['section']) : undefined;
    return characters || paragraphs ? { at: offset, retain: length, ...(characters && { props: characters }), ...(paragraphs && { paragraph: paragraphs }) } : undefined;
  }

  // A change of properties that knows what they were. If that is what they are again, there is nothing to know.
  #change<P extends { readonly formatChange?: Revision & { readonly before: P } }>(props: P, by: Patch<P>, own: boolean, apart: readonly string[] = []): Patch<P> | undefined {
    const next = patch(props, by);
    if (next === props) return undefined;
    const without = (some: P): P => omit(some, ...REVISIONS, ...apart), was = without(props), is = without(next);
    if (own || equal(was, is) || 'formatChange' in by) return by;
    const before = props.formatChange?.before ?? was;
    return { ...by, formatChange: equal(before, is) ? null : { ...this.#revision, before } };
  }

  // ---- tables ----

  #list(said: Path, path: Path, at: number, remove: number, insert: readonly (TableRow | TableCell)[]): void {
    const there = this.past(said, at), list = (get(this.#document, path) ?? []) as readonly (TableRow | TableCell)[], ops: Op[] = [];
    let kept = 0;
    for (let i = remove - 1; i >= 0; i--) {
      const index = this.past(said, at + i), { props } = list[index]!;
      if (this.#isOwn(props)) ops.push({ path, at: index, remove: 1, insert: [] });
      else {
        kept++;
        if (!props.deleted) ops.push({ path: [...path, index, 'props', 'deleted'], set: this.#revision });
      }
    }
    this.#do(...ops);
    if (kept) this.#made.push({ offset: at, length: kept });
    if (insert.length) this.#do({ path, at: there + kept, remove: 0, insert: insert.map((item) => ({ ...item, props: { ...omit(item.props, 'deleted'), inserted: this.#revision } })) });
  }

  // Rows that go elsewhere are new there, and deleted here.
  #move({ path: said, move, count, to }: Extract<Op, { move: number }>, path: Path): void {
    const rows = get(this.#document, path) as readonly TableRow[], from = this.past(said, move), moved = rows.slice(from, from + count);
    if (moved.every(({ props }) => this.#isOwn(props))) return this.#do({ path, move: from, count, to: this.past(said, to) });
    const target = to > move ? this.past(said, to + count - 1) + 1 : this.past(said, to);
    this.#do({ path, at: target, remove: 0, insert: moved.map((row) => ({ ...row, props: { ...omit(row.props, 'formatChange'), inserted: this.#revision } })) });
    const old = to > move ? from : from + count;
    for (let i = 0; i < count; i++) if (!rows[from + i]!.props.deleted) this.#do({ path: [...path, old + i, 'props', 'deleted'], set: this.#revision });
    this.#made.push({ offset: to > move ? move : move + count, length: count });
  }

  // The columns stay as long as their cells do.
  #grid(op: Extract<Op, { at: number }>): void {
    this.#columns.push(op.path.slice(0, -1));
    this.#made.push({ offset: op.at, length: op.remove });
  }
  readonly #columns: Path[] = [];

  // ---- properties ----

  #set(op: SetOp, path: Path): void {
    if (path.at(-2) === 'cells' && this.gapsAt(op.path.slice(0, -3), op.path.at(-3) as number).length) return this.#takeOver(op.path, path, op.set as TableCell);
    // Dragging a boundary changes two widths. Remember the entire grid only once, before either changes.
    if (path.at(-2) === 'columns' && typeof path.at(-1) === 'number') {
      const at = path.slice(0, -2), table = get(this.#document, at) as Table | undefined;
      if (table?.type === 'table' && !table.previousColumns) {
        this.#do({ path: [...at, 'previousColumns'], set: table.columns });
        if (!table.props.formatChange) this.#do({ path: [...at, 'props', 'formatChange'], set: { ...this.#revision, before: layoutOf(table.props) } });
      }
    }
    const holder = this.#holderOf(path);
    if (!holder) return this.#do({ ...op, path });
    const { at, key } = holder, props = (get(this.#document, at) ?? {}) as TableCell['props'];
    if (GRID.has(key) && this.#columns.some((table) => table.every((step, i) => step === path[i]))) return; // no column has gone yet
    const raw = (REVISIONS as readonly string[]).includes(key) || key === 'span' || key === 'merge' || this.#isOwn(props);
    if (raw || props.formatChange) return this.#do({ ...op, path });
    const before = layoutOf(props), done: Op = { ...op, path };
    this.#do(done);
    this.#do({ path: [...at, 'formatChange'], set: { ...this.#revision, before } });
  }

  // A merged cell that begins in rows that go begins below them then, with what is in it. For as long as they are only marked as
  // deleted it still begins there, and what goes into the cell below is new text that nobody sees, for that cell is covered.
  #takeOver(said: Path, path: Path, { props: { merge: _, ...props }, content }: TableCell): void {
    const { props: { merge, ...old }, content: covered } = get(this.#document, path) as TableCell;
    if (!equal(props, old)) this.#do({ path: [...path, 'props'], set: { ...props, ...(merge && { merge }), formatChange: { ...this.#revision, before: layoutOf({ ...old, ...(merge && { merge }) }) } } });
    this.#text({ path: [...said, 'content'], delta: [...toDelta(content), { delete: textLength(covered) }] }, [...path, 'content']);
  }

  // The properties that know what they were before: of a table, row or cell, and of the last section.
  #holderOf(path: Path): { readonly at: Path; readonly key: string } | undefined {
    if (path[0] === 'section') return typeof path[1] === 'string' && path[1] !== 'headers' && path[1] !== 'footers' ? { at: ['section'], key: path[1] } : undefined;
    const index = path.lastIndexOf('props'), key = path[index + 1], owner = index > 0 ? path[index - 1] : undefined;
    if (typeof key !== 'string' || typeof owner !== 'number') return undefined;
    const list = path[index - 2], table = get(this.#document, path.slice(0, index)) as Embed | undefined;
    return list === 'rows' || list === 'cells' || table?.type === 'table' ? { at: path.slice(0, index + 1), key } : undefined;
  }
}

// Where a gap in a list is after a move, which puts things right behind what is before them, or before what follows (`#move`).
function beside(offset: number, { move, count, to }: MoveOp): number {
  const left = offset <= move ? offset : Math.max(move, offset - count);
  return to < left || (to === left && to > move) ? left + count : left;
}

// Whose the headers are is no matter of formatting.
const layoutOf = <P extends object>(props: P): P => omit(props, ...REVISIONS, 'headers', 'footers');

// Bookmarks, comments and the like are places, which no one deletes by deleting text. Fields are text.
const isPlace = (embed: Embed): boolean => isMarker(embed) && !embed.type.startsWith('field') && !embed.type.startsWith('control');

// Whether an edit only puts in or takes out such places, or makes a field its text, which is nothing to record. A field that shows
// nothing, such as the box of an old form, is no less than others: with both of its ends it goes itself.
function isAboutMarkers(delta: readonly DeltaItem[], piecesOf: (from: number, to: number) => readonly Piece[]): boolean {
  let at = 0, any = false;
  for (const [i, item] of delta.entries()) {
    if ('insert' in item) {
      if (item.insert === '\n' && 'delete' in (delta[i + 1] ?? {})) continue; // text had no mark, only the marker to end it
      if (typeof item.insert === 'string' || !(isPlace(item.insert) || item.insert.type.startsWith('control'))) return false;
      any = true;
    } else if ('delete' in item) {
      const pieces = piecesOf(at, at + item.delete), start = pieces.findIndex(({ embed }) => embed?.type === 'fieldStart');
      if (!pieces.every(({ embed }) => embed && isMarker(embed)) || (start >= 0 && pieces.slice(start).some(({ embed }) => embed?.type === 'fieldEnd'))) return false;
      any = true;
    }
    at += 'delete' in item ? item.delete : 'retain' in item ? item.retain : 0;
  }
  return any;
}

// Text that is new, with who put it in. In a table it is the rows that say so. What is deleted and has only been moved still is.
export function signed(items: readonly Insertion[], inserted: Revision): Insertion[] {
  return items.map((item) => {
    if (typeof item.insert === 'object' && item.insert.block) {
      if (item.insert.type !== 'table') return item;
      const table = item.insert as Table;
      return { ...item, insert: { ...table, rows: table.rows.map((row) => ({ ...row, props: { ...row.props, inserted } })) } as Embed };
    }
    if (typeof item.insert === 'object' && isPlace(item.insert)) return item;
    return { ...item, props: { ...omit(item.props ?? {}, 'movedFrom', 'movedTo', 'formatChange'), inserted } };
  });
}

