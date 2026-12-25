// Edits the charts in the corpus at random: `./dev node test/charts-editing.corpus.ts [part of a path] [--every 10] [--steps 12]
// [--seed 1] [--data]`. Every chart, of files of all applications, gets commands of src/core/chart/edit; it has to hold together after
// each and be the same as before when all is undone. Then it is written and read, and what the cells of its workbook hold,
// as the sheets of this library read them, has to be what the chart says it shows. With --data only its data are edited.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { writeChart, readChart } from '../src/core/chart/chartml/part.ts';
import { faultsOfChart, isFromCells, repairChart, tableOf } from '../src/core/chart/edit/index.ts';
import { documentOf, randomChartEdit, type ChartDocument } from '../src/core/chart/edit/testing.ts';
import type { Chart, ChartData, DataValue } from '../src/core/chart/model.ts';
import { paintChart } from '../src/core/chart/paint/paint.ts';
import { Draft } from '../src/core/drawing/edit/draft.ts';
import { MediaReader, MediaWriter } from '../src/core/drawing/ooxml/context.ts';
import { Editor } from '../src/core/edit/index.ts';
import { equal } from '../src/core/equal.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { Package } from '../src/core/package/opc.ts';
import { withCells } from '../src/sheets/layout/chart-data.ts';
import { cellsOf } from '../src/sheets/layout/environment.ts';
import * as sheets from '../src/sheets/xlsx/index.ts';
import { chartsIn, type FoundChart } from '../tools/charts/find.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import { dice } from './dice.ts';

const { values, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true, options: { every: { type: 'string', default: '1' }, steps: { type: 'string', default: '12' }, seed: { type: 'string', default: '1' }, data: { type: 'boolean', default: false } },
});
const documents = (await corpus()).filter(({ format, path }) => /^(docx|dotx|docm|xlsx|xltx|xlsm|pptx|potx|pptm|ppsx)$/.test(format) && path.includes(wanted)).filter((_, i) => i % Number(values.every) === 0);
const DATA = /setCells|Categories|switchRows|Series$|setSeriesData|setSource/;

const counts = { files: 0, charts: 0, faulty: 0, commands: 0, crashes: 0, invalid: 0, notUndone: 0, workbooks: 0, newWorkbooks: 0, outOfStep: 0, otherData: 0 };
const problems = new Map<string, { count: number; example: string }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};
const general = (message: string): string => message.replace(/\{[^}]*\}|\d+(?:\.\d+)?/g, '#').slice(0, 200);
const chartOf = (document: ChartDocument): Chart => document.shapes[0]!.chart;

// Texts, as a file has names; and an empty text is an empty cell.
const said = (value: DataValue | undefined): string => (value === null || value === undefined ? '' : typeof value === 'number' ? String(Number(value.toPrecision(12))) : value);
const row = (all: readonly DataValue[] | undefined): string => (all ?? []).map(said).join('|').replace(/\|+$/, '');
// Of what is filtered out a file has the values only in the workbook, if it has one.
const cells = (chart: Chart, hidden: readonly number[] = []): string => tableOf(chart).columns.map(({ role, name, cells }) => `${role} ${said(name)}: ${row(cells.filter((_, i) => !hidden.includes(i)))}`).join('\n');

let stopped = false;
process.on('SIGTERM', () => { stopped = true; });
const seen = new Set<string>();
for (const { path, sha256 } of documents) {
  await new Promise(setImmediate);
  if (stopped) break;
  let found: readonly FoundChart[];
  try { found = chartsIn(join(LAB, 'corpus', path)); } catch { continue; }
  if (found.length) counts.files++;
  for (const { part, chart: read, media, source } of found.slice(0, 5)) {
    const key = Buffer.from(source.data(part)!).toString('latin1');
    if (seen.has(key)) continue;
    seen.add(key);
    counts.charts++;
    const where = `${path} ${part}`, done: string[] = [], faults = [...faultsOfChart(read)], roll = dice(Number(values.seed) * 1e6 + Number.parseInt(sha256.slice(0, 6), 16) + counts.charts);
    if (faults.length) counts.faulty++;
    for (const fault of new Set(faults.map(general))) note(`as read: ${fault}`, where);
    try {
      const draft = new Draft<unknown>(documentOf(read));
      repairChart(draft, ['shapes', 0, 'chart']);
      const start = draft.document as ChartDocument, editor = new Editor<ChartDocument>(start, { client: 1 });
      for (let step = 0; step < Number(values.steps); step++) {
        const made = randomChartEdit(editor.document, ['shapes', 0], roll);
        if (!made || (values.data && !DATA.test(made.name))) continue;
        counts.commands++;
        done.push(made.name);
        editor.apply(made.edit.ops);
        const [wrong] = faultsOfChart(chartOf(editor.document));
        if (wrong) { counts.invalid++; note(`after ${made.name}: ${general(wrong)}`, `${where}: ${done.join(' ')} | ${wrong}`); break; }
      }
      const chart = chartOf(editor.document), target = new Package();
      paintChart(chart, 300, 200, { fonts: fixedFonts(), transparentCharts: false });
      writeChart(chart, '/charts', { package: target, source: '/main.xml', media: new MediaWriter(target, media, '') });
      const pack = Package.read(target.write()), again = readChart(pack.names.find((name) => /^\/charts\/chart(Ex)?1\.xml$/.test(name))!, { package: pack, source: '/', media: new MediaReader(pack) })!;
      const isWhole = chart.workbook && !isFromCells(chart);
      if (cells(again, isWhole ? [] : again.hiddenCategories) !== cells(chart, isWhole ? [] : chart.hiddenCategories)) { counts.otherData++; note('other data after writing', `${where}: ${done.join(' ')}\n${cells(chart).slice(0, 700)}\nhidden ${chart.hiddenCategories}\n---\n${cells(again).slice(0, 700)}\nhidden ${again.hiddenCategories}`); }
      const embedded = pack.names.find((name) => /embeddings\/.*\.xls[xm]$/i.test(name)) ?? '';
      if (chart.workbook?.edited && !isFromCells(chart)) await inStep(again, pack.data(embedded), `${where}: ${done.join(' ')}`);
      if (chart.workbook?.edited && !read.workbook?.media) counts.newWorkbooks++;
      while (editor.canUndo) editor.undo();
      if (!equal(editor.document, start)) { counts.notUndone++; note('not undone', `${where}: ${done.join(' ')}`); }
    } catch (error) {
      counts.crashes++;
      note(String((error as Error).stack?.split('\n').slice(0, 5).join(' ')), `${where}: ${done.join(' ')}`);
    }
  }
}

async function inStep(chart: Chart, data: Uint8Array | undefined, where: string): Promise<void> {
  counts.workbooks++;
  if (!data) { counts.outOfStep++; note('no workbook', where); return; }
  const workbook = await sheets.xlsx.read!(data), now = withCells({ ...chart, visibleOnly: false }, { workbook, sheet: 0, cells: cellsOf(workbook, {}) });
  const check = (what: string, a: ChartData | undefined, b: ChartData | undefined): boolean => {
    if (!a) return true;
    if (a.formula === undefined && a.values.some((value) => value !== null && value !== '')) { note(`${what} without cells`, where); return false; }
    if (row(a.values) === row(b?.values) || (what === 'names' && !row(a.values) && /^Column\d+$/.test(row(b?.values)))) return true; // a list has no columns without names
    note(`${what} are others in the cells`, `${where}\n${a.formula} ${row(a.values).slice(0, 300)}\n${row(b?.values).slice(0, 300)}`);
    return false;
  };
  const right = chart.series.map((one, i) => { const other = now.series[i]; return check('names', one.name, other?.name) && check('categories', one.categories, other?.categories) && check('values', one.values, other?.values) && check('sizes', one.sizes, other?.sizes); });
  if (!right.every(Boolean)) counts.outOfStep++;
}

console.log(counts);
for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 40)) console.log(`${count} × ${problem}\n    ${example}`);
