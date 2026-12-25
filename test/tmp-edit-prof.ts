import * as edit from '../src/sheets/edit/index.ts';
import { sheet, workbook, at } from '../src/sheets/edit/testing.ts';
const book = workbook([sheet('S', { A1: 1, B1: 2, C1: '=A1', A2: 3 }), sheet('T', { A1: 'Item', B1: 'Price', A2: 'pen', B2: 2, A3: 'ink', B3: '=T1[@Item]', C3: '=SUM(T1[Price])', A6: '=S!C2', F1: 'hidden' }, {
    tables: [{ id: 't', name: 'T1', range: 'A1:B3', columns: [{ name: 'Item' }, { name: 'Price' }], filter: { range: 'A1:B3' } }],
  })]);
const time = (name: string, run: () => { ops: readonly unknown[] }) => { const start = performance.now(), { ops } = run(); console.log(name, Math.round(performance.now() - start), JSON.stringify(ops).slice(0, 300)); };
time('fill', () => edit.fill(book, at('B:B', 'B1', 1), 'down'));
time('fill', () => edit.fill(book, at('B:B', 'B1', 1), 'up'));
time('fill', () => edit.fill(book, at('B:B', 'B1', 1), 'right'));
time('fill', () => edit.fill(book, at('B:B', 'B1', 1), 'left'));
time('fill', () => edit.fill(book, at('2:2', 'A2', 1), 'right'));
time('fill', () => edit.fill(book, at('2:2', 'A2', 1), 'left'));
time('fill', () => edit.fill(book, at('2:2', 'A2', 1), 'up'));
