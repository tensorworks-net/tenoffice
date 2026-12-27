import { expect, test } from 'vitest';
import { applyAll, type Op } from '../core/document/op.ts';
import { gridOf, MAX_ROWS } from './grid.ts';
import type { Cell, Sheet, Workbook } from './model.ts';
import { parseCell, parseRange } from './refs.ts';
import { renameInFormula, shiftReferences, type SheetEdit } from './shift.ts';

const sheet = (id: string, cells: Record<string, string> = {}, more: Partial<Sheet> = {}): Sheet => ({
  id, name: id,
  grid: gridOf({
    cells: Object.entries(cells).map(([name, formula]) => [parseCell(name)!.row, parseCell(name)!.column, { formula }] as const),
  }),
  ...more,
});
const workbook = (sheets: Sheet[], more: Partial<Workbook> = {}): Workbook => ({
  kind: 'sheets', sheets, names: [],
  styles: {},
  calculation: {},
  media: {},
  properties: {},
  theme: {} as Workbook['theme'],
  ...more,
});

// The edit of the grid or the list of sheets, then the references.
function edited(book: Workbook, edit: SheetEdit, id = 'S'): Workbook {
  const index = book.sheets.findIndex((s) => s.id === id), ops: Op[] = [];
  if ('remove' in edit) ops.push({ path: ['sheets'], at: index, remove: 1, insert: [] });
  else if ('rename' in edit) ops.push({ path: ['sheets', index, 'name'], set: edit.rename });
  else if (!('move' in edit || 'lines' in edit) && !edit.within) ops.push({ path: ['sheets', index, 'grid'], edit });
  return applyAll(book, [...ops, ...shiftReferences(book, id, edit)]);
}
const formulaAt = (book: Workbook, name: string, index = 0) => {
  const { row, column } = parseCell(name)!;
  return book.sheets[index]!.grid.cell(row, column)?.formula;
};
// What becomes of a formula far away from the edit.
const shifted = (formula: string, edit: SheetEdit) =>
  formulaAt(edited(workbook([sheet('Other', { A1: formula }), sheet('S')]), edit), 'A1');

test.each([
  ['S!A5', 'S!A7'],
  ['S!$A$5', 'S!$A$7'],
  ['S!A2', 'S!A2'],
  ['SUM(S!A2:A9)', 'SUM(S!A2:A11)'],
  ['S!A:A', 'S!A:A'],
  ['S!4:6', 'S!6:8'],
  ['A5+Other!A5', 'A5+Other!A5'],
  ['"S!A5"&s!a5', '"S!A5"&s!A7'],
  ['[1]S!A5', '[1]S!A5'],
  ['S!A1048576', 'S!#REF!'],
])('two rows inserted before row 4: %s becomes %s', (before, after) => {
  expect(shifted(before, { insert: 'rows', at: 3, count: 2 })).toBe(after);
});

test.each([
  ['S!A5', 'S!#REF!'],
  ['S!A9', 'S!A7'],
  ['SUM(S!A1:A5)', 'SUM(S!A1:A3)'],
  ['SUM(S!A4:A5)', 'SUM(S!#REF!)'],
  ['SUM(S!A5:A9)', 'SUM(S!A4:A7)'],
  ['S!A9:A1', 'S!A7:A1'],
])('rows 4 and 5 deleted: %s becomes %s', (before, after) => {
  expect(shifted(before, { delete: 'rows', at: 3, count: 2 })).toBe(after);
});

test('columns move as rows do', () => {
  expect(shifted('S!B1+SUM(S!B1:D1)+S!$C:$D', { delete: 'columns', at: 1, count: 1 })).toBe('S!#REF!+SUM(S!B1:C1)+S!$B:$C');
});

test('cells pushed aside only take along what is all in their columns', () => {
  const edit: SheetEdit = { insert: 'rows', at: 0, count: 1, within: [0, 1] };
  expect(shifted('S!A1:B2+S!A1:C2+S!C1', edit)).toBe('S!A2:B3+S!A1:C2+S!C1');
});

test('cells cut and pasted are followed, pasted over are lost', () => {
  const edit: SheetEdit = { move: parseRange('A1:A3')!, to: { row: 9, column: 2 } };
  expect(shifted('S!A2+SUM(S!A1:A3)+S!C11+S!B1', edit)).toBe('S!C11+SUM(S!C10:C12)+S!#REF!+S!B1');
  expect(shifted('SUM(S!A1:A9)', { move: parseRange('A9')!, to: { row: 11, column: 0 } })).toBe('SUM(S!A1:A12)');
});

test.each([
  ['B6:B7', 'B3', 'B2:B7', 'B2:B5'],
  ['B2:B3', 'B5', '$B$2:$B$7', '$B$4:$B$7'],
  ['F2:G2', 'C2', 'B2:G2', 'B2:E2'],
  ['B6:B7', 'B3', 'B2:B6', 'B2:B3'],
  ['B6:B7', 'B3', 'B4:B7', 'B3:B5'],
  ['B6:B7', 'B3', 'B4:B8', 'B5:B8'],
  ['B6:B7', 'B3', 'B2:C7', 'B2:C7'],
  ['B5:B7', 'B4', 'B4:B6', 'B4:B5'],
  ['B1', 'B3', 'B1:B1048576', 'B1:B1048576'],
  ['D2:D4', 'B3', 'B4:B8', 'B6:B8'],
  ['D2:D4', 'B3', 'B3:D3', 'B4:B4'],
  ['C5:D6', 'B2', 'C2:C5', 'B2:B2'],
  ['D2:E4', 'C1', 'D2:F2', 'D2:F2'],
  ['B2:C3', 'C4', 'C3:D4', 'D5:D5'],
  ['A1:B3', 'C3', 'B3:C4', 'D4:D5'],
  ['C5:E5', 'A3', 'B3:C5', 'A3:B3'],
  ['B3:E4', 'C1', 'C2:F4', 'D3:F4'],
  ['F2:F5', 'C3', 'C3:F6', 'C4:F6'],
  ['B2:D4', 'D4', 'D1:E5', 'D1:E3'],
])('cutting %s to %s in a formula referring to %s leaves %s', (from, to, before, after) => {
  const edit: SheetEdit = { move: parseRange(from)!, to: parseCell(to)! };
  expect(shifted(`SUM(S!${before})`, edit)).toBe(`SUM(S!${after})`);
});

test('moving rows 6 and 7 before row 3 keeps the sum over rows 2 through 7', () => {
  let book = workbook([sheet('Other', { A1: 'SUM(S!B2:B7)' }), sheet('S')]);
  book = edited(book, { insert: 'rows', at: 2, count: 2 });
  book = edited(book, { move: parseRange('8:9')!, to: { row: 2, column: 0 } });
  book = edited(book, { delete: 'rows', at: 7, count: 2 });
  expect(formulaAt(book, 'A1')).toBe('SUM(S!B2:B7)');
});

test('a formula that moves to another sheet still means the cells of the first', () => {
  const book = edited(workbook([sheet('S', { B1: 'A5+B2+T!C1', B2: '1' }), sheet('T')]), {
    move: parseRange('B1:B2')!,
    to: { row: 0, column: 0, sheet: 'T' },
  });
  expect(formulaAt(book, 'A1', 1)).toBe('S!A5+A2+C1');
});

test('formulas move with their own cells', () => {
  const book = edited(workbook([sheet('S', { A1: 'A9', A9: 'A1+A8' })]), { insert: 'rows', at: 4, count: 1 });
  expect([formulaAt(book, 'A1'), formulaAt(book, 'A9'), formulaAt(book, 'A10')]).toEqual(['A10', undefined, 'A1+A9']);
});

test('a sheet that is renamed is called by its new name, in quotes if it needs them', () => {
  expect(shifted("S!A1+'S'!A2+S!Total+SUM(S:Other!A1)+[1]S!A1", { rename: "It's new" }))
    .toBe("'It''s new'!A1+'It''s new'!A2+'It''s new'!Total+SUM('It''s new:Other'!A1)+[1]S!A1");
});

test('references to a sheet that is gone are lost, and 3D ones end at the next', () => {
  const book = workbook([sheet('S'), sheet('T'), sheet('U', { A1: 'S!A1+SUM(S:U!B2)+SUM(S:T!B2)' })], {
    names: [{ name: 'n', formula: 'S!$A$1' }],
  });
  const after = edited(book, { remove: true });
  expect(formulaAt(after, 'A1', 1)).toBe('#REF!A1+SUM(T:U!B2)+SUM(T!B2)');
  expect(after.names[0]!.formula).toBe('#REF!$A$1');
});

test('in names, only what is fixed moves', () => {
  const after = edited(workbook([sheet('S')], { names: [{ name: 'n', formula: 'S!$A$5+S!A5' }] }), {
    insert: 'rows', at: 0, count: 1,
  });
  expect(after.names[0]!.formula).toBe('S!$A$6+S!A5');
});

test('what belongs to cells goes with them, and is gone with them', () => {
  const book = workbook([sheet('S', {}, {
    merges: ['A1:B1', 'A5:B5', 'C4:C5'],
    comments: [{ id: '1', cell: 'A5', text: { blocks: [] } }, { id: '2', cell: 'A9', text: { blocks: [] } }],
    links: [{ range: 'A5:A6', link: { anchor: 'S!A9' } }],
    page: { rowBreaks: [2, 4, 9] },
    view: { frozenRows: 1 },
  })]);
  expect(edited(book, { delete: 'rows', at: 4, count: 1 }).sheets[0]).toMatchObject({
    merges: ['A1:B1'],
    comments: [{ id: '2', cell: 'A8' }],
    links: [{ range: 'A5', link: { anchor: 'S!A8' } }],
    page: { rowBreaks: [2, 8] },
    view: { frozenRows: 1 },
  });
});

test('the formulas of conditions count from their first cell', () => {
  const book = workbook([sheet('S', {}, {
    conditions: [{ ranges: 'A5:A9 C5', priority: 1, rule: { type: 'formula', formulas: ['AND(B5>0,$D$1>B7)'] } }],
    validations: [{ ranges: 'A5:A9', type: 'list', formulas: ['$F$1:$F$3'] }],
  })]);
  const { conditions, validations } = edited(book, { insert: 'rows', at: 0, count: 2 }).sheets[0]!;
  expect(conditions).toEqual([{ ranges: 'A7:A11 C7', priority: 1, rule: { type: 'formula', formulas: ['AND(B7>0,$D$3>B9)'] } }]);
  expect(validations).toEqual([{ ranges: 'A7:A11', type: 'list', formulas: ['$F$3:$F$5'] }]);
});

test('what is fixed in a condition and gone gives way to what comes after it, and thresholds are formulas too', () => {
  const book = workbook([
    sheet(
      'S',
      {},
      {
        conditions: [
          { ranges: 'B2:B9', priority: 1, rule: { type: 'formula', formulas: ['SUM(B2:$D$7)>$D$7'] } },
          {
            ranges: 'B2:B9', priority: 2,
            rule: {
              type: 'bar',
              min: { type: 'number', value: '$A$1' },
              max: { type: 'percent', value: '90' },
              color: { type: 'rgb', value: 'FF0000' },
            } as never,
          },
        ],
      },
    ),
  ]);
  const { conditions } = edited(edited(book, { delete: 'rows', at: 6, count: 1 }), { insert: 'rows', at: 0, count: 1 })
    .sheets[0]!;
  expect(conditions![0]!.rule).toMatchObject({ formulas: ['SUM(B3:$D$8)>#REF!'] });
  expect(conditions![1]!.rule).toMatchObject({ min: { value: '$A$2' }, max: { value: '90' } });
});

test('a link to a place that is gone leads nowhere', () => {
  const book = workbook([
    sheet(
      'S',
      {},
      {
        links: [
          { range: 'A1', link: { anchor: 'T!A4' } },
          { range: 'A2', link: { anchor: 'S!A9' } },
        ],
      },
    ),
    sheet('T'),
  ]);
  const after = edited(edited(book, { delete: 'rows', at: 8, count: 1 }), { remove: true }, 'T');
  expect(after.sheets[0]!.links!.map(({ link }) => link.anchor)).toEqual(['#REF!A4', 'S!#REF!']);
});

test('a link goes along with those of its cells that move', () => {
  const book = workbook([sheet('S', {}, { links: [{ range: 'A1:B3', link: { url: 'u' } }, { range: 'D1', link: { url: 'v' } }] })]);
  const links = (edit: SheetEdit): string[] => edited(book, edit).sheets[0]!.links!.map(({ range, link }) => `${range} ${link.url}`);
  expect(links({ move: parseRange('B1:B3')!, to: { row: 0, column: 7 } })).toEqual(['A1:A3 u', 'H1:H3 u', 'D1 v']);
  expect(links({ delete: 'columns', at: 1, count: 2, within: [0, 0] })).toEqual(['A2:B3 u', 'A1 u', 'B1 v']);
});

test('a condition stays on the cells that do not move', () => {
  const book = workbook([sheet('S', {}, { conditions: [{ ranges: 'A1:B3', priority: 1, rule: { type: 'duplicates' } }] })]);
  expect(edited(book, { move: parseRange('B2')!, to: { row: 4, column: 4 } }).sheets[0]!.conditions![0]!.ranges).toBe(
    'A1:B1 A2 A3:B3 E5',
  );
});

test('a table gets and loses columns, and its filter with it', () => {
  const book = workbook([sheet('S', {}, { tables: [{
    id: '1', name: 'T', range: 'B2:D9', columns: [{ name: 'a' }, { name: 'Column1' }, { name: 'c', formula: 'S!$B$1' }],
    filter: { range: 'B2:D9', columns: { 2: { type: 'top', count: 3 } } },
  }] })]);
  const more = edited(book, { insert: 'columns', at: 2, count: 1 }).sheets[0]!.tables![0]!;
  expect(more).toMatchObject({ range: 'B2:E9', filter: { range: 'B2:E9', columns: { 3: { type: 'top' } } } });
  expect(more.columns.map(({ name }) => name)).toEqual(['a', 'Column2', 'Column1', 'c']);
  const less = edited(book, { delete: 'columns', at: 1, count: 2 }).sheets[0]!.tables![0]!;
  expect(less).toEqual({
    id: '1', name: 'T', range: 'B2:B9',
    columns: [{ name: 'c', formula: 'S!#REF!' }],
    filter: { range: 'B2:B9', columns: { 0: { type: 'top', count: 3 } } },
  });
});

test('a filter that only some cells are pushed out of keeps its criteria where they are', () => {
  const filter = { range: 'B2:C9', columns: { 0: { type: 'top' as const, count: 3 } } }, book = workbook([sheet('S', {}, { filter })]);
  expect(edited(book, { insert: 'columns', at: 0, count: 1, within: [1, 3] }).sheets[0]!.filter).toEqual(filter);
  expect(edited(book, { insert: 'columns', at: 0, count: 1, within: [1, 8] }).sheets[0]!.filter).toEqual({ ...filter, range: 'C2:D9' });
});

test('moving the last rows within a filtered list keeps the filter and sort over all the rows', () => {
  const filter = {
    range: 'B2:D9', columns: { 1: { type: 'top' as const, count: 3 } },
    sort: { range: 'B3:D9', keys: [{ range: 'C3:C9', descending: true }] },
  };
  const book = workbook([sheet('S', {}, { filter })]);
  const moved = (from: string, row: number) => edited(book, { move: parseRange(from)!, to: { row, column: 0 } }).sheets[0]!.filter;
  expect(moved('8:9', 3)).toEqual(filter);
  expect(moved('3:4', 7)).toEqual(filter);
  expect(moved('8:9', 10)?.range).toBe('B2:D12');
  expect(moved('2:9', 10)).toMatchObject({ range: 'B11:D18', sort: { range: 'B12:D18' } });
});

test('a table stays as it is when one of its cells is moved away', () => {
  const book = workbook([
    sheet('S', {}, { tables: [{ id: 't', name: 'T', range: 'A1:B3', columns: [{ name: 'a' }, { name: 'b' }] }] }),
  ]);
  const move = { move: parseRange('B3')!, to: { row: 8, column: 6 } };
  expect(edited(book, move).sheets[0]!.tables).toEqual(book.sheets[0]!.tables);
});

test('drawings stretch with the cells under them, or only move', () => {
  const anchor = { from: { cell: 'B2', dx: 1, dy: 1 }, to: { cell: 'D6', dx: 0, dy: 0 } },
    drawing = { type: 'shape', id: '1' } as const;
  const book = workbook([
    sheet(
      'S',
      {},
      {
        drawings: [
          { anchor, drawing },
          { anchor, drawing, move: 'oneCell' },
          { anchor, drawing, move: 'absolute' },
        ],
      },
    ),
  ]);
  const cells = (edit: SheetEdit) =>
    edited(book, edit).sheets[0]!.drawings!.map(({ anchor: a }) => ('to' in a ? `${a.from.cell}:${a.to.cell}` : ''));
  expect(cells({ insert: 'rows', at: 0, count: MAX_ROWS - 4 })).toEqual([
    `B${MAX_ROWS - 2}:D${MAX_ROWS}`,
    `B${MAX_ROWS - 2}:D${MAX_ROWS}`,
    'B2:D6',
  ]);
  expect(cells({ insert: 'rows', at: 3, count: 2 })).toEqual(['B2:D8', 'B2:D6', 'B2:D6']);
  expect(cells({ insert: 'rows', at: 0, count: 2 })).toEqual(['B4:D8', 'B4:D8', 'B2:D6']);
  expect(cells({ delete: 'rows', at: 0, count: 9 })).toEqual(['B1:D5', 'B2:D6']);
});

test('chart series follow their cells', () => {
  const chart = { plots: [], axes: [], series: [{ values: { formula: 'S!$B$2:$B$9', values: [1] } }] };
  const book = workbook([
    sheet(
      'Other',
      {},
      { drawings: [{ anchor: { x: 0, y: 0, width: 1, height: 1 }, drawing: { type: 'chart', id: '1', chart } as never }] },
    ),
    sheet('S'),
  ]);
  const ops = shiftReferences(book, 'S', { insert: 'rows', at: 4, count: 1 });
  expect(ops).toMatchObject([
    { path: ['sheets', 0, 'drawings', 0, 'drawing', 'chart', 'series', 0, 'values', 'formula'], set: 'S!$B$2:$B$10' },
    { path: ['sheets', 1, 'grid'], edit: { cells: [], follows: true } },
  ]);
});

test('a shape goes on showing the text of its cell, inside a group too', () => {
  const shape = { type: 'shape', id: '2', formula: 'S!$B$2' };
  const group = { type: 'group', id: '1', inner: { x: 0, y: 0, width: 1, height: 1 }, children: [shape] };
  const book = workbook([
    sheet('S', {}, { drawings: [{ anchor: { x: 0, y: 0, width: 1, height: 1 }, drawing: group as never }] }),
  ]);
  expect(shiftReferences(book, 'S', { insert: 'rows', at: 0, count: 1 })).toMatchObject([
    { path: ['sheets', 0, 'drawings', 0, 'drawing', 'children', 0, 'formula'], set: 'S!$B$3' },
    { path: ['sheets', 0, 'grid'], edit: { cells: [], follows: true } },
  ]);
});

test('array formulas and sparklines', () => {
  const array: Cell = { formula: 'B1:B3*2', array: 'A1:A3' };
  const book = workbook([
    {
      ...sheet('S'),
      grid: gridOf({ cells: [[0, 0, array]] }),
      sparklines: [
        {
          type: 'line',
          lines: [
            { source: 'S!A1:A3', cell: 'D1' },
            { source: 'S!A1', cell: 'D2' },
          ],
        },
      ],
    },
  ]);
  const after = edited(book, { insert: 'rows', at: 0, count: 1 }).sheets[0]!;
  expect(after.grid.cell(1, 0)).toEqual({ formula: 'B2:B4*2', array: 'A2:A4' });
  expect(after.sparklines![0]!.lines).toEqual([{ source: 'S!A2:A4', cell: 'D2' }, { source: 'S!A2', cell: 'D3' }]);
});

test('what spills is as large wherever its first cell goes', () => {
  const cell: Cell = { formula: 'C1:C3', array: 'A5:A7', dynamic: true };
  const book = workbook([{ ...sheet('S'), grid: gridOf({ cells: [[4, 0, cell]] }) }]);
  const ops = shiftReferences(book, 'S', { move: parseRange('A5:B5')!, to: { row: 0, column: 1 } });
  expect(ops).toEqual([{ path: ['sheets', 0, 'grid'], edit: { cells: [[0, 1, { ...cell, array: 'B1:B3' }]] } }]);
  expect(shiftReferences(book, 'S', { move: parseRange('A6:B7')!, to: { row: 0, column: 1 } })).toEqual([]);
});

test('several pieces deleted at once are the same as one after the other, from the last', () => {
  const pieces = [[1, 2], [4, 4], [8, 9], [11, 11]] as const, names = 'ABCDEFGHIJKLM';
  const places = Array.from({ length: 13 }, (_, i) => i);
  const formulas = places.flatMap((a) =>
    places.filter((b) => b >= a).map((b) => [`SUM(A${a + 1}:B${b + 1})`, `${names[a]}$1:${names[b]}2`]),
  );
  const book = workbook(
    [
      sheet(
        'S',
        {
          ...Object.fromEntries(formulas.map(([down], i) => [`P${i + 1}`, down!])),
          ...Object.fromEntries(formulas.map(([, along], i) => [`Q${i + 1}`, along!])),
        },
        {
          conditions: places.map((i) => ({
            ranges: `A${i + 1}:B12 D${i + 1}`,
            priority: 1,
            rule: { type: 'formula' as const, formulas: [`A${i + 1}>$C$${i + 1}`, `B$5`] },
          })),
          tables: [
            {
              id: '1', name: 'T', range: 'B2:D12',
              columns: [{ name: 'b' }, { name: 'c' }, { name: 'd' }],
              filter: { range: 'B2:D12', columns: { 1: { type: 'none' as const } } },
            },
          ],
          comments: places.map((i) => ({ id: String(i), cell: `A${i + 1}`, text: { blocks: [] } })),
          merges: ['A2:A5', 'C1:E9'],
          drawings: places.map((i) => ({
            anchor: { from: { cell: `${names[i]}${i + 1}`, dx: 5, dy: 6 }, to: { cell: `${names[i]}14`, dx: 7, dy: 8 } },
            drawing: { type: 'shape' as const, id: `s${i}`, frame: { x: 0, y: 0, width: 1, height: 1 } },
          })),
          page: { rowBreaks: places, columnBreaks: places },
          view: { frozenRows: 9, frozenColumns: 5, paneTopLeft: 'F10' },
        },
      ),
    ],
    { names: [{ name: 'N', formula: 'S!$A$2:$A$12+S!$B$5' }] },
  );
  for (const what of ['rows', 'columns'] as const) for (const isInsert of [false, true]) {
    const done = isInsert ? { insert: what } : { delete: what };
    const grids: Op[] = pieces
      .toReversed()
      .map(([at, last]) => ({ path: ['sheets', 0, 'grid'], edit: { ...done, at, count: last - at + 1 } }));
    const atOnce = applyAll(book, [...grids, ...shiftReferences(book, 'S', { ...done, lines: pieces })]);
    const byPiece = pieces
      .toReversed()
      .reduce((now, [at, last]) => edited(now, { ...done, at, count: last - at + 1 }), book);
    expect(JSON.parse(JSON.stringify(atOnce))).toEqual(JSON.parse(JSON.stringify(byPiece)));
  }
});

test('an edit that nothing refers to asks for no operations', () => {
  const book = workbook(
    [sheet('S', { A1: 'B1' }, { page: { rowBreaks: [3] }, view: { frozenRows: 1 }, filter: { range: 'A1:B2' } })],
    { names: [{ name: 'n', formula: 'S!$A$1' }] },
  );
  // But for the formulas of the sheet, which are only looked through when somebody asks for them.
  expect(shiftReferences(book, 'S', { insert: 'rows', at: 99, count: 1 })).toMatchObject([{ path: ['sheets', 0, 'grid'], edit: { cells: [], follows: true } }]);
  const alone = workbook([sheet('S'), sheet('T', { A1: 'B1' })]);
  expect(shiftReferences(alone, 'S', { insert: 'rows', at: 0, count: 1 })).toMatchObject([{ path: ['sheets', 0, 'grid'], edit: { cells: [], follows: true } }]);
});

test('tables and names by a new name', () => {
  expect(renameInFormula('SUM(Old[a])+old+S!Old+Older+"Old"', 'Old', 'New')).toBe('SUM(New[a])+New+S!New+Older+"Old"');
});
