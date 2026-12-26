// The charts of real documents beside the pictures of them that Office left in the file, or else LibreOffice's pages, the
// most different ones first:
//
//   ./dev small node tools/charts/compare.ts [docx|slides…]… [part of a path|hash]… [--sample 100 | --all] [--by Office|LibreOffice]
// [--kind bar] [--worst 40] [--each 8] [--without part of a path]… [--name charts] [--jobs 3] [--texts] [--like]
// [--written pptx|odp] [--more]
//
// → ~/tenoffice/tmp/charts/<name>-1.png…: theirs, ours, and one over the other, and <name>.jsonl with all that was measured. That grows
// while it runs: --more goes on where a job was ended, and when nothing is left it only sorts and draws again what is known.
// --texts prints what only one of the two has written, which finds scales, formats and names that differ; --like sorts by how much
// is in the same place, and not by what is not there at all. With --written LibreOffice draws both: the charts as they are, and as we write them.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadImage } from '@napi-rs/canvas';
import { runTasks } from '../compare/pool.ts';
import { ranInQueue } from '../compare/queue.ts';
import { hasReference, withReferences } from '../compare/reference.ts';
import { varied } from '../compare/sample.ts';
import type { CorpusDocument } from '../corpus/index.ts';
import { LAB } from '../corpus/source.ts';
import { corpus } from '../documents.ts';
import { canvas } from '../environment.ts';
import { mayHaveCharts } from './find.ts';
import { isAlone, type ChartPair } from './pairs.ts';

interface Compared extends ChartPair { readonly path: string; readonly format: string }
interface Done { readonly of: readonly string[]; readonly pairs: readonly Compared[] } // of a batch of documents, and all that were found in them

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  sample: { type: 'string', default: '100' }, all: { type: 'boolean' }, by: { type: 'string' }, kind: { type: 'string' }, worst: { type: 'string', default: '40' }, each: { type: 'string', default: '8' },
  name: { type: 'string', default: 'charts' }, without: { type: 'string', multiple: true, default: [] }, jobs: { type: 'string', default: '3' }, written: { type: 'string' }, texts: { type: 'boolean' }, like: { type: 'boolean' }, more: { type: 'boolean' },
} });
const known = (await corpus()).filter(({ flags }) => !flags.length), directory = join(LAB, 'tmp/charts'), pictures = join(directory, values.name);
const kinds = new Set(known.flatMap(({ app, format }) => [app as string, format])), wanted = positionals.filter((one) => kinds.has(one)), names = positionals.filter((one) => !kinds.has(one)), FEW = 5;

function chosen(): CorpusDocument[] {
  const all = known.filter(({ app, format, path }) => (!wanted.length || wanted.includes(app) || wanted.includes(format)) && !values.without.some((part) => path.includes(part)));
  if (names.length) return all.filter(({ path, sha256 }) => names.some((name) => path.includes(name) || sha256.startsWith(name)));
  const found: CorpusDocument[] = [], most = values.all ? Infinity : Number(values.sample);
  for (const document of varied(all)) {
    if (found.length >= most) break;
    try { if (mayHaveCharts(document.path)) found.push(document); } catch { /* a damaged file, or one that is not on this server */ }
  }
  return found;
}

const BATCH = 16;                          // documents whose charts LibreOffice gets in one file

if ((names.length && names.length <= FEW) || !await ranInQueue()) {
  const documents = chosen(), journal = join(directory, `${values.name}.jsonl`), byHash = new Map(documents.map((one) => [one.sha256, one]));
  if (!values.more) for (const old of [journal, pictures]) rmSync(old, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  const known: Done[] = existsSync(journal) ? readFileSync(journal, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Done) : [], done = new Set(known.flatMap(({ of }) => of));
  const left = documents.filter(({ sha256 }) => !done.has(sha256));
  // Those of older formats are looked for on its pages. With --all only on those that are there already.
  if (!values.all) await withReferences(left.filter(({ format, sha256 }) => !isAlone(format) && !hasReference(sha256)));
  const add = (of: readonly CorpusDocument[], pairs: readonly ChartPair[]): void => {
    const one: Done = { of: of.map(({ sha256 }) => sha256), pairs: pairs.map((pair) => ({ ...pair, path: byHash.get(pair.sha256)!.path, format: byHash.get(pair.sha256)!.format })) };
    known.push(one);
    appendFileSync(journal, `${JSON.stringify(one)}\n`);
  };
  const run = async (batches: readonly (readonly CorpusDocument[])[]): Promise<void> => {
    const again: CorpusDocument[] = [], tasks = batches.map((some) => ({ type: 'charts' as const, files: some.map(({ sha256, path, password }) => ({ sha256, password, path: join(LAB, 'corpus', path) })), output: pictures, ...(values.written && { written: values.written as 'pptx' }) }));
    await runTasks(tasks, { jobs: Number(values.jobs), timeout: 60_000 * Math.max(1, batches[0]?.length ?? 0) }, (task, answer) => {
      if (task.type !== 'charts') return;
      const of = task.files.map(({ sha256 }) => byHash.get(sha256)!);
      if (typeof answer !== 'string') add(of, answer as ChartPair[]);
      else if (of.length > 1) again.push(...of);                 // to know which of them it was
      else add(of, [{ sha256: of[0]!.sha256, kinds: '', by: 'nobody', strange: 4, like: 0, trouble: answer }]);
    });
    if (again.length) await run(again.map((one) => [one]));
  };
  await run(Array.from({ length: Math.ceil(left.length / BATCH) }, (_, i) => left.slice(i * BATCH, (i + 1) * BATCH)));
  await report(known.flatMap(({ pairs }) => pairs), documents.length);
}

async function report(all: readonly Compared[], documents: number): Promise<void> {
  const pairs = all.filter(({ by, kinds }) => (!values.by || by === values.by || by === 'nobody') && (!values.kind || kinds.includes(values.kind)));
  pairs.sort((a, b) => (values.like ? a.like - b.like : b.strange - a.strange));
  for (const { strange, like, sha256, page, part, kinds, path, by, trouble, missing = [], added = [] } of pairs) {
    if (values.texts && !missing.length && !added.length) continue;
    console.log(`${strange.toFixed(3)} ${like.toFixed(3)} ${sha256.slice(0, 12)} ${page === undefined ? '' : `p${page} `}${kinds} ${by} ${path}${part ? `#${part.split('/').at(-1)}` : ''}${trouble ? `: ${trouble}` : ''}${values.texts ? `\n    theirs: ${missing.join(' | ')}\n    ours:   ${added.join(' | ')}` : ''}`);
  }
  const shown = pairs.filter(({ picture }) => picture).slice(0, Number(values.worst)), each = Number(values.each);
  for (let sheet = 0; sheet * each < shown.length; sheet++) writeFileSync(join(directory, `${values.name}-${sheet + 1}.png`), await stacked(shown.slice(sheet * each, (sheet + 1) * each)));
  for (const [by, some] of Map.groupBy(pairs, (pair) => pair.by)) {
    const mean = (of: (pair: Compared) => number): string => (some.reduce((sum, pair) => sum + of(pair), 0) / some.length).toFixed(3);
    console.log(`${by}: ${some.length} charts${by === 'nobody' ? '' : `, strange ${mean(({ strange }) => strange)}, alike ${mean(({ like }) => like)}`}`);
  }
  console.log(`${documents} documents, ${new Set(all.map(({ sha256 }) => sha256)).size} with charts; ${directory}/${values.name}-1.png`);
}

async function stacked(pairs: readonly Compared[]): Promise<Buffer> {
  const loaded = await Promise.all(pairs.map(async (pair) => ({ pair, image: await loadImage(readFileSync(pair.picture!)) }))), CAPTION = 18;
  const { canvas: sheet, context } = canvas(Math.max(...loaded.map(({ image }) => image.width)), loaded.reduce((sum, { image }) => sum + image.height + CAPTION, 0), '#ddd');
  let y = 0;
  for (const { pair: { strange, like, sha256, page, part, kinds, by, path }, image } of loaded) {
    context.fillStyle = '#a00';
    context.font = '11px "Liberation Sans"';
    context.fillText(`${strange.toFixed(2)} ${like.toFixed(2)}  ${sha256.slice(0, 12)}${page === undefined ? '' : ` p${page}`}  ${kinds}  ${by}  ${path}${part ? `#${part.split('/').at(-1)}` : ''}`, 2, y + 11);
    sheet.getContext('2d').drawImage(image, 0, y + CAPTION - 4);
    y += image.height + CAPTION;
  }
  return sheet.toBuffer('image/png');
}
