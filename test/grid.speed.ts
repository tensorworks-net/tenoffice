// How the grid does with a million cells: ./dev node --expose-gc test/grid.speed.ts
import { GridBuilder, type Grid } from '../src/sheets/grid.ts';

const memory = () => { globalThis.gc?.(); return process.memoryUsage().heapUsed / 1e6; };
const timed = <T>(name: string, run: () => T): T => {
  const start = performance.now(), result = run();
  console.log(name.padEnd(34), (performance.now() - start).toFixed(2).padStart(9), 'ms');
  return result;
};
const before = memory();
const grid = timed('build 100,000 × 10', (): Grid => {
  const builder = new GridBuilder();
  for (let row = 0; row < 100_000; row++) for (let column = 0; column < 10; column++) builder.cell(row, column, { value: row * 1.5 + column });
  return builder.build();
});
console.log('memory'.padEnd(34), (memory() - before).toFixed(0).padStart(9), 'MB');
timed('edit one cell', () => grid.edited({ cells: [[50_000, 5, { value: 1 }]] }));
timed('1000 edits after each other', () => { let g = grid; for (let i = 0; i < 1000; i++) g = g.edited({ cells: [[i * 97, 5, { value: i }]] }); return g; });
timed('insert a row', () => grid.edited({ insert: 'rows', at: 500, count: 1 }));
timed('insert a column', () => grid.edited({ insert: 'columns', at: 5, count: 1 }));
timed('delete a column', () => grid.edited({ delete: 'columns', at: 5, count: 1 }));
timed('walk all cells', () => { let n = 0; for (const [, , { value }] of grid.cells()) n += value as number; return n; });
timed('used', () => grid.used);
