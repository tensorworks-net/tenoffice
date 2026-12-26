// As core/edit/replica.fuzz.test.ts, for workbooks: several people insert and delete rows and columns, write values and
// formulas, change merges, conditions and names, rename, add, move and delete sheets, undo and redo, and hear of each
// other at random. What a command does to a plain workbook it does here; in the end all have the same; and taking
// everything back gives the workbook of the beginning.
import { expect, test } from 'vitest';
import { sessions } from '../../../test/sessions.ts';
import { applyAll, type Op } from '../../core/document/op.ts';
import type { ChangeOp } from '../../core/edit/change.ts';
import { strangers } from '../../core/edit/testing.ts';
import { MAX_COLUMNS, MAX_ROWS, type GridEdit } from '../grid.ts';
import { internFormat } from '../format.ts';
import type { Cell, Sheet, Workbook } from '../model.ts';
import { cellName, prefixName, rangeName } from '../refs.ts';
import { shiftReferences, type SheetEdit } from '../shift.ts';
import { repair, validate } from './check.ts';
import { SharedWorkbook } from './shared.ts';
import { pick, random, sheet, workbook, type Dice } from './testing.ts';
import { textsIn } from './texts.ts';

const RUNS = Number(process.env['FUZZ'] ?? 15), FIRST = Number(process.env['SEED'] ?? 1);

const anchor = (from: string, to: string) => ({ from: { cell: from, dx: 1, dy: 1 }, to: { cell: to, dx: 0, dy: 0 } });
const START = workbook([
  sheet('S', {
    A1: 1, B2: '=A1+$C$5', C3: '=SUM(A1:B9)+t!A5', A5: '=T!$B$3', D4: '=SUM(A4:$C$9)', E1: '=SUM(C:D)+SUM(2:4)',
    F2: { formula: 'B1:B3*2', array: 'F2:F4' }, XFD1: 'edge', A1048576: 'end', B7: '="S!A5"&S!A5',
  }, {
    merges: ['A8:B9', 'D1:D2'],
    conditions: [
      { ranges: 'B2:C4 E5', priority: 1, rule: { type: 'formula', formulas: ['A1>$A$3', 'SUM(B2:$C$7)>T!B3'] } },
      { ranges: 'A1:A9 C:D', priority: 2, rule: { type: 'duplicates' } },
    ],
    validations: [{ ranges: 'D3:D8', type: 'list', formulas: ['$F$1:$F$3'] }],
    comments: [{ id: 'c1', cell: 'B3', text: { blocks: [] }, box: anchor('C2', 'D6') }],
    drawings: [
      {
        anchor: anchor('B2', 'D6'),
        drawing: { type: 'chart', id: 'd', chart: { plots: [], axes: [], series: [{ values: { formula: 'T!$B$2:$B$5' } }] } } as never,
      },
      { anchor: anchor('A3', 'C5'), move: 'oneCell', drawing: { type: 'shape', id: 'e' } as never },
      { anchor: anchor('C2', 'F4'), move: 'absolute', drawing: { type: 'shape', id: 'f' } as never },
    ],
    links: [{ range: 'C2', link: { anchor: 'T!A4' } }],
  }),
  sheet('T', { A1: '=S!A1:B4', B3: 3, C1: '=SUM(S:Third!A1)+S!Total', A4: '=Missing!A1+[1]S!A1', B5: '=B4#+Third!C3' }, {
    tables: [{
      id: 't', name: 'Table1', range: 'A2:C5', columns: [{ name: 'a' }, { name: 'b', formula: 'T!$B$1' }, { name: 'c' }],
      filter: { range: 'A2:C5', columns: { 1: { type: 'top', count: 3 } } },
    }],
  }),
  {
    ...sheet('Third', { C3: '=T!B3' }),
    grid: sheet('', { C3: '=T!B3', D9: 9 }).grid.edited({ rows: { height: 30 }, at: 2, count: 5 }).edited({
      columns: { hidden: true }, at: 7, count: MAX_COLUMNS - 7,
    }),
  },
], { names: [{ name: 'Total', formula: 'S!$A$1:$B$5+S!A5' }] });

function randomPlace(dice: Dice, sheets: readonly Sheet[], home: Sheet): string {
  const other = dice(3) ? home : sheets[dice(sheets.length)]!;
  // Now and then a name that may be nobody's at the moment, or someone else's than in the beginning.
  const before = !dice(20) ? prefixName({ sheet: ['S', 'T', 'Third'][dice(3)]! })
    : other === home && dice(4) ? ''
    : prefixName({ sheet: other.name });
  const corner = (row: number, column: number): string =>
    cellName(row, column).replace(/^([A-Z]+)(\d+)$/, (_, a: string, b: string) => `${dice(3) ? '' : '$'}${a}${dice(3) ? '' : '$'}${b}`);
  const row = dice(11), column = dice(7);
  switch (dice(8)) {
    case 0: return `${before}${cellName(0, column).slice(0, -1)}:${cellName(0, column + dice(3)).slice(0, -1)}`;
    case 1: return `${before}${row + 1}:${row + 1 + dice(3)}`;
    case 2: case 3: case 4: return `${before}${corner(row, column)}:${corner(row + dice(4), column + dice(3))}`;
    default: return before + corner(row, column);
  }
}
const randomFormula = (dice: Dice, sheets: readonly Sheet[], home: Sheet): string =>
  Array.from({ length: 1 + dice(2) }, () => (dice(2) ? `SUM(${randomPlace(dice, sheets, home)})` : randomPlace(dice, sheets, home)))
    .join('+');

const FORMATS = [undefined, internFormat({ font: { bold: true } }), internFormat({ number: '0.00' })];
const randomRange = (dice: Dice): string => {
  const top = dice(10), left = dice(6);
  if (!dice(8)) {
    return rangeName(dice(2) ? { top: 0, left, bottom: MAX_ROWS - 1, right: left + dice(2) } : {
      top, left: 0, bottom: top + dice(2), right: MAX_COLUMNS - 1,
    });
  }
  return rangeName({ top, left, bottom: top + dice(3), right: left + 1 + dice(2) });
};

let named = 0;

function randomCommand(book: Workbook, dice: Dice): Op[] {
  const { sheets } = book;
  if (!sheets.length) return [{ path: ['sheets'], at: 0, remove: 0, insert: [sheet(`N${++named}`)] }];
  const index = dice(sheets.length), home = sheets[index]!, path = ['sheets', index];
  const shifted = (ops: Op[], edit: SheetEdit): Op[] => [...ops, ...shiftReferences(book, home.id, edit)];
  switch (dice(17)) {
    case 0: case 1: case 2: {
      const what = dice(2) ? 'rows' as const : 'columns' as const, at = dice(what === 'rows' ? 11 : 7), count = 1 + dice(3);
      const edit = dice(2) ? { insert: what } : { delete: what };
      if (dice(3)) return shifted([{ path: [...path, 'grid'], edit: { ...edit, at, count } }], { ...edit, at, count });
      const next = at + count + 1 + dice(3), more = 1 + dice(2);
      return shifted(
        [{ path: [...path, 'grid'], edit: { ...edit, stretches: [[at, count], [next, more]] } }],
        { ...edit, lines: [[at, at + count - 1], [next, next + more - 1]] },
      );
    }
    case 3: case 4: case 5: case 6: {
      const cells = Array.from({ length: 1 + dice(4) }, (): [number, number, Cell | null] => {
        const row = dice(20) ? dice(11) : MAX_ROWS - 1 - dice(3), column = dice(20) ? dice(7) : MAX_COLUMNS - 1 - dice(3);
        const format = FORMATS[dice(3)];
        const old = home.grid.cell(row, column);
        if (old && dice(3) === 0) return [row, column, { ...old, ...(format && { format }) }];
        return [
          row, column,
          dice(6)
            ? { ...(dice(3) ? { formula: randomFormula(dice, sheets, home) } : { value: dice(99) }), ...(format && { format }) }
            : null,
        ];
      });
      return [{ path: [...path, 'grid'], edit: { cells } satisfies GridEdit }];
    }
    case 15: case 16: {
      // Rows or columns of a range change places, as when it is sorted.
      const top = dice(8), left = dice(5), range = { top, left, bottom: top + 1 + dice(3), right: left + 1 + dice(2) }, byColumn = !dice(4);
      const [first, last] = byColumn ? [range.left, range.right] : [range.top, range.bottom];
      const lines = Array.from({ length: last - first + 1 }, (_, i) => first + i), from = lines.toSorted(() => dice(3) - 1);
      const cells: [number, number, Cell | null][] = [];
      for (const [i, line] of lines.entries()) {
        for (let row = range.top; row <= range.bottom; row++) for (let column = range.left; column <= range.right; column++) {
          if ((byColumn ? column : row) !== line) continue;
          const old = byColumn ? home.grid.cell(row, from[i]!) : home.grid.cell(from[i]!, column);
          cells.push([row, column, old ? { ...old, ...(old.formula !== undefined && dice(2) && { formula: randomFormula(dice, sheets, home) }) } : null]);
        }
      }
      const carried = lines.map((line, i) => (byColumn
        ? { from: { ...range, left: from[i]!, right: from[i]! }, to: { row: range.top, column: line } }
        : { from: { ...range, top: from[i]!, bottom: from[i]! }, to: { row: line, column: range.left } }));
      return [{ path: [...path, 'grid'], edit: { cells, carried } satisfies GridEdit }];
    }
    case 7: return [{
      path: [...path, 'grid'],
      edit: dice(2)
        ? { rows: { height: dice(2) ? dice(40) : null, hidden: true }, at: dice(9), count: 1 + dice(5) }
        : { columns: { width: dice(40) }, at: dice(6), count: 1 + dice(3) },
    }];
    case 8: {
      const count = home.merges?.length ?? 0, at = dice(count + 1);
      if (count && dice(3) === 0) return [{ path: [...path, 'merges', dice(count)], set: randomRange(dice) }];
      return [{
        path: [...path, 'merges'], at, remove: at < count ? dice(2) : 0,
        insert: dice(2) || at === count ? [randomRange(dice)] : [],
      }];
    }
    case 9: case 10: {
      const count = home.conditions?.length ?? 0, at = dice(count + 1);
      if (at === count) {
        return [{
          path: [...path, 'conditions'], at, remove: 0,
          insert: [{
            ranges: `${randomRange(dice)} ${randomRange(dice)}`, priority: 9,
            rule: { type: 'formula', formulas: [randomFormula(dice, sheets, home)] },
          }],
        }];
      }
      // If its cells are gone, a formula counts from nowhere, and says #REF! until they are back.
      const isNowhere = home.conditions![at]!.ranges === '#REF!';
      switch (dice(isNowhere ? 2 : 4)) {
        case 0: return [{ path: [...path, 'conditions'], at, remove: 1, insert: [] }];
        case 1: return [{ path: [...path, 'conditions', at, 'ranges'], set: randomRange(dice) }];
        case 2: return [{
          path: [...path, 'conditions', at, 'rule'], set: { type: 'formula', formulas: [randomFormula(dice, sheets, home)] },
        }];
        default: return [
          { path: [...path, 'conditions', at, 'ranges'], set: randomRange(dice) },
          { path: [...path, 'conditions', at, 'rule'], set: { type: 'formula', formulas: [randomFormula(dice, sheets, home)] } },
        ];
      }
    }
    case 11: {
      const count = book.names.length, at = dice(count + 1);
      const formula = `${prefixName({ sheet: home.name })}${cellName(dice(9), dice(6)).replace(/^([A-Z]+)/, dice(3) ? '$$$1$$' : '$1')}`;
      return at === count ? [{ path: ['names'], at, remove: 0, insert: [{ name: `n${dice(99)}`, formula }] }]
        : dice(3) ? [{ path: ['names', at, 'formula'], set: formula }]
        : [{ path: ['names'], at, remove: 1, insert: [] }];
    }
    case 12: {
      const at = [...path, 'drawings', dice(3)], top = dice(9), left = dice(6), to = cellName(top + dice(5), left + dice(4));
      if (!home.drawings || at.at(-1) as number >= home.drawings.length) return [];
      return [
        { path: [...at, 'move'], set: pick(dice, ['oneCell', 'absolute', undefined]) },
        { path: [...at, 'anchor'], set: anchor(cellName(top, left), to) },
        { path: [...at, 'anchor', 'from', 'cell'], set: cellName(top, left) },
        { path: [...at, 'anchor', 'to', 'cell'], set: to },
      ].filter(() => !dice(2));
    }
    case 13: {
      const name = dice(4) ? `${['New', 'My sheet', "It's", 'T'][dice(4)]} ${++named}` : ['S', 'T', 'Third', 'Missing'][dice(4)]!;
      if (sheets.some((other) => other.name === name)) return [];
      if (dice(2)) return shifted([{ path: [...path, 'name'], set: name }], { rename: name });
      const own = sheet(
        name, { A1: `=${prefixName({ sheet: name })}B2+B3+${randomFormula(dice, sheets, home)}`, B2: 2 },
        { id: `id${++named}`, merges: ['A5:B6'] },
      );
      return [{ path: ['sheets'], at: index, remove: 0, insert: [own] }];
    }
    default:
      if (dice(2)) return [{ path: ['sheets'], move: index, count: 1, to: dice(sheets.length) }];
      return shifted([{ path: ['sheets'], at: index, remove: 1, insert: [] }], { remove: true });
  }
}

const plain = (book: Workbook): unknown => JSON.parse(JSON.stringify(book));

// Without what is at the end of the sheets: what is pushed over it comes back when there is room again, which a plain
// workbook cannot do, for it has forgotten.
const EDGE = 200;
const withoutEdge = (book: Workbook): unknown => plain({ ...book, sheets: book.sheets.map((one) => {
  const { rows = [], columns = [], cells = [] } = one.grid.toJSON();
  const cut = <T>(runs: Iterable<readonly [number, number, T]>, end: number) =>
    [...runs].filter(([at]) => at < end).map(([at, count, value]) => [at, Math.min(count, end - at), value] as const);
  return { ...one, grid: {
    rows: cut(rows, MAX_ROWS - EDGE), columns: cut(columns, MAX_COLUMNS - EDGE),
    cells: [...cells].filter(([row, column]) => row < MAX_ROWS - EDGE && column < MAX_COLUMNS - EDGE),
  } as never };
}) });

// A plain workbook has forgotten what its references lost with a sheet, so from the first that is deleted on they may come to
// differ from it when a sheet moves again. Nor does it know which sheet has a number behind its name only because another one
// has the same name. Everything else must not differ.
const NUMBER = / \(\d+\)$/;
const hasLost = (me: SharedWorkbook, what = /^\/sheets$/): boolean =>
  me.changes().some(({ ops }) => ops.some((op) => ('delete' in op && what.test(op.object)) || ('undo' in op && what === LINES)));
const LINES = /\/(rows|columns)$/;
// In a condition or validation B1>0 can mean the cell above, which there is none of in the first row. The shared workbook still
// knows it when the condition comes to lie further down; the document alone has only #REF!. So where that is what it has now
// and there was one before, the two are not compared.
type Ruled = { readonly conditions?: readonly { readonly rule?: unknown }[]; readonly validations?: readonly { readonly formulas?: unknown }[] };
const rulesOf = ({ sheets }: Workbook): unknown[][] =>
  (sheets as readonly Ruled[]).map(({ conditions = [], validations = [] }) => [...conditions.map(({ rule }) => rule), ...validations.map(({ formulas }) => formulas)]);
const isNowhere = (rule: unknown): boolean => JSON.stringify(rule ?? null).includes('#REF!');
function withoutNowhere(book: Workbook, alone: Workbook): Workbook {
  const lost = rulesOf(alone).map((rules) => rules.map(isNowhere));
  return { ...book, sheets: book.sheets.map((sheet, i) => {
    const { conditions, validations } = sheet, at = conditions?.length ?? 0;
    return {
      ...sheet,
      ...(conditions && { conditions: conditions.map((one, k) => (lost[i]?.[k] ? { ...one, rule: { type: 'formula', formulas: [] } } : one)) }),
      ...(validations && { validations: validations.map((one, k) => (lost[i]?.[at + k] ? { ...one, formulas: [] } : one)) }),
    } as typeof sheet;
  }) };
}
const isStructural = (op: Op): boolean =>
  (op.path[0] === 'sheets' && (op.path.length === 1 || op.path[2] === 'name')) ||
    ('edit' in op && ('insert' in (op.edit as object) || 'delete' in (op.edit as object)));
// What `shiftReferences` says about references is true already when the rows, columns or sheets themselves have changed, so
// nothing is sent for it. Otherwise the two do not mean the same, and undoing it would not bring everything back. Except
// for ranges that have lost an end (ends.ts), and that what was written when there was no such sheet does not know that it has
// come to mean one, nor does it go along with the condition that it is in; and that 't!A5' becomes 'T!A5' if T is called so
// again after it had another name.
const NAMES = ['S', 'T', 'Third', 'Missing'];
const straysIn = ({ sheets }: Workbook, where: unknown): string[] => {
  const written = JSON.stringify(where);
  return NAMES.filter((name) => !sheets.some((one) => one.name === name) && new RegExp(`\\b${name}[!:]`).test(written));
};
const isFound = ({ sheets }: Workbook, strays: ReadonlySet<string>): boolean => sheets.some(({ name }) => strays.has(name));
const isExcepted = (before: Workbook, ops: readonly Op[], strays: ReadonlySet<string>): boolean =>
  isFound(before, strays) || straysIn(before, before.sheets.map(({ conditions = [] }) => conditions)).length > 0 ||
    ops.some((op) => 'set' in op && op.path[2] === 'name' && op.set === 'T');
const saysReferences = (op: ChangeOp): boolean =>
  'cells' in op || ('key' in op && ['formula', 'ranges', 'range', 'array', 'source', 'cell'].includes(op.key)) ||
    ('insert' in op && op.object.endsWith('/formulas'));
function withoutReferences(book: Workbook): Workbook {
  const texts = applyAll(book, [...textsIn(book, [])].filter(({ kind }) => kind !== 'title').map(({ path }): Op => ({ path, set: '' })));
  const blank = (cell: Cell): Cell =>
    ({ ...cell, ...(cell.formula !== undefined && { formula: '' }), ...(cell.array !== undefined && { array: '' }) });
  return { ...texts, sheets: texts.sheets.map((one) => ({
    ...one, name: one.name.replace(NUMBER, ''),
    grid: one.grid.edited({ cells: [...one.grid.cells()].map(([row, column, cell]) => [row, column, blank(cell)] as const) }),
  })) };
}

const same = (book: Workbook): Workbook => book;

// Nobody can tell from a change that a table has a column without a name. Then a command may find itself unable to do what
// it is asked for, but the workbook is the same for all, and what can be done in it still can.
function commandIfAny(book: Workbook, dice: Dice): Op[] {
  try {
    const ops = randomCommand(book, dice);
    applyAll(book, ops);
    return ops;
  } catch {
    return [];
  }
}

test(`${RUNS} random sessions with changes that come damaged`, () => {
  for (const seed of sessions(FIRST, RUNS)) {
    strangers({
      dice: random(seed),
      make: (client) => new SharedWorkbook(START, client),
      edit: commandIfAny,
      same: (actual, wanted, where) => expect(plain(actual as Workbook), `seed ${seed}, ${where}`).toEqual(plain(wanted as Workbook)),
    });
  }
}, 2_000 * RUNS);

test(`${RUNS} random sessions converge`, () => {
  const start = plain(START);
  for (const seed of sessions(FIRST, RUNS)) {
    const dice = random(seed);
    const people = Array.from({ length: 2 + dice(2) }, (_, i) => new SharedWorkbook(START, { client: i + 1, piece: 2 + dice(20) }));
    const own = people.map(() => new Map<number, { readonly count: number; off: boolean }>()), strays = new Set(['Missing']);
    for (let step = 0; step < 24; step++) {
      const who = dice(people.length), me = people[who]!, mine = own[who]!, action = dice(10), before = me.document;
      const label = `seed ${seed}, step ${step}`;
      if (action < 6) {
        const ops = randomCommand(before, dice);
        const compared = (hasLost(me) || isFound(before, strays) || before.sheets.some(({ name }) => NUMBER.test(name))) && ops.some(isStructural)
          ? withoutReferences
          : same;
        const { changes, ops: done } = me.commit(ops);
        for (const name of straysIn(before, ops)) strays.add(name);
        const alone = applyAll(before, ops), hadNowhere = ops.some(isStructural) && rulesOf(before).flat().some(isNowhere);
        const known = (book: Workbook): Workbook => (hadNowhere ? withoutNowhere(book, alone) : book);
        expect(withoutEdge(compared(known(me.document))), `${label}: ${JSON.stringify(ops)}`)
          .toEqual(withoutEdge(compared(known(alone))));
        expect(plain(applyAll(before, done)), `${label}: what is told`).toEqual(plain(me.document));
        if (compared === same && ops.some(isStructural) && !hasLost(me, LINES) && !isExcepted(before, ops, strays)) {
          expect(changes.flatMap((change) => change.ops).filter(saysReferences), `${label}: ${JSON.stringify(ops)}`).toEqual([]);
        }
        if (changes.length) mine.set(changes[0]!.seq, { count: changes.length, off: false });
      } else if (action < 8 && mine.size) {
        const [seq, edit] = [...mine][dice(mine.size)]!, { ops: done } = me.toggle([[me.client, seq, edit.count]], (edit.off = !edit.off));
        expect(plain(applyAll(before, done)), `${label}: undone`).toEqual(plain(me.document));
      } else {
        const other = people[dice(people.length)]!;
        const { ops: done, refused } = me.merge(JSON.parse(JSON.stringify(other.changes(dice(4) ? me.version : {}))));
        expect(refused, label).toEqual([]);
        expect(plain(applyAll(before, done)), `${label}: merged`).toEqual(plain(me.document));
      }
    }
    for (let i = 0; i < 2; i++) for (const from of people) for (const to of people) to.merge(from.changes(to.version));
    for (const person of people) expect(plain(person.document), `seed ${seed}`).toEqual(plain(people[0]!.document));
    const repaired = applyAll(people[0]!.document, repair(people[0]!.document));
    expect([...validate(repaired)], `seed ${seed}, repaired`).toEqual([]);
    const late = new SharedWorkbook(START, 99);
    late.merge(JSON.parse(JSON.stringify(people[0]!.changes())));
    expect(plain(late.document), `seed ${seed}, someone new`).toEqual(plain(people[0]!.document));
    for (const [who, mine] of own.entries()) {
      for (const [seq, { count, off }] of mine) if (!off) people[who]!.toggle([[people[who]!.client, seq, count]], true);
      for (const person of people) person.merge(people[who]!.changes(person.version));
    }
    for (const person of people) expect(plain(person.document), `seed ${seed}, all undone`).toEqual(start);
  }
}, 2_000 * RUNS);
