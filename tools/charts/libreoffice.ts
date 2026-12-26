// Our charts of OpenDocument against LibreOffice's drawing of them, by where every text begins and by the plot area:
//
//   ./dev small node tools/charts/libreoffice.ts [part of a name]… [--corpus <n>] [--most <n>] [--each]
//
// prints how many are right for each kind of thing, and the charts that are farthest off; with --each every text of the charts
// that are named: where it is in theirs, and how far off ours is. With --corpus the charts are not those of suite.ts but of the first documents that have some. What
// LibreOffice drew is kept, for it takes long and does not change.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { layoutChart } from '../../src/core/chart/paint/paint.ts';
import { LAB } from '../corpus/source.ts';
import { corpus } from '../documents.ts';
import { varied } from '../compare/sample.ts';
import { odfChartsIn, odfDeck, type OdfChart } from './decks.ts';
import { chartsOfDeck } from './pairs.ts';
import { drawnPages, probeChart, type DrawnText } from './probes.ts';
import { chartEnvironment } from './show.ts';
import { SUITE } from './suite.ts';
import { textsIn } from './texts.ts';

const { values: { corpus: files, most, each }, positionals } = parseArgs({ allowPositionals: true, options: { corpus: { type: 'string' }, most: { type: 'string', default: '40' }, each: { type: 'boolean', default: false } } });
const KEPT = join(LAB, 'tmp/charts/libreoffice'), AT_ONCE = 100, RIGHT = 1; // points

mkdirSync(KEPT, { recursive: true });
const all = files ? await ofCorpus(Number(files)) : SUITE.map(([name, probe]) => ({ name, chart: probeChart(probe) }));
const shown = all.filter(({ name }) => !positionals.length || positionals.some((part) => name.includes(part)));

async function ofCorpus(count: number): Promise<{ readonly name: string; readonly chart: OdfChart }[]> {
  const found: { name: string; chart: OdfChart }[] = [];
  for (const { path, format, flags } of varied(await corpus())) {
    if (found.length >= count) break;
    if (flags.length || !/^o[dt][tsp]$/.test(format)) continue;
    try {
      found.push(...odfChartsIn(join(LAB, 'corpus', path)).slice(0, 2).map((chart) => ({ name: `${path}#${chart.part}`, chart })));
    } catch { /* not every one can be opened */ }
  }
  return found;
}

const keptAt = ({ files, width, height }: OdfChart): string => {
  const hash = createHash('sha1').update(`${width}x${height}`);
  for (const { name, data } of files) hash.update(name).update(data);
  return join(KEPT, `${hash.digest('hex').slice(0, 20)}.json`);
};
const missing = shown.filter(({ chart }) => !existsSync(keptAt(chart)));
for (let i = 0; i < missing.length; i += AT_ONCE) {
  const some = missing.slice(i, i + AT_ONCE);
  for (const [at, { texts }] of drawnPages(some.map(({ chart }) => chart)).entries()) writeFileSync(keptAt(some[at]!.chart), JSON.stringify(texts));
}

interface Off { readonly text: string; readonly part: string; readonly at: readonly [number, number]; readonly x: number; readonly y: number } // `at` is theirs
const results: { readonly name: string; readonly off: readonly Off[]; readonly lost: readonly string[]; readonly extra: readonly string[] }[] = [];
for (let i = 0; i < shown.length; i += AT_ONCE) {
  const some = shown.slice(i, i + AT_ONCE), read = await chartsOfDeck(odfDeck(some.map(({ chart }) => chart)));
  for (const [at, { name, chart }] of some.entries()) {
    const drawn = JSON.parse(readFileSync(keptAt(chart), 'utf8')) as readonly DrawnText[], own = read[at] && [...textsIn(layoutChart(read[at].chart, chart.width, chart.height, await chartEnvironment(read[at])).scene)];
    const left = new Set(own), off: Off[] = [], lost: string[] = [];
    for (const { text, x, y } of drawn.filter(({ text, x, y }) => text.trim() && Number.isFinite(x) && Number.isFinite(y))) {
      const [nearest] = [...left].filter((one) => one.text === text.trim()).toSorted((one, other) => Math.hypot(one.x - x, one.y - y) - Math.hypot(other.x - x, other.y - y));
      if (!nearest) { lost.push(`${text} (${x.toFixed(1)} ${y.toFixed(1)})`); continue; }
      left.delete(nearest);
      off.push({ text, part: nearest.part, at: [x, y], x: nearest.x - x, y: nearest.y - y });
    }
    results.push({ name, off, lost, extra: [...left].filter(({ text }) => text).map(({ text }) => text) });
  }
}

const isRight = ({ x, y }: Off): boolean => Math.abs(x) <= RIGHT && Math.abs(y) <= RIGHT, farthest = ({ off }: (typeof results)[number]): number => Math.max(0, ...off.map(({ x, y }) => Math.hypot(x, y)));
const badness = (one: (typeof results)[number]): number => farthest(one) + 40 * (one.lost.length + one.extra.length) / Math.max(one.off.length, 1), percent = (some: number, of: number): string => `${Math.round((some / Math.max(of, 1)) * 100)} %`;
if (each) for (const { name, off, lost, extra } of results) {
  console.log(`\n${name}${lost.length ? `\n  not here: ${lost.join(' | ')}` : ''}${extra.length ? `\n  not there: ${extra.join(' | ')}` : ''}`);
  for (const { text, part, at, x, y } of off) console.log(`  ${part.padEnd(18)} ${at.map((one) => one.toFixed(1).padStart(7)).join('')} ${x.toFixed(1).padStart(7)} ${y.toFixed(1).padStart(7)}  ${text}`);
}
else for (const one of results.toSorted((a, b) => badness(b) - badness(a)).slice(0, Number(most))) {
  const worst = one.off.toSorted((a, b) => Math.hypot(b.x, b.y) - Math.hypot(a.x, a.y))[0];
  console.log(`${one.name.padEnd(44)} ${worst ? `${worst.part} "${worst.text}" ${worst.x.toFixed(1)} ${worst.y.toFixed(1)}` : 'nothing the same'}${one.lost.length ? `  not here: ${one.lost.slice(0, 5).join(' | ')}` : ''}${one.extra.length ? `  not there: ${one.extra.slice(0, 5).join(' | ')}` : ''}`);
}

const every = results.flatMap(({ off }) => off), parts = Map.groupBy(every, ({ part }) => part);
console.log(`\n${results.length} charts: all is right in ${percent(results.filter((one) => !one.lost.length && !one.extra.length && one.off.every(isRight)).length, results.length)}, the same words in ${percent(results.filter(({ lost, extra }) => !lost.length && !extra.length).length, results.length)}`);
console.log(`texts of theirs that are not here ${results.reduce((sum, { lost }) => sum + lost.length, 0)}, of ours that are not there ${results.reduce((sum, { extra }) => sum + extra.length, 0)}; within ${RIGHT} point:`);
for (const [part, off] of [...parts].toSorted(([, a], [, b]) => b.length - a.length)) console.log(`  ${part.padEnd(22)} ${String(off.length).padStart(6)}  ${percent(off.filter(isRight).length, off.length)}`);
if (!files) for (const [kind, some] of Map.groupBy(results, ({ name }) => name.split(' ').slice(0, 2).join(' ').replace(/ \d+x\d+$/, ''))) {
  const own = some.flatMap(({ off }) => off), missed = some.reduce((sum, { lost, extra }) => sum + lost.length + extra.length, 0);
  console.log(`  ${kind.padEnd(28)} ${percent(own.filter(isRight).length, own.length + missed).padStart(6)}  farthest ${Math.max(0, ...some.map(farthest)).toFixed(1)}`);
}
