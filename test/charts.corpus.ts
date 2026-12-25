// Reads every chart in the corpus, writes it and reads it again: `./dev node test/charts.corpus.ts [part of a file's name]`,
// or `@<file>` with a list of names, since opening the whole corpus takes its time.
// Says how many came back the same, and shows the first difference of those that did not. Each is painted too, large and
// very small, to find what fails, takes long or puts something nowhere. Pictures to look at come from tools/charts/show.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { readChart, writeChart } from '../src/core/chart/chartml/part.ts';
import type { Chart } from '../src/core/chart/model.ts';
import { paintChart } from '../src/core/chart/paint/paint.ts';
import { MediaReader, MediaWriter } from '../src/core/drawing/ooxml/context.ts';
import { equal } from '../src/core/equal.ts';
import { Package } from '../src/core/package/opc.ts';
import { elements, type XmlElement } from '../src/core/package/xml.ts';
import type { Scene } from '../src/core/paint/scene.ts';
import { fonts } from '../tools/environment.ts';

const root = join(homedir(), 'tenoffice/corpus');
const wanted = process.argv[2] ?? '';
const files = wanted.startsWith('@') ? readFileSync(wanted.slice(1), 'utf8').split('\n').filter(Boolean) : readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((name) => /\.(docx|dotx|docm|dotm|xlsx|xltx|xlsm|xltm|xlsb|pptx|potx|pptm|ppsx|potm|ppsm)$/i.test(name) && name.includes(wanted)).sort();

const counts = { charts: 0, same: 0, different: 0, failed: 0, slow: 0, painted: 0, items: 0 };
let painting = 0;
const problems = new Map<string, { count: number; example: string }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};
const seen = new Set<string>();

for (const file of files) {
  let source: Package;
  try {
    source = Package.read(readFileSync(join(root, file)));
  } catch {
    continue; // not a zip: the package's own tests see to those
  }
  for (const part of source.names.filter((name) => /drawingml\.chart\+xml|chartex\+xml/.test(source.type(name)))) {
    const data = source.data(part);
    const key = data && Buffer.from(data).toString('latin1');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    counts.charts++;
    const where = `${relative('.', file)} ${part}`;
    try {
      const start = performance.now();
      const media = new MediaReader(source);
      const chart = readChart(part, { package: source, source: '/', media });
      if (!chart) { note('not a chart', where); counts.failed++; continue; }
      const target = new Package();
      writeChart(chart, '/charts', { package: target, source: '/main.xml', media: new MediaWriter(target, media.media, '') });
      const again = Package.read(target.write());
      const written = again.names.find((name) => /^\/charts\/chart(Ex)?1\.xml$/.test(name))!;
      const back = readChart(written, { package: again, source: '/', media: new MediaReader(again) });
      const had = tally(source.xml(part)), has = tally(again.xml(written));
      for (const [name, count] of had) if ((has.get(name) ?? 0) < count) note(`lost ${name}`, where);
      if (performance.now() - start > 500) { counts.slow++; note('slow', where); }
      if (back && equal(withoutIds(chart), withoutIds(back))) counts.same++;
      else { counts.different++; note(`differs at ${difference(withoutIds(chart), back && withoutIds(back))}`, where); }
      for (const [width, height] of [[480, 288], [60, 30]] as const) {
        const began = performance.now(), scene = paintChart(chart, width, height, { fonts, transparentCharts: false }), took = performance.now() - began;
        painting += took;
        counts.items += countItems(scene, where);
        if (took > 250) note(`painting takes ${took > 1000 ? 'a second' : 'a quarter of a second'}`, `${where} ${Math.round(took)} ms`);
      }
      counts.painted++;
    } catch (error) {
      counts.failed++;
      note(String((error as Error).stack?.split('\n').slice(0, 3).join(' ')), where);
    }
  }
}

console.log(counts, `${Math.round(painting / counts.painted / 2)} ms to paint one`);
for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 150)) console.log(`${count} × ${problem}\n    ${example}`);

function countItems(items: Scene, where: string): number {
  let count = 0;
  for (const item of items) {
    count++;
    const numbers: readonly unknown[] = item.type === 'group' ? item.transform ?? [] : item.type === 'path' ? item.path.flatMap(([, ...places]): readonly unknown[] => places) : item.type === 'text' ? [item.x, item.y] : Object.values(item.bounds);
    if (!numbers.every(Number.isFinite)) note(`not a number in a ${item.type} for ${JSON.stringify(item.source)?.slice(0, 60)}`, where);
    if (item.type === 'group') count += countItems(item.items, where);
  }
  return count;
}

// How often each element occurs in each other, and each attribute.
function tally(element: XmlElement | undefined, result = new Map<string, number>()): Map<string, number> {
  const count = (name: string): unknown => result.set(name, (result.get(name) ?? 0) + 1);
  if (!element) return result;
  for (const name in element.attributes) if (!name.startsWith('xmlns')) count(`${element.name}@${name}`);
  for (const inner of elements(element)) {
    count(`${element.name}>${inner.name}`);
    tally(inner, result);
  }
  return result;
}

// The names of parts may change, the text that refers to them with them.
function withoutIds(chart: Chart): Chart {
  const { parts, workbook, ...rest } = chart;
  return { ...rest, ...(parts && { parts: Object.fromEntries(Object.keys(parts).map((key) => [key, 'x'])) }), ...(workbook && { workbook: { ...workbook, ...(workbook.media && { media: 'x' }) } }) };
}

function difference(a: unknown, b: unknown, path = ''): string {
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return `${path.replace(/\/\d+/g, '/*')}: ${JSON.stringify(a)?.slice(0, 90)} → ${JSON.stringify(b)?.slice(0, 90)}`;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const left = (a as Record<string, unknown>)[key], right = (b as Record<string, unknown>)[key];
    if (!equal(left, right)) return difference(left, right, `${path}/${key}`);
  }
  return path;
}
