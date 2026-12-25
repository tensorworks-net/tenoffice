// What documents of the corpus load from the fonts for the web (tools/fonts/pack.ts), and whether they look the same with
// them: whether lines are where they were before the fonts had come, and where they are with the whole fonts.
//
//   ./dev node test/web-fonts.corpus.ts [part of a path] [--sample 500] [--seconds 900] [--pack ~/tenoffice/font-pack] [--show]
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fontsFor } from '../src/core/fonts/document-fonts.ts';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import type { FontPack } from '../src/core/fonts/pack.ts';
import { webFonts } from '../src/core/fonts/web.ts';
import type { Page, Scene } from '../src/core/paint/scene.ts';
import { varied } from '../tools/compare/sample.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, NotThere, type OpenedDocument, pagesOf, readDocument } from '../tools/documents.ts';
import { labFonts } from '../tools/lab-fonts.ts';

const { values: { sample, seconds, pack: root, show }, positionals: [part = ''] } = parseArgs({ allowPositionals: true, options: {
  sample: { type: 'string', default: '500' }, seconds: { type: 'string', default: '900' }, pack: { type: 'string', default: join(homedir(), 'tenoffice/font-pack') }, show: { type: 'boolean', default: false } } });
const FORMATS = ['docx', 'doc', 'odt', 'pptx', 'ppt', 'xlsx'], PAGES = 20, until = Date.now() + 1000 * Number(seconds);

let bytes = 0, files: string[] = [];
const read = async (path: string) => {
  const data = new Uint8Array(readFileSync(join(root, path)));
  if (path !== 'index.json') { bytes += data.length; files.push(path); }
  return data;
};
const pack: FontPack = JSON.parse(readFileSync(join(root, 'index.json'), 'utf8')), known = new Set(Object.keys(pack.families));
// The same fonts, uncut.
const whole = labFonts({ substitutes: {}, likeOffice: true, lineMeasures: 'windows', only: ({ families }) => families.some((name) => known.has(name)) });

// Every line of text on the first pages, with its place.
function* linesOf(scene: Scene): Generator<string> {
  for (const item of scene) {
    if (item.type === 'group') yield* linesOf(item.items);
    else if (item.type === 'text' && item.text.trim()) yield `${item.text} ${Math.round(item.x)} ${Math.round(item.y)}`;
  }
}
async function look(opened: OpenedDocument, fonts: Fonts): Promise<string[]> {
  const lines: string[] = [];
  let count = 0;
  for (const { scene } of await pagesOf(opened, { fonts: fontsFor(opened.document, fonts) }) as Iterable<Page>) {
    lines.push(`page ${++count}`, ...linesOf(scene));
    if (count >= PAGES) break;
  }
  return lines;
}
const differ = (a: readonly string[], b: readonly string[]): string | undefined => {
  const at = a.length > b.length ? a.findIndex((line, i) => line !== b[i]) : b.findIndex((line, i) => line !== a[i]);
  return at < 0 ? undefined : `${a[at]} | ${b[at]}`;
};

// Of the lines on the first page, how many have the same text as after the fonts have come.
const kept = (before: readonly string[], after: readonly string[]): readonly [some: number, all: number] => {
  const first = (lines: readonly string[]): string[] => lines.slice(1, lines.indexOf('page 2') + 1 || undefined).map((line) => line.replace(/ -?\d+ -?\d+$/, '')), had = new Set(first(before)), now = first(after);
  return [now.filter((line) => had.has(line)).length, now.length];
};

interface Result { readonly kilobytes: number; readonly files: number; readonly rounds: number; readonly stayed: boolean; readonly same: boolean; readonly kept: ReturnType<typeof kept> }
const results = new Map<string, Result[]>(), popular = new Map<string, number>();
const middle = (values: readonly number[], at = 0.5): number => values.toSorted((a, b) => a - b)[Math.floor(at * values.length)] ?? 0;
const percent = (some: number, all: number): string => `${Math.round((100 * some) / all)}%`;
process.once('SIGTERM', () => { summary(); process.exit(1); });     // the queue ends what takes too long
for (const { path, format } of varied((await corpus()).filter(({ path, format, password }) => path.includes(part) && FORMATS.includes(format) && !password)).slice(0, Number(sample))) {
  if (Date.now() > until) break;
  try {
    const opened = await readDocument({ path: join(LAB, 'corpus', path) }), web = await webFonts(read, { faces: false });
    [bytes, files] = [0, []];
    const before = await look(opened, web.fonts);
    let after = before, rounds = 0;
    while (await web.load() && ++rounds < 10) after = await look(opened, web.fonts);
    const full = await look(opened, whole), moved = differ(before, after), other = differ(after, full);
    for (const file of files) popular.set(file, (popular.get(file) ?? 0) + 1);
    if (show) console.log(`${path}: ${(bytes / 1024).toFixed(0)} KB in ${files.length} files, ${rounds} rounds${moved ? `\n  moved: ${moved}` : ''}${other ? `\n  not as with the whole fonts: ${other}` : ''}`);
    results.set(format, [...results.get(format) ?? [], { kilobytes: bytes / 1024, files: files.length, rounds, stayed: !moved, same: !other, kept: kept(before, after) }]);
  } catch (error) {
    if (!(error instanceof NotThere) && show) console.log(`${path}: ${String(error).slice(0, 120)}`);
  }
}
function summary(): void {
  for (const [format, all] of results) {
    const sizes = all.map(({ kilobytes }) => kilobytes);
    console.log(`${format.padEnd(5)} ${String(all.length).padStart(4)} documents: median ${middle(sizes).toFixed(0)} KB in ${middle(all.map(({ files }) => files))} files, one in ten more than ${middle(sizes, 0.9).toFixed(0)} KB; `
      + `all stays in place when the fonts come ${percent(all.filter(({ stayed }) => stayed).length, all.length)}, of the lines on the first pages ${percent(all.reduce((sum, { kept: [some] }) => sum + some, 0), all.reduce((sum, { kept: [, every] }) => sum + every, 0))}, as with the whole fonts ${percent(all.filter(({ same }) => same).length, all.length)}`);
  }
  console.log([...popular].sort(([, a], [, b]) => b - a).slice(0, 25).map(([file, count]) => `${count} ${file.split('/').slice(1).join('/')}`).join(', '));
}
summary();
