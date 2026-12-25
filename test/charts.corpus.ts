// Reads every chart in the corpus, writes it and reads it again: `./dev node test/charts.corpus.ts [part of a file's name]`.
// Says how many came back the same, and shows the first difference of those that did not.
import { readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { readChart, writeChart } from '../src/core/chart/chartml/part.ts';
import type { Chart } from '../src/core/chart/model.ts';
import { MediaReader, MediaWriter } from '../src/core/drawing/ooxml/context.ts';
import { equal } from '../src/core/equal.ts';
import { Package } from '../src/core/package/opc.ts';

const root = join(homedir(), 'tenoffice/corpus');
const wanted = process.argv[2] ?? '';
const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((name) => /\.(docx|dotx|docm|dotm|xlsx|xltx|xlsm|xltm|xlsb|pptx|potx|pptm|ppsx|potm|ppsm)$/i.test(name) && name.includes(wanted)).sort();

const counts = { charts: 0, same: 0, different: 0, failed: 0, slow: 0 };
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
      if (performance.now() - start > 500) { counts.slow++; note('slow', where); }
      if (back && equal(withoutIds(chart), withoutIds(back))) counts.same++;
      else { counts.different++; note(`differs at ${difference(withoutIds(chart), back && withoutIds(back))}`, where); }
    } catch (error) {
      counts.failed++;
      note(String((error as Error).stack?.split('\n').slice(0, 3).join(' ')), where);
    }
  }
}

console.log(counts);
for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 40)) console.log(`${count} × ${problem}\n    ${example}`);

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
