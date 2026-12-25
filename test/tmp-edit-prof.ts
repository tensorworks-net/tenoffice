import * as edit from '../src/sheets/edit/index.ts';
import { sheet, workbook, at } from '../src/sheets/edit/testing.ts';
const book = workbook([sheet('S', { A1: 1, B1: 2, C1: '=A1', A2: 3, B5: 1, C5: { value: 3, format: { number: '0.00' } } }, { merges: ['G4:H5'], conditions: [{ ranges: 'C2:C5', priority: 1, rule: { type: 'duplicates' } }], validations: [{ ranges: 'B2:B9', type: 'list', formulas: ['"east,west"'] }] })]);
const time = (name: string, run: () => { ops: readonly unknown[] }) => { const start = performance.now(), { ops } = run(); console.log(name, Math.round(performance.now() - start), JSON.stringify(ops).length, JSON.stringify(ops).slice(0, 200)); };
for (const side of ['down', 'up', 'right', 'left'] as const) for (const where of ['5:6', 'B:C', 'B:B', '5:5']) time(`fill ${side} ${where}`, () => edit.fill(book, at(where, where === '5:6' || where === '5:5' ? 'A5' : 'B1'), side));
