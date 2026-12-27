// A workbook that several people edit. Underneath is a replica (core/edit/replica.ts) of the workbook in canonical form,
// with references that mean the same for everyone (canonical.ts). What the application sees is made from that: the same
// workbook with its references as they read now. It follows that whoever has the same changes sees the same, and that
// what a reference lost with a deleted row is there again when the row is.
//
// Operations go in and come out in terms of the workbook that is seen, and are translated here. As long as no row,
// column or sheet has come, gone or got another name, both forms are the same and there is nothing to do.
import { apply, applyAll, get, mapPath, type Op, type Path } from '../../core/document/op.ts';
import { append } from '../../core/lists.ts';
import {
  elementId, propertyId, type Change, type ChangeOp, type ChangeRange, type ObjectId, type Version,
} from '../../core/edit/change.ts';
import type { Refused } from '../../core/edit/check.ts';
import type { SharedDocument } from '../../core/edit/editor.ts';
import { sidesFrom } from '../../core/edit/reuniting.ts';
import { Replica, type Anchor, type Inside, type Made, type PlaceIn, type ReplicaOptions, type Undone } from '../../core/edit/replica.ts';
import type { CellPlace } from '../../core/edit/grids.ts';
import { BASE, type Id, type Sequence } from '../../core/edit/sequence.ts';
import type { RunState } from '../../core/edit/state.ts';
import { sheetName } from '../create.ts';
import { Grid, placesOf, type GridEdit } from '../grid.ts';
import type { Cell, Sheet, Workbook } from '../model.ts';
import { axisOf } from './axis.ts';
import { canonical, leadsElsewhere, LOST, shown, type Axes, type Kind, type Structure, type Where } from './canonical.ts';
import { grids, type SheetGrids } from './cells.ts';
import { fits } from './fits.ts';
import { countingAt, originAt, textsIn } from './texts.ts';
import { reuniting } from './apart.ts';
import { meanwhile, reachesEdge } from './ends.ts';
import { carriedText, type CellId } from './carried.ts';

type Reading = (text: string, kind: Kind, where: Where, path: Path) => string;

const SHEETS: Path = ['sheets'];

export class SharedWorkbook implements SharedDocument<Workbook> {
  readonly #replica: Replica<Workbook>;    // its document is the canonical one
  readonly #began: Workbook;
  #grids: SheetGrids | undefined;
  readonly #options: Omit<ReplicaOptions, 'grids'>;
  readonly #original: Originals;
  readonly #moved = new Set<ObjectId>();   // sheets whose rows or columns have come or gone since `#structure` was made
  #structure: Structure | undefined;       // absent as long as nobody has rearranged anything
  readonly #axes = new Map<ObjectId, Axes>(); // until the next change
  #isRearranged = false;
  #order = 0;                              // the revision of the order of the sheets that `#structure` was made from
  #shown: Workbook;

  constructor(workbook: Workbook, options: Omit<ReplicaOptions, 'grids'> | number = {}) {
    const own = typeof options === 'number' ? { client: options } : options;
    this.#replica = new Replica(workbook, {
      ...own,
      fits: (place, value) => fits(place, value) && (own.fits?.(place, value) ?? true),
      grids: (host) => (this.#grids = grids((grid) => this.#moved.add(grid.slice(0, -'/grid'.length)))(host)),
    });
    this.#began = workbook;
    this.#options = own;
    this.#original = originalsOf(workbook);
    this.#shown = workbook;
  }

  get document(): Workbook {
    return this.#shown;
  }

  get client(): number {
    return this.#replica.client;
  }

  get version(): Version {
    return this.#replica.version;
  }

  get incomplete(): boolean {
    return this.#replica.incomplete;
  }

  get inside(): Inside {
    return this.#replica.inside;
  }

  changes(since?: Version, upTo?: Version): Change[] {
    return this.#replica.changes(since, upTo);
  }

  at(version: Version): SharedWorkbook {
    const copy = new SharedWorkbook(this.#began, { ...this.#options, client: this.client });
    copy.merge(this.changes({}, version));
    return copy;
  }

  find(object: ObjectId): Path | undefined {
    return this.#replica.find(object);
  }

  commit(ops: Iterable<Op>): Made {
    return this.#whole(() => {
      const done: Op[] = [], { changes } = this.#replica.commit(this.#translate(ops, done));
      return { changes, ops: done };
    });
  }

  // If this fails, the replica is as it was, and so is all that was made from it.
  #whole<T>(act: () => T): T {
    const before = this.#shown;
    try {
      return act();
    } catch (error) {
      this.#axes.clear();
      this.#moved.clear();
      if (this.#structure) this.#structure = this.#look();
      this.#shown = before;
      throw error;
    }
  }

  undo(steps: readonly (readonly ChangeRange[])[]): Undone {
    const { ops, ...undone } = this.#replica.undo(steps);
    return { ...undone, ops: this.#follow(ops) };
  }

  toggle(ranges: readonly ChangeRange[], off: boolean): Made {
    const { changes, ops } = this.#replica.toggle(ranges, off);
    return { changes, ops: this.#follow(ops) };
  }

  merge(changes: Iterable<Change>): { readonly ops: readonly Op[]; readonly refused: readonly Refused[] } {
    const { version } = this;
    // Something may have come and gone again in one go, and what was written in between counts on it.
    return this.#whole(() => {
      const { ops, refused } = this.#replica.merge(changes);
      this.#isRearranged ||= this.#replica.changes(version).some((change) => change.ops.some(rearranges));
      return { ops: this.#follow(ops), refused };
    });
  }

  // For who comes back after working without hearing of the others (apart.ts): `known` is what both sides had, `own` are the numbers with
  // which one has written since.
  reunite(known: Version, own: readonly number[] = [this.client]): Made {
    const axis = (grid: ObjectId, what: string): Sequence<unknown> | undefined => this.#replica.sequence(propertyId(grid, what));
    const idIn = (grid: ObjectId, what: string, index: number): Id => axis(grid, what)?.idAt(index) ?? [BASE, index];
    const idAt = (grid: ObjectId, { row, column }: CellPlace): CellId => [idIn(grid, 'rows', row), idIn(grid, 'columns', column)];
    return this.commit(reuniting({
      grids: this.#grids!, idAt,
      sideOf: sidesFrom(known, own),
      at: (grid, what, id) => {
        const sequence = axis(grid, what);
        if (!sequence) return { index: id[1], isThere: true };
        const { run, offset } = sequence.find(id);
        return { index: sequence.indexOf(run) + (run.visible ? offset : 0), isThere: run.visible };
      },
      isDeleted: (grid, row, side) => (axis(grid, 'rows')?.find(row).run.state as RunState | undefined)?.deletedBy?.some((by) => !by.off && side(by)) ?? false,
      sheet: (grid) => {
        const path = this.find(grid)?.slice(0, 2);
        return path && { path, sheet: get(this.#shown, path) as Sheet };
      },
      moved: (grid, cell, from, place) => {
        const sheet = grid.slice(0, -'/grid'.length), to = idAt(grid, place);
        return inCell(cell, (text, kind) => this.#show(kind === 'formula' ? carriedText(text, from, to) : text, kind, { sheet }));
      },
    }));
  }

  acknowledge(): Change {
    return this.#replica.acknowledge();
  }

  // Cells are remembered too: any other text that a place in a sheet has is taken for ranges there.
  anchor(place: PlaceIn, side?: -1 | 1): Anchor {
    const anchor = this.#replica.anchor(place, side), sheet = this.#sheetAt(place.path);
    return { ...anchor, ...mapTexts(place, (text) => this.#canonical(text, 'ranges', { sheet })) };
  }

  place(anchor: Anchor): PlaceIn | undefined {
    const place = this.#replica.place(anchor);
    if (!place) return undefined;
    const sheet = this.#sheetAt(place.path);
    return { ...place, ...mapTexts(anchor, (text) => {
      const now = this.#show(text, 'ranges', { sheet });
      return now === LOST ? this.#show(text, 'points', { sheet }) : now;
    }) };
  }

  // ---- where everything is ----

  // The id of the sheet that a path leads to or into.
  #sheetAt([first, index]: Path): ObjectId | undefined {
    if (first !== 'sheets' || typeof index !== 'number') return undefined;
    return this.#structure ? this.#structure.ids[index] : this.#original.ids[index];
  }

  #look(): Structure {
    const replica = this.#replica, original = this.#original, { sheets } = replica.document;
    const ids = sheets.map((_, i) => replica.identify([...SHEETS, i])), names = uniqueNames(sheets, ids, original);
    const byName = new Map(names.map((name, i) => [name.toLowerCase(), ids[i]!]));
    return {
      ids, names,
      sheetNamed: (name) => byName.get(name.toLowerCase()),
      originally: (name) => original.byName.get(name.toLowerCase()),
      originalName: (sheet) => original.names.get(sheet),
      position: (sheet) => {
        try {
          const place = replica.position(sheet);
          if (!place.shown || ids[place.index] === sheet) return place;
        } catch { /* nobody has ever heard of it */ }
        return { index: 0, shown: false };
      },
      axes: (sheet) => {
        let known = this.#axes.get(sheet);
        if (!known) {
          const grid = propertyId(sheet, 'grid'), rows = replica.sequence(propertyId(grid, 'rows'));
          const columns = replica.sequence(propertyId(grid, 'columns'));
          this.#axes.set(sheet, (known = { rows: rows && axisOf(rows), columns: columns && axisOf(columns) }));
        }
        return known;
      },
    };
  }

  #canonical(text: string, kind: Kind, where: Where): string {
    return this.#structure ? canonical(text, kind, where, this.#structure) : text;
  }

  #show(text: string, kind: Kind, where: Where): string {
    return this.#structure ? shown(text, kind, where, this.#structure) : text;
  }

  // ---- in ----

  *#translate(ops: Iterable<Op>, done: Op[]): Generator<Op> {
    // A list cannot look at the document in between. So if thousands of rows are deleted, what refers to them is only
    // written anew after the last.
    const list: readonly Op[] = Array.isArray(ops) ? ops : [];
    const follow = (): void => append(done, this.#follow(this.#replica.done()));
    let next = 0, wanted: { before: Workbook; from: number } | undefined; // what whoever moved the lines sees
    for (const op of ops) {
      const before = this.#shown, following = list[++next];
      if (movesLines(op)) {
        if (wanted) yield* this.#meanwhile(applyAll(wanted.before, list.slice(wanted.from, next - 1)), follow);
        wanted = undefined;
        if (isWithReferences(list, next) && this.#checkEnds(op)) {
          follow();
          wanted = { before: this.#shown, from: next - 1 };
        }
      }
      if (isGridOrList(op.path) && 'set' in op) {
        throw new TypeError(`${op.path.join('/')} is not set as a whole, but changed by its own edits`);
      }
      if (op.path.length === 1 && op.path[0] === 'sheets' && 'at' in op) {
        // New sheets are known by the names they come with to their own formulas, so they are brought in for themselves.
        this.#structure ??= this.#look();
        if (op.remove) yield { ...op, insert: [] };
        if (op.insert.length) yield this.#translateSheets({ ...op, remove: 0 });
      } else if (follows(op)) continue;    // that is what `#differences` are
      else yield this.#translateOp(op, wanted !== undefined);
      if (movesLines(op) && following && movesLines(following)) continue;
      follow();
      // Where a condition is has changed, but not what it says: that is said once more, for it counts from there. The same
      // goes for the end of a picture, or if it is from now on sized with its cells.
      const item = this.#structure && 'set' in op ? countingAt(op.path) : undefined;
      for (const { path, text } of item ? textsIn(get(before, item), item, before) : []) {
        if (op.path.every((key, i) => path[i] === key) || get(this.#shown, path) === text) continue;
        yield this.#translateOp({ path, set: text });
        follow();
      }
    }
    if (wanted) yield* this.#meanwhile(applyAll(wanted.before, list.slice(wanted.from)), follow);
  }

  // A range may remember a line as its end that Excel has forgotten, either because it went or because it reached
  // the edge. In the latter case it still ends at the edge when lines go, even if a different line is there now.
  #checkEnds({ path, edit }: EditOp): boolean {
    const own = edit as GridEdit, sheet = this.#sheetAt(path), index = path[1];
    if (typeof index !== 'number') return false;
    if ('delete' in own) return reachesEdge(this.#shown, index, own.delete);
    if (!('insert' in own) || sheet === undefined) return false;
    const sequence = this.#replica.sequence(propertyId(propertyId(sheet, 'grid'), own.insert));
    return sequence !== undefined && placesOf(own).some(([at]) => {
      const { before } = sequence.gapAt(at);
      // A range that has grown to a whole row or column no longer moves at the beginning either.
      return (before !== null && !sequence.find(before).run.visible) || (at === 0 && reachesEdge(this.#shown, index, own.insert));
    });
  }

  // What would say something else now than for who has moved lines (ends.ts), as it is meanwhile.
  *#meanwhile(wanted: Workbook, follow: () => unknown): Generator<Op> {
    for (const { path, text, kind } of textsIn(wanted, [], wanted)) {
      if (kind === 'title' || get(this.#shown, path) === text) continue;
      yield this.#translateOp({ path, set: text }, true);
      follow();
    }
    for (const [i, { grid }] of wanted.sheets.entries()) {
      const path = [...SHEETS, i, 'grid'], seen = get(this.#shown, path) as Grid, own = get(this.#replica.document, path) as Grid;
      const sheet = this.#sheetAt(path), cells: [number, number, Cell][] = [];
      grid.eachFormula((row, column, cell) => {
        const now = seen.cell(row, column), was = own.cell(row, column)?.formula, { formula } = cell;
        if (!now || (now.formula === formula && now.array === cell.array && sameTable(now, cell))) return;
        cells.push([row, column, {
          ...inCell(cell, (text, kind) => this.#canonical(text, kind, { sheet })),
          ...(formula !== undefined && was !== undefined && { formula: meanwhile(was, formula, 'formula', { sheet }, this.#structure!) }),
        }]);
      });
      if (!cells.length) continue;
      yield { path, edit: { cells } satisfies GridEdit };
      follow();
    }
  }

  // `isMeanwhile`: it is only what comes of lines that came in, not something that somebody has written.
  #translateOp(op: Op, isMeanwhile = false): Op {
    if (!this.#structure || 'delta' in op || 'move' in op) return op;
    const { path } = op, sheet = this.#sheetAt(path);
    if ('set' in op) return { path, set: this.#canonicalValue(op.set, path, sheet, true, isMeanwhile) };
    if ('at' in op) return { ...op, insert: op.insert.map((item, i) => this.#canonicalValue(item, [...path, op.at + i], sheet, false)) };
    const edit = op.edit as GridEdit;
    if (!('cells' in edit)) return op;
    const seen = get(this.#shown, path) as Grid, own = get(this.#replica.document, path) as Grid;
    return { path, edit: { ...edit, cells: edit.cells.map(([row, column, cell]) => {
      if (!cell || !hasReferences(cell)) return [row, column, cell] as const;
      const before = seen.cell(row, column), kept = own.cell(row, column);
      if (before && cell.formula === before.formula && cell.array === before.array && cell.table === before.table) {
        const { formula, array, table } = kept ?? {};
        const texts = { ...(formula !== undefined && { formula }), ...(array && { array }), ...(table && { table }) };
        return [row, column, { ...cell, ...texts }] as const;
      }
      return [row, column, inCell(cell, (text, kind) => this.#canonical(text, kind, { sheet }))] as const;
    }) } satisfies GridEdit };
  }

  // What is written as it was seen has not changed, even if something it refers to is missing at the moment. Except that
  // the same formula means something else if its condition is to be elsewhere.
  #canonicalValue(value: unknown, path: Path, sheet: ObjectId | undefined, isKnown = true, isMeanwhile = false): unknown {
    const own = this.#replica.document, seen = this.#shown;
    const isSame = (text: string, kind: Kind, { ranges }: Where, at: Path): boolean => get(seen, at) === text &&
      (!isCounted(kind) || (ranges?.shown === originAt(seen, at)?.text && ranges?.canonical === originAt(own, at)?.text));
    return convert(value, path, sheet, seen, originAt(seen, path)?.text, originAt(own, path)?.text, (text, kind, where, at) => {
      if (isKnown && isSame(text, kind, where, at)) return get(own, at) as string;
      const was = isMeanwhile ? get(own, at) : undefined;
      return typeof was === 'string' ? meanwhile(was, text, kind, where, this.#structure!) : this.#canonical(text, kind, where);
    }, 'shown');
  }

  #translateSheets(op: Extract<Op, { at: number }>): Op {
    const structure = this.#structure!, { client, nextCounter } = this.#replica;
    const ids = op.insert.map((_, i) => elementId(propertyId('', 'sheets'), [client, nextCounter + i]));
    const names = new Map((op.insert as Sheet[]).map(({ name }, i) => [name.toLowerCase(), ids[i]!]));
    const withThese: Structure = { ...structure, sheetNamed: (name) => structure.sheetNamed(name) ?? names.get(name.toLowerCase()) };
    return { ...op, insert: (op.insert as Sheet[]).map((sheet, i) =>
      convertSheet(sheet, [...op.path, op.at + i], ids[i]!, (text, kind, where) => canonical(text, kind, where, withThese), 'shown')) };
  }

  // ---- out ----

  // Does to what is shown what was done to the canonical workbook. Returns that as operations.
  #follow(ops: readonly Op[]): Op[] {
    this.#axes.clear();
    // The order may change without an operation: that of a deleted sheet, at which references across several end.
    const order = this.#replica.sequence('/sheets')?.revision ?? 0;
    const isRearranged = order !== this.#order ||
      ops.some(({ path }) => path[0] === 'sheets' && (path.length === 1 || (path.length === 3 && path[2] === 'name')));
    this.#order = order;
    const moved = new Set(this.#moved);
    this.#moved.clear();
    if (isRearranged || moved.size || (this.#isRearranged && !this.#structure)) this.#structure = this.#look();
    if (!this.#structure) {
      this.#shown = this.#replica.document;
      return [...ops];
    }
    const done: Op[] = [];
    const add = (op: Op): void => {
      done.push(op);
      this.#shown = apply(this.#shown, op);
    };
    const counting: Path[] = [], after = pathsAfter(ops);
    for (const [i, op] of ops.entries()) {
      add(this.#showOp(op, (path) => after(path, i)));
      const item = 'set' in op ? countingAt(op.path) : undefined, now = item && after(item, i);
      if (now) counting.push(now);
    }
    if (isRearranged || moved.size) {
      // A whole row of sparklines can have thousands of references in one list. Copy it only once.
      const changed = [...this.#differences(moved)];
      this.#shown = applyAll(this.#shown, changed);
      append(done, changed);
    } else for (const path of counting) for (const op of this.#textDifferences(path)) add(op);
    return done;
  }

  // An operation of several that were done. Its path was right when it was; `after` gives where that is now.
  #showOp(op: Op, after: (path: Path) => Path | undefined): Op {
    if ('delta' in op || 'move' in op) return op;
    const { path } = op, own = this.#replica.document;
    const sheetAt = (at: Path): ObjectId | undefined => {
      const now = at.length > 1 ? after(at.slice(0, 2)) : undefined;
      return now && this.#sheetAt(now);
    };
    const reading: Reading = (text, kind, where, at) =>
      (kind === 'title' ? this.#structure!.names[this.#structure!.ids.indexOf(where.sheet!)] ?? text : this.#show(text, kind, where));
    if ('at' in op && path.length === 1 && path[0] === 'sheets') {
      return { ...op, insert: (op.insert as Sheet[]).map((sheet, i) => {
        const id = sheetAt([...path, op.at + i]);
        return id === undefined ? sheet : convertSheet(sheet, [...path, op.at + i], id, reading, 'canonical');
      }) };
    }
    if (!('edit' in op)) {
      const now = after(path), sheet = sheetAt(path), origin = now && originAt(own, now);
      const others = origin && this.#show(origin.text, origin.kind, { sheet });
      const show = (value: unknown, at: Path): unknown =>
        convert(value, at, sheet, now ? own : undefined, origin?.text, others, reading, 'canonical');
      return 'set' in op
        ? { path, set: show(op.set, now ?? path) }
        : { ...op, insert: op.insert.map((item, i) => show(item, [...now ?? path, op.at + i])) };
    }
    const edit = op.edit as GridEdit, sheet = sheetAt(path);
    if (!('cells' in edit)) return op;
    const read = (text: string, kind: Kind): string => this.#show(text, kind, { sheet });
    const cells = edit.cells.map(([row, column, cell]) => [row, column, cell && inCell(cell, read)] as const);
    return { path, edit: { cells } satisfies GridEdit };
  }

  // What has to be written differently now that things are elsewhere.
  *#differences(moved: ReadonlySet<ObjectId>): Generator<Op> {
    yield* this.#textDifferences([]);
    for (const [i, { grid }] of this.#replica.document.sheets.entries()) {
      const sheet = this.#structure!.ids[i]!, isMoved = moved.has(sheet), cells: [number, number, Cell][] = [];
      const seen = this.#shown.sheets[i]!.grid;
      grid.eachFormula((row, column, own) => {
        if (!isMoved && !own.table && (own.formula === undefined || !leadsElsewhere(own.formula))) return;
        const cell = seen.cell(row, column)!;
        const now = inCell(own, (text, kind) => this.#show(text, kind, { sheet }));
        if (now.formula !== cell.formula || now.array !== cell.array || !sameTable(now, cell)) cells.push([row, column, now]);
      });
      if (cells.length) yield { path: [...SHEETS, i, 'grid'], edit: { cells } satisfies GridEdit };
    }
  }

  *#textDifferences(at: Path): Generator<Op> {
    const own = this.#replica.document, structure = this.#structure!;
    let ranges: Where['ranges'], last = at;
    for (const { path, text, kind } of textsIn(get(own, at), at, own)) {
      if (!isSameThing(path, last)) ranges = undefined;
      last = path;
      const sheet = this.#sheetAt(path);
      const now = kind === 'title'
        ? structure.names[path[1] as number]!
        : this.#show(text, kind, { ...(sheet !== undefined && { sheet }), ...(ranges && { ranges }) });
      if (isOrigin(kind)) ranges = { canonical: text, shown: now };
      if (now !== get(this.#shown, path)) yield { path, set: now };
    }
  }
}

type EditOp = Extract<Op, { edit: unknown }>;
const movesLines = (op: Op): op is EditOp => 'edit' in op && ('insert' in (op.edit as GridEdit) || 'delete' in (op.edit as GridEdit));
const follows = (op: Op): boolean => 'edit' in op && 'follows' in (op.edit as GridEdit);

// Whether what lines do to references comes with them, in the operations from this one on (`shiftReferences`).
function isWithReferences(ops: readonly Op[], from: number): boolean {
  const next = ops.slice(from).find((op) => follows(op) || movesLines(op));
  return next !== undefined && follows(next);
}

// ---- the workbook everyone started from ----

interface Originals {
  readonly ids: readonly ObjectId[];
  readonly names: ReadonlyMap<ObjectId, string>;
  readonly byName: ReadonlyMap<string, ObjectId>;
}

function originalsOf({ sheets }: Workbook): Originals {
  const ids = sheets.map((_, i) => elementId(propertyId('', 'sheets'), [0, i]));
  return {
    ids,
    names: new Map(sheets.map(({ name }, i) => [ids[i]!, name])),
    byName: new Map(sheets.map(({ name }, i) => [name.toLowerCase(), ids[i]!])),
  };
}

// Two people may give two sheets the same name at once. The one that has been there longer keeps it.
function uniqueNames(sheets: readonly Sheet[], ids: readonly ObjectId[], { names }: Originals): string[] {
  const result = sheets.map(({ name }) => name), taken = new Set<string>();
  const age = (id: ObjectId): readonly number[] =>
    (id.startsWith('@') ? [1, ...id.slice(1).split('.').map(Number).reverse()] : [0, Number(id.slice(id.indexOf('#') + 1))]);
  const order = ids.map((id, i) => ({ i, age: age(id), isOriginal: names.get(id) === result[i] })).sort((a, b) =>
    Number(b.isOriginal) - Number(a.isOriginal) ||
    a.age[0]! - b.age[0]! || a.age[1]! - b.age[1]! || (a.age[2] ?? 0) - (b.age[2] ?? 0));
  for (const { i } of order) {
    if (taken.has(result[i]!.toLowerCase())) result[i] = sheetName(result[i]!, [...taken]);
    taken.add(result[i]!.toLowerCase());
  }
  return result;
}

// Whether a change brings rows, columns or sheets in or takes them away, moves them or gives them another name.
const rearranges = (op: ChangeOp): boolean =>
  'object' in op &&
    (op.object === '/sheets' || ('key' in op ? op.key === 'name' : !('format' in op) && /\/(rows|columns)$/.test(op.object)));

// ---- values with references in them ----

const isGridOrList = (path: Path): boolean => path[0] === 'sheets' && (path.length === 1 || (path.length === 3 && path[2] === 'grid'));

const hasReferences = (cell: Cell): boolean => cell.formula !== undefined || cell.array !== undefined || cell.table !== undefined;

function inCell(cell: Cell, reading: (text: string, kind: Kind) => string): Cell {
  const { formula, array, table } = cell;
  if (!hasReferences(cell)) return cell;
  if (array === undefined && !table) {
    const now = reading(formula!, 'formula');
    return now === formula ? cell : { ...cell, formula: now };
  }
  return {
    ...cell,
    ...(formula !== undefined && { formula: reading(formula, 'formula') }),
    ...(array !== undefined && { array: reading(array, 'range') }),
    ...(table && { table: {
      range: reading(table.range, 'range'),
      ...(table.rowInput !== undefined && { rowInput: reading(table.rowInput, 'formula') }),
      ...(table.columnInput !== undefined && { columnInput: reading(table.columnInput, 'formula') }),
    } }),
  };
}

const sameTable = ({ table: a }: Cell, { table: b }: Cell): boolean =>
  a?.range === b?.range && a?.rowInput === b?.rowInput && a?.columnInput === b?.columnInput;

const isOrigin = (kind: Kind): boolean => kind === 'ranges' || kind === 'point';
const isCounted = (kind: Kind): boolean => kind === 'relative' || kind === 'corner';
// Nothing counts from a place in another condition or picture, even if its own is missing.
const isSameThing = (a: Path, b: Path): boolean => a[1] === b[1] && a[2] === b[2] && a[3] === b[3];

// A value for a path of `within` with its references read the other way. `ranges` are for a part of something that counts
// from there; `form` is which of the two forms the value is in, and `ranges` first.
function convert(
  value: unknown, path: Path, sheet: ObjectId | undefined, within: Workbook | undefined, ranges: string | undefined,
  others: string | undefined, reading: Reading, form: 'shown' | 'canonical',
): unknown {
  const pair = (a: string, b: string): Where['ranges'] => (form === 'shown' ? { shown: a, canonical: b } : { canonical: a, shown: b });
  let origin = ranges !== undefined && others !== undefined ? pair(ranges, others) : undefined, last = path;
  const changes: Op[] = [];
  for (const { path: at, text, kind } of textsIn(value, path, within)) {
    if (!isSameThing(at, last)) origin = undefined;
    last = at;
    const now = reading(text, kind, { ...(sheet !== undefined && { sheet }), ...(origin && { ranges: origin }) }, at);
    if (isOrigin(kind)) origin = pair(text, now);
    if (now === text) continue;
    if (at.length === path.length) return now;
    changes.push({ path: at.slice(path.length), set: now });
  }
  return changes.length ? applyAll(value, changes) : value;
}

function convertSheet(sheet: Sheet, path: Path, id: ObjectId, reading: Reading, form: 'shown' | 'canonical'): unknown {
  const cells: [number, number, Cell][] = [];
  sheet.grid.eachFormula((row, column, cell) => {
    const now = inCell(cell, (text, kind) => reading(text, kind, { sheet: id }, path));
    if (now.formula !== cell.formula || now.array !== cell.array || !sameTable(now, cell)) cells.push([row, column, now]);
  });
  const known = cells.length ? { ...sheet, grid: sheet.grid.edited({ cells }) } : sheet;
  return convert(known, path, id, undefined, undefined, undefined, reading, form);
}

// Of several operations that were done one after the other: where what was at a path after one is after all of them.
function pathsAfter(ops: readonly Op[]): (path: Path, index: number) => Path | undefined {
  const moving = [...ops.entries()].filter(([, op]) => !('set' in op || 'edit' in op));
  return (path, index) => {
    let now: Path | undefined = path;
    for (const [i, op] of moving) if (now && i > index) now = mapPath(now, op);
    return now;
  };
}

function mapTexts(place: object, reading: (text: string) => string): Record<string, string> {
  const texts = Object.entries(place).filter(([key, value]) => key !== 'object' && typeof value === 'string');
  return Object.fromEntries(texts.map(([key, value]) => [key, reading(value as string)]));
}
