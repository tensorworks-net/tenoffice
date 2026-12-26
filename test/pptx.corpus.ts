// Reads the PowerPoint files in the corpus, writes them and reads them again: `./dev node test/pptx.corpus.ts [part of a path]
// [--every 10] [--out <dir>]`. Says how many came back the same and shows the first difference of the others. With --out
// the written files are kept, for LibreOffice and test/pptx.validate.py to look at. Interrupted, it says what it has so far.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { DocumentError } from '../src/core/error.ts';
import { equal } from '../src/core/equal.ts';
import type { Presentation } from '../src/slides/model.ts';
import * as formats from '../src/slides/pptx/index.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

// In milliseconds. Many share the server, and what the clock says there is mostly waiting for them.
const processorTime = (): number => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };

const { values: { out, every }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' }, every: { type: 'string', default: '1' } } });
const documents = (await corpus()).filter(({ format, path, copies = [] }) => format in formats && [path, ...copies].some((name) => name.includes(wanted))).filter((_, i) => i % Number(every) === 0);
if (out) mkdirSync(out, { recursive: true });

const counts = { files: 0, same: 0, different: 0, refused: 0, crashed: 0, slow: 0, warnings: 0 };
const problems = new Map<string, { count: number; example: string }>();
const note = (problem: string, example: string): void => {
  const known = problems.get(problem);
  if (known) known.count++;
  else problems.set(problem, { count: 1, example });
};

// The data of a diagram names the relationship to its drawing, which is another one in the new file.
const comparable = (presentation: Presentation): Presentation => ({
  ...presentation,
  media: Object.fromEntries(Object.entries(presentation.media).map(([id, medium]) => [id, /diagramData/.test(medium.type)
    ? { ...medium, data: new TextEncoder().encode(new TextDecoder().decode(medium.data).replace(/\brelId="[^"]*"/, 'relId=""')) } : medium])),
});

let stopped = false;
process.on('SIGTERM', () => { stopped = true; });
for (const { path, format, sha256 } of documents) {
  await new Promise(setImmediate);
  if (stopped) break;
  counts.files++;
  const file = formats[format as keyof typeof formats];
  const start = processorTime();
  try {
    const first = await file.read!(readFileSync(join(LAB, 'corpus', path)), {
      onWarning: ({ message, where }) => { counts.warnings++; note(`warning: ${message.replace(/\d+/g, '#')}`, `${path} ${where ?? ''}`); },
    });
    const written = await file.write!(first);
    if (out) writeFileSync(join(out, `${sha256.slice(0, 8)}-${basename(path)}`), written);
    const second = await file.read!(written, { onWarning: ({ message, where }) => note(`written: ${message.replace(/\d+/g, '#')}`, `${path} ${where ?? ''}`) });
    const back = Object.keys(first.layouts).length ? second : { ...second, layouts: {}, masters: first.masters, masterOrder: first.masterOrder, themes: first.themes }; // it got some
    if (equal(comparable(first), comparable(back))) counts.same++;
    else {
      counts.different++;
      note(`differs at ${difference(comparable(first), comparable(back))}`, path);
    }
  } catch (error) {
    if (error instanceof DocumentError) {
      counts.refused++;
      note(`refused: ${error.message}`, path);
    } else {
      counts.crashed++;
      note(String((error as Error).stack?.split('\n').slice(0, 4).join(' ')), path);
    }
  }
  const time = processorTime() - start;
  if (time > 2000) { counts.slow++; note('slow', `${path} ${Math.round(time)} ms`); }
}

console.log(counts);
for (const [problem, { count, example }] of [...problems].sort((a, b) => b[1].count - a[1].count).slice(0, 60)) console.log(`${count} × ${problem}\n    ${example}`);

function difference(a: unknown, b: unknown, path = ''): string {
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return `${path.replace(/\/\d+/g, '/*')}: ${JSON.stringify(a)?.slice(0, 160)} → ${JSON.stringify(b)?.slice(0, 160)}`;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const left = (a as Record<string, unknown>)[key], right = (b as Record<string, unknown>)[key];
    if (!equal(left, right)) return difference(left, right, `${path}/${key}`);
  }
  return path;
}
