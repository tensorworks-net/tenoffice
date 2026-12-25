// Makes PDFs of documents of the corpus and has others look at them: see tools/compare/pdf.ts.
//
//   ./dev node test/pdf.corpus.ts [word|sheets|slides…] [--sample 100] [--only <name>] [--worst 10]
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { PdfResult } from '../tools/compare/pdf.ts';
import { runTasks, type Task } from '../tools/compare/pool.ts';
import { sample } from '../tools/compare/sample.ts';
import { quantile } from '../tools/compare/words.ts';
import { LAB } from '../tools/corpus/source.ts';
import { type App, APPS, findDocuments } from '../tools/documents.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { sample: { type: 'string', default: '100' }, only: { type: 'string', multiple: true }, worst: { type: 'string', default: '10' }, jobs: { type: 'string', default: '3' } },
});
const file = (path: string, sha256?: string, password?: string): Task => ({
  type: 'pdf', path: path.replace(`${join(LAB, 'corpus')}/`, ''), file: { path, sha256, password }, output: join(LAB, 'tmp/paint/pdf', `${sha256 ?? 'document'}.pdf`),
});
const tasks = values.only
  ? (await Promise.all(values.only.map((name) => findDocuments(name)))).flat().map(({ path, sha256, password }) => file(path, sha256, password))
  : (await Promise.all((positionals.length ? positionals as App[] : APPS).map((app) => sample(app, Number(values.sample)))))
    .flat().map(({ path, sha256, password }) => file(join(LAB, 'corpus', path), sha256, password));

const results: PdfResult[] = [];
await runTasks(tasks, { jobs: Number(values.jobs), timeout: 60_000 }, (task, answer) => {
  if (task.type === 'pdf') results.push(typeof answer === 'string' ? { path: task.path, status: 'crashed', error: answer } : answer as PdfResult);
});

const made = results.filter(({ status }) => status === 'ok'), crashed = results.filter(({ status }) => status === 'crashed');
const median = (key: 'missing' | 'off' | 'strange' | 'size' | 'time', part = 0.5) => quantile(made.map((result) => result[key]!), part) ?? NaN;
console.log(`${results.length} documents: ${made.length} made, ${crashed.length} crashed, ${results.length - made.length - crashed.length} without pages or that nothing reads yet
  sound    ${made.filter(({ unsound }) => !unsound).length}
  words    all found in ${made.filter(({ missing }) => !missing).length}; off by ${median('off').toFixed(2)} pt, 95% within ${median('off', 0.95).toFixed(2)} pt
  strange  ${(median('strange') * 100).toFixed(1)}% of what a page shows, 95% below ${(median('strange', 0.95) * 100).toFixed(1)}%
  a page   ${(median('size') / 1000).toFixed(0)} kB, ${median('time')} ms; 95% within ${(median('size', 0.95) / 1000).toFixed(0)} kB, ${median('time', 0.95)} ms`);

function worst(title: string, chosen: readonly PdfResult[], what: (result: PdfResult) => string | undefined): void {
  if (chosen.length) console.log(`\n${title}\n${chosen.slice(0, Number(values.worst)).map((result) => `  ${what(result)}  ${result.path}`).join('\n')}`);
}
worst('Crashed', crashed, ({ error }) => error);
worst('Unsound', made.filter(({ unsound }) => unsound), ({ unsound }) => unsound);
worst('Words not found', made.filter(({ missing }) => missing).sort((a, b) => b.missing! - a.missing!), ({ missing }) => `${(missing! * 100).toFixed(0)}%`);
worst('Words elsewhere', made.filter(({ off }) => off! > 1).sort((a, b) => b.off! - a.off!), ({ off }) => `${off!.toFixed(1)} pt`);
worst('Unlike the canvas', made.filter(({ strange }) => strange! > 0.02).sort((a, b) => b.strange! - a.strange!), ({ strange }) => `${(strange! * 100).toFixed(0)}%`);
worst('Large', made.filter(({ size }) => size! > 500_000).sort((a, b) => b.size! - a.size!), ({ size }) => `${(size! / 1000).toFixed(0)} kB`);
worst('Slow', made.filter(({ time }) => time! > 1000).sort((a, b) => b.time! - a.time!), ({ time }) => `${time} ms`);
process.exitCode = crashed.length || made.some(({ unsound }) => unsound) ? 1 : 0;
