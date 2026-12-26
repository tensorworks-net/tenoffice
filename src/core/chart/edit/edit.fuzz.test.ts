// Random commands on charts of all kinds: never an error, always a chart that holds together, can be drawn, and is the same
// after it was written and read; and what two people do at once comes to the same chart for both.
import { expect, test } from 'vitest';
import { dice } from '../../../../test/dice.ts';
import { Draft } from '../../drawing/edit/draft.ts';
import { Editor } from '../../edit/index.ts';
import { equal } from '../../equal.ts';
import type { Chart, DataValue } from '../model.ts';
import { simpleText } from '../paint/number.ts';
import { type ChartColumn, sourceOf, tableOf } from '../table.ts';
import { painted, written } from '../testing.ts';
import { faultsOfChart, repairChart } from './check.ts';
import { pathOf } from './elements.ts';
import { documentOf, randomChart, randomChartEdit, type ChartDocument } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 10), FIRST = Number(process.env['SEED'] ?? 1);
const of = (document: ChartDocument): Chart => document.shapes[0]!.chart;
const PATH = ['shapes', 0];

// Rows at the end with nothing in them are not kept in a file, nor that a cell is empty text. A word among numbers, also
// an empty one, is a 0 there. The kinds since 2016 have no errors among them, and dates among names are texts (chartml).
function kept(cell: DataValue, { role, format }: ChartColumn): DataValue {
  if (role === 'categories') return typeof cell === 'number' && format ? simpleText(cell, format) : cell === '' ? null : cell;
  return typeof cell !== 'string' ? cell : cell.startsWith('#') ? null : 0;
}
const cells = (chart: Chart): unknown => tableOf(chart).columns.map((column) =>
  [column.role, column.name === '' || column.name === null ? null : String(column.name), column.cells.map((cell) => kept(cell, column)).join().replace(/,+$/, '')]);

test(`${RUNS} random sessions leave whole charts, and undo takes all of it back`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), start = documentOf(randomChart(roll)), editor = new Editor<ChartDocument>(start, { client: 1 }), done: string[] = [];
    for (let step = 0; step < 15; step++) {
      const label = (): string => `seed ${seed}, step ${step}: ${done.join(' ')}`;
      let made: ReturnType<typeof randomChartEdit>;
      try { made = randomChartEdit(editor.document, PATH, roll); } catch (error) { throw new Error(label(), { cause: error }); }
      done.push(made!.name);
      editor.apply(made!.edit.ops);
      expect([...faultsOfChart(of(editor.document))], label()).toEqual([]);
      const { element } = made!.edit.selection;
      if (element && made!.wasThere) expect(pathOf(of(editor.document), element), `${label()} ${JSON.stringify(element)}`).toBeDefined();
    }
    const chart = of(editor.document), label = `seed ${seed}: ${done.join(' ')}`;
    let again: Chart;
    try { painted(chart); again = written({ chart, media: {} }).chart; } catch (error) { throw new Error(label, { cause: error }); }
    expect(cells(again), label).toEqual(cells(chart));
    expect([...faultsOfChart(again)], label).toEqual([]);
    expect(sourceOf(again).series.length, label).toBe(sourceOf(chart).series.length);
    while (editor.canUndo) editor.undo();
    if (!equal(editor.document, start)) expect(editor.document, `${label}, all undone`).toEqual(start);
  }
}, 600_000);

test(`${RUNS} sessions of two people come to the same whole chart`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed + 1e6), start = documentOf(randomChart(roll)), people = [1, 2].map((client) => new Editor<ChartDocument>(start, { client })), done: string[] = [];
    for (let round = 0; round < 4; round++) {
      for (const [who, editor] of people.entries()) for (let i = roll(3); i >= 0; i--) {
        if (roll(8) === 0) { editor.undo(); done.push(`${who}:undo`); continue; }
        let made: ReturnType<typeof randomChartEdit>;
        try { made = randomChartEdit(editor.document, PATH, roll); } catch (error) { throw new Error(`seed ${seed}, round ${round}: ${done.join(' ')}`, { cause: error }); }
        done.push(`${who}:${made!.name}`);
        editor.apply(made!.edit.ops);
      }
      const [a, b] = people as [Editor<ChartDocument>, Editor<ChartDocument>], label = `seed ${seed}, round ${round}: ${done.join(' ')}`;
      a.merge(b.changes(a.version));
      b.merge(a.changes(b.version));
      if (!equal(a.document, b.document)) expect(a.document, label).toEqual(b.document);
      const draft = new Draft<unknown>(a.document);
      try { repairChart(draft, [...PATH, 'chart']); } catch (error) { throw new Error(label, { cause: error }); }
      const mended = of(draft.document as ChartDocument);
      expect([...faultsOfChart(mended)], label).toEqual([]);
      try { painted(mended); } catch (error) { throw new Error(label, { cause: error }); }
      a.apply(draft.ops);
      b.merge(a.changes(b.version));
    }
  }
}, 600_000);
