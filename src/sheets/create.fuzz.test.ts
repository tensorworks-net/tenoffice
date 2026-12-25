// Any workbook that `createWorkbook` makes comes back from a file as what it was, whatever its texts, formats, tables and
// rules are. FUZZ says how many, SEED from which on.
import { expect, test } from 'vitest';
import { random, type Dice } from '../core/edit/testing.ts';
import type { Color } from '../core/color.ts';
import { richText } from '../core/text/text.ts';
import type { CellContent, NewCell, NewTable, NewTableColumn, RowContent } from './content.ts';
import { createWorkbook, read, sheetName, write, type CellFormat, type NewSheet, type NewWorkbook, type Workbook } from './index.ts';
import type { ConditionalRule, Threshold } from './model.ts';

const RUNS = Number(process.env['FUZZ'] ?? 40), FIRST = Number(process.env['SEED'] ?? 1);

const one = <T>(dice: Dice, list: readonly T[]): T => list[dice(list.length)]!;
const maybe = <T extends object>(dice: Dice, chance: number, value: () => T): T | undefined => (dice(100) < chance ? value() : undefined);
const some = <T>(dice: Dice, most: number, make: (i: number) => T): T[] => Array.from({ length: dice(most + 1) }, (_, i) => make(i));

const TEXTS = [
  'a', 'Tea', ' before', 'behind ', 'two  spaces', 'tab\there', 'two\nlines', '\n', '=1+1', "it's", "'quoted", '<b>&amp;"', 'ä€𝄞', '_x0041_', 'x_x000D_y',
  '\u0001', '007', 'TRUE', '#N/A', '1/2', '{1}', '%', '\u00a0', '\ufffe', 'a,b;c', 'x'.repeat(300), 'שלום', '&L&D', '--', ']]>',
];
const NUMBERS = [0, 1, -1, 0.1 + 0.2, 1 / 3, 1e300, 1e-300, -1.5, 123_456_789_012_345_680, 5e-324, 46_449.75, 2 ** 53, 1e21, Number.NaN];
const CODES = ['0.00', '#,##0;[Red]-#,##0', 'yyyy-mm-dd', '"a;b"0', '@', '0%', '_-* #,##0.00 €_-', '[$-407]d. mmmm', '\\x0'];
const COLORS = [{ rgb: 'FF0000' }, { theme: 'accent1' }, { theme: 'accent2', changes: [['tintShade', -0.25]] }, { indexed: 10 }, { auto: true }] as const satisfies readonly Color[];

function formatOf(dice: Dice): CellFormat {
  const color = () => one(dice, COLORS), line = () => ({ style: one(dice, ['thin', 'double', 'dashDot'] as const), color: color() });
  return {
    ...maybe(dice, 15, () => ({ style: one(dice, ['Title', 'Good', 'Bad']) })), // none that says what cells say too: a file has it once
    ...maybe(dice, 40, () => ({ number: one(dice, CODES) })),
    ...maybe(dice, 40, () => ({
      font: {
        ...maybe(dice, 50, () => ({ bold: true })), ...maybe(dice, 30, () => ({ italic: true })), ...maybe(dice, 30, () => ({ size: 20 + dice(30) / 2 })),
        ...maybe(dice, 40, () => ({ color: color() })), ...maybe(dice, 20, () => ({ font: { latin: one(dice, ['Arial', 'Ünï & Co']) } })),
        ...maybe(dice, 20, () => ({ underline: 'double' as const })), ...maybe(dice, 10, () => ({ script: 'super' as const })),
      },
    })),
    ...maybe(dice, 30, () => ({ fill: { type: 'pattern' as const, pattern: one(dice, ['solid', 'gray125', 'darkGrid']), color: color(), ...maybe(dice, 40, () => ({ background: color() })) } })),
    ...maybe(dice, 20, () => ({ borders: { top: line(), ...maybe(dice, 50, () => ({ left: line(), diagonal: line(), diagonalUp: true })) } })),
    ...maybe(dice, 30, () => ({
      align: {
        horizontal: one(dice, ['left', 'center', 'fill', 'distributed'] as const), ...maybe(dice, 40, () => ({ vertical: one(dice, ['top', 'center'] as const) })),
        ...maybe(dice, 30, () => ({ wrap: true })), ...maybe(dice, 20, () => ({ rotation: one(dice, [45, -90, 90]) })), ...maybe(dice, 20, () => ({ indent: 1 + dice(5) })),
      },
    })),
    ...maybe(dice, 10, () => ({ locked: false })),
  };
}

const valueOf = (dice: Dice): CellContent =>
  one(dice, [
    () => one(dice, TEXTS), () => one(dice, NUMBERS), () => dice(2) === 0, () => null, () => ({ error: '#N/A' as const }),
    () => new Date(2020 + dice(20), dice(12), 1 + dice(28), dice(2) * 13), () => richText(one(dice, TEXTS)),
  ])();

const FORMULAS = ['A1+1', '=SUM(A1:B2)', '"x"&"<y>"', 'IF(A1>=2,"a","b")', 'SEQUENCE(2)', "SUM($A:$A,'It''s'!B2)", 'XLOOKUP(1,A1:A3,B1:B3)', 'LET(x,1,x+1)', '#REF!+1'];
const cellOf = (dice: Dice): NewCell => ({
  ...one(dice, [() => ({ value: valueOf(dice) as string }), () => ({ formula: one(dice, FORMULAS) }), () => ({ date: '2027-02-28T09:30' }), () => ({ time: '18:05' }), () => ({})])(),
  ...maybe(dice, 60, () => ({ format: formatOf(dice) })),
  ...maybe(dice, 10, () => ({ link: one(dice, ['https://example.com/?a=1&b="2"', '#A1', { url: 'mailto:a@example.com', tooltip: 'a & b' }]) })),
  ...maybe(dice, 10, () => ({ note: one(dice, ['short', 'two\nlines', ' <i>&']) })),
  ...maybe(dice, 8, () => ({ span: 1 + dice(3) })),
});
const contentOf = (dice: Dice): CellContent => {
  const content = dice(3) ? valueOf(dice) : cellOf(dice);
  return content !== null && typeof content === 'object' && 'value' in content && content.value === null ? {} : content;
};

const COLUMN_NAMES = ['Item', 'a b', "it's", 'x#1', 'a[b]', 'two\nlines', 'ä€', '1', '@x', ' y', '100%', 'a"b', '<c>&'];
function tableOf(dice: Dice, name: string): NewTable {
  const rest = [...COLUMN_NAMES];
  const columns = Array.from({ length: 1 + dice(4) }, (): string | NewTableColumn => {
    const own = rest.splice(dice(rest.length), 1)[0]!;
    if (dice(2)) return own;
    return {
      name: own,
      ...maybe(dice, 30, () => ({ formula: one(dice, ['ROW()*2', 'A1&"x"']) })),
      ...maybe(dice, 30, () => ({ total: one(dice, ['sum', 'count', 'average', { label: 'In all & more' }, { formula: '=1+2' }] as const) })),
      ...maybe(dice, 40, () => ({ format: formatOf(dice) })),
    };
  });
  return {
    table: name, columns, rows: some(dice, 4, () => some(dice, columns.length, () => contentWithoutSpan(dice))),
    ...maybe(dice, 30, () => ({ style: one(dice, ['TableStyleDark3', '', { name: 'TableStyleLight9', firstColumn: true }]) })), ...maybe(dice, 20, () => ({ filter: false })),
  };
}
const contentWithoutSpan = (dice: Dice): CellContent => {
  const content = contentOf(dice);
  if (content === null || typeof content !== 'object' || !('span' in content)) return content;
  const { span: _, ...cell } = content;
  return cell;
};

const thresholdOf = (dice: Dice): Threshold =>
  one<Threshold>(dice, [{ type: 'min' }, { type: 'max' }, { type: 'number', value: '5' }, { type: 'percent', value: '10' }, { type: 'percentile', value: '50' }, { type: 'formula', value: '$A$1' }]);
const ruleOf = (dice: Dice): ConditionalRule =>
  one<() => ConditionalRule>(dice, [
    () => ({ type: 'cell', operator: one(dice, ['lessThan', 'equal', 'notEqual'] as const), formulas: ['5'] }),
    () => ({ type: 'cell', operator: 'between', formulas: ['1', '"<9>"'] }),
    () => ({ type: 'formula', formulas: ['$A1&"x"="&x"'] }),
    () => ({ type: one(dice, ['duplicates', 'unique'] as const) }),
    () => ({ type: 'top', rank: 1 + dice(20), ...maybe(dice, 50, () => ({ percent: true })), ...maybe(dice, 50, () => ({ bottom: true })) }),
    () => ({ type: 'average', ...maybe(dice, 50, () => ({ below: true })), ...maybe(dice, 30, () => ({ deviations: 2 })) }),
    () => ({ type: 'scale', stops: [{ at: thresholdOf(dice), color: one(dice, COLORS) }, { at: thresholdOf(dice), color: one(dice, COLORS) }] }),
    () => ({ type: 'icons', set: one(dice, ['3Arrows', '3Stars']), thresholds: [{ type: 'percent', value: '0' }, { type: 'number', value: '3' }, { type: 'percent', value: '67', exclusive: true }], ...maybe(dice, 30, () => ({ reverse: true })) }),
    () => ({ type: 'bar', min: { type: 'min' }, max: { type: 'max' }, color: one(dice, COLORS), ...maybe(dice, 30, () => ({ showValue: false })) }),
  ])();

function sheetOf(dice: Dice, name: string, number: number): NewSheet {
  const rows: RowContent[] = some(dice, 6, () => (dice(4) ? some(dice, 5, () => contentOf(dice)) : { cells: some(dice, 4, () => contentOf(dice)), ...maybe(dice, 50, () => ({ height: 10 + dice(50) })), ...maybe(dice, 30, () => ({ hidden: true })), ...maybe(dice, 40, () => ({ format: formatOf(dice) })) }));
  const hasTable = dice(2) === 0, table = tableOf(dice, `Table_${number}`);
  return {
    name, rows: hasTable ? [...rows, [], table] : rows,
    ...maybe(dice, 50, () => ({ columns: some(dice, 4, () => one(dice, [12, null, { width: 5.5, format: formatOf(dice) }, { hidden: true }, { count: 3, width: 20 }])) })),
    ...maybe(dice, 40, () => ({ conditions: some(dice, 3, () => ({ ranges: one(dice, ['A1:C9', 'A1:A3 C1:C3', 'B:B']), rule: ruleOf(dice), format: { font: { bold: true }, fill: { type: 'pattern' as const, pattern: 'solid', color: { rgb: 'FFEB84' } } } })) })),
    ...maybe(dice, 40, () => ({
      validations: some(dice, 2, () => ({
        ranges: one(dice, ['F1:F9', 'G1 G3']),
        ...one(dice, [{ list: ['a', 'b c', '"q"', 'x,y'] }, { list: 'A1:A3' }, { type: 'whole' as const, formulas: ['1', '10'] }, { type: 'custom' as const, formulas: ['LEN(F1)<"5"'] }]),
        ...maybe(dice, 40, () => ({ error: { title: 'No & <no>', message: 'two\nlines', ...maybe(dice, 50, () => ({ style: 'warning' as const })) } })),
      })),
    })),
    ...(hasTable && maybe(dice, 40, () => ({ charts: [{ kind: one(dice, ['column', 'line', 'pie'] as const), data: table.table, at: 'J2:P15', title: one(dice, ['Costs & more', 'two\nlines']) }] }))),
    ...maybe(dice, 40, () => ({ page: { landscape: dice(2) === 0, paper: one(dice, ['A4', 'Letter'] as const), header: one(dice, ['&LOrders&RPage &P', 'a & b']), ...maybe(dice, 30, () => ({ margins: { left: 36 } })), ...maybe(dice, 30, () => ({ rowBreaks: [3, 9] })) } })),
    ...maybe(dice, 20, () => ({ printArea: 'A1:D9' })), ...maybe(dice, 20, () => ({ printTitles: one(dice, ['1:2', 'A:A,1:2']) })),
    ...maybe(dice, 30, () => ({ view: { frozenRows: 1 + dice(3), ...maybe(dice, 50, () => ({ gridLines: false })), ...maybe(dice, 50, () => ({ zoom: 0.75 })) } })),
    ...maybe(dice, 15, () => ({ state: 'hidden' as const })),
    ...maybe(dice, 20, () => ({ tabColor: one(dice, COLORS) })),
  };
}

function workbookOf(dice: Dice): NewWorkbook {
  const names: string[] = [];
  for (let i = 1 + dice(3); i > 0; i--) names.push(sheetName(one(dice, ["It's", 'a b', 'ä', '1', 'R1C1', 'Data', '<x>&', 'A1', "''"]), names));
  const sheets = names.map((name, i) => sheetOf(dice, name, i + 1));
  return {
    sheets: sheets.map((sheet, i) => (i === 0 ? { ...sheet, state: 'visible' } : sheet)),
    ...maybe(dice, 40, () => ({ names: { Rate: 'A1', Tax: '0.2', 'Größe.1': '"a&b"' } })),
    ...maybe(dice, 20, () => ({ properties: { title: 'a & <b>', author: 'Ünï' } })),
    ...maybe(dice, 15, () => ({ calculation: { date1904: true } })),
  };
}

const forCharts = (text: string): string => text.replace(/[\u0001\ufffe]/g, ''); // which charts cannot say, though cells can

// But for what files say in another way: fonts, the ids of notes and those by which series of charts find their plots, the
// order of conditions (those of 2010 are kept apart), formats that say nothing, and the ends of levels without names.
const plain = ({ kept: _, fonts: _fonts, sheets, ...workbook }: Workbook): unknown =>
  JSON.parse(
    JSON.stringify(
      {
        ...workbook,
        sheets: sheets.map(({ comments, conditions, ...sheet }) => ({
          ...sheet,
          comments: comments?.map(({ id: _id, ...comment }) => comment),
          conditions: conditions?.toSorted((a, b) => a.priority - b.priority),
        })),
      },
      (key, value: unknown) => {
        if (key === 'plot' || (key === 'id' && value === 'p0') || value === 'visible') return undefined;
        if (key === 'columns' && Array.isArray(value) && Array.isArray(value[0])) // equal ones side by side are one entry or several
          return (value as [number, number, object][]).flatMap(([at, count, info]) => Array.from({ length: count }, (_, i) => [at + i, info]));
        if (key === 'levels') return (value as (string | null)[][]).map((level) => level.map((name) => forCharts(name ?? '')).join('|').replace(/\|+$/, ''));
        if (typeof value === 'string') return forCharts(value);
        return (key === 'font' || key === 'format') && value && !Object.keys(value).length ? undefined : value;
      },
    ).replaceAll('"plots":[{"id":"1",', '"plots":[{'),
  );

test(`${RUNS} random workbooks come back as they were`, async () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const book = createWorkbook(workbookOf(random(seed))), again = await read(await write(book), { name: 'a.xlsx' });
    expect(plain(again), `seed ${seed}`).toEqual(plain(book));
  }
}, 10_000 + 1_000 * RUNS);
