// Lays documents out without pages, as on a phone, and looks for what must not be: text wider than the room, something else that
// leads out of the window, a stretch that does not end, an edit that is not followed, a step that takes long.
//
//   ./dev node test/word-pageless.corpus.ts [part of a path] [--sample 500] [--width 360] [--worst 20] [--jobs 3]
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { layoutDocument, loadPainters, paintPage, type WordLayout } from '../src/word/layout/index.ts';
import type { BlockFragment } from '../src/word/layout/types.ts';
import type { WordDocument } from '../src/word/model.ts';
import { answer, ask, followsEdits } from './word-layout.common.ts';

const MARGIN = 12, MOST = 5000; // stretches

interface Task {
  readonly path: string;
  readonly password?: string;
  readonly width: number;
}
interface Result {
  readonly stretches: number;
  readonly time: number;                   // milliseconds of the processor, for all
  readonly longest: number;                // and for the longest step
  readonly wide: readonly string[];        // what is wider than the room, with how much
  readonly update?: string;
}

const clock = (): number => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };

async function check({ path, password, width }: Task): Promise<Result> {
  const { readDocument } = await import('../tools/documents.ts'), { fonts } = await import('../tools/environment.ts');
  const { document } = await readDocument({ path, ...(password !== undefined && { password }) }) as unknown as { document: WordDocument };
  const options = { fonts, ...await loadPainters(document), pageless: { width, margin: MARGIN } };
  const layout = layoutDocument(document, options);
  let longest = 0, time = 0;
  for (let more = true; more;) {
    const start = clock();
    more = layout.advance(0);
    const step = clock() - start;
    longest = Math.max(longest, step);
    time += step;
    if (layout.pages.length > MOST) throw new Error('no end');
  }
  for (const page of layout.pages.slice(0, 100)) paintPage(layout.context, page);
  const update = layout.pages.length <= 40 ? followsEdits(layout, options) : undefined;
  return { stretches: layout.pages.length, time, longest, wide: [...tooWide(layout, width - 2 * MARGIN)], ...(update && { update }) };
}

function* tooWide({ pages }: WordLayout, room: number): Generator<string> {
  for (const { bands, index } of pages) {
    for (const { blocks, floats } of bands.flatMap(({ columns }) => columns)) {
      for (const block of blocks) {
        const [from, to] = extentOf(block);
        if (from < -1 || to > room + 1) yield `${block.type} from ${from.toFixed()} to ${to.toFixed()} in ${index}`;
      }
      for (const { x, width, drawing } of floats) {
        if (x < -MARGIN - 1 || x + width > room + MARGIN + 1)
          yield `${drawing ? 'drawing' : 'frame'} from ${x.toFixed()} to ${(x + width).toFixed()} in ${index}`;
      }
    }
  }
}

function extentOf(block: BlockFragment): readonly [number, number] {
  if (block.type === 'table') return [block.x, block.x + block.width];
  if (block.type !== 'paragraph') return [0, 0];
  const pieces = block.layout.lines.slice(block.first, block.last).flatMap(({ fragments }) =>
    fragments.filter(({ kind, text }) => kind === 'object' || kind === 'label' || (kind === 'text' && text?.trim())));
  return [Math.min(0, ...pieces.map(({ x }) => x)), Math.max(0, ...pieces.map(({ x, width }) => x + width))];
}

if (process.send) answer(check);
else {
  const { corpus } = await import('../tools/documents.ts'), { LAB } = await import('../tools/corpus/source.ts');
  const { values: { sample = '1e9', width = '360', worst = '20', jobs = '3' }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true,
    options: { sample: { type: 'string' }, width: { type: 'string' }, worst: { type: 'string' }, jobs: { type: 'string' } } });
  const documents = (await corpus()).filter(({ app, path }) => app === 'word' && path.includes(wanted))
    .toSorted((a, b) => (a.sha256 < b.sha256 ? -1 : 1)).slice(0, Number(sample));
  const tasks = documents.map(({ path, password }): Task =>
    ({ path: join(LAB, 'corpus', path), width: Number(width), ...(password !== undefined && { password }) }));
  const results: (Result & { path: string })[] = [], failed: string[] = [];
  await ask(import.meta.filename, tasks, { jobs: Number(jobs), seconds: 60 }, ({ path }, result: Result | { error: string }) => {
    if ('error' in result) failed.push(`${result.error}   ${path}`);
    else results.push({ ...result, path });
  });
  const show = (title: string, lines: readonly string[]): void =>
    console.log([`${lines.length} ${title}`, ...lines.slice(0, Number(worst))].join('\n    '));
  const times = results.map(({ longest }) => longest).toSorted((a, b) => a - b);
  const at = (part: number): string => `${(times[Math.floor(times.length * part)] ?? 0).toFixed()} ms`;
  console.log(`${results.length} files; the longest step takes ${at(0.5)}, for 95% at most ${at(0.95)}, for 99% ${at(0.99)}`);
  show('have a step over 50 ms', results.filter(({ longest }) => longest > 50).toSorted((a, b) => b.longest - a.longest)
    .map(({ longest, time, stretches, path }) => `${longest.toFixed()} of ${time.toFixed()} ms, ${stretches} stretches   ${path}`));
  show('have something wider than the room', results.filter(({ wide }) => wide.length).map(({ wide, path }) => `${wide.length}: ${wide[0]}   ${path}`));
  show('follow edits wrongly', results.filter(({ update }) => update).map(({ update, path }) => `${update}   ${path}`));
  show('failed', failed);
}
