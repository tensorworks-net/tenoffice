// What documents of the corpus load from the fonts for the web (tools/fonts/pack.ts), and whether they look the same with
// them: whether lines are where they were before the fonts had come, and where they are with the whole fonts.
//
//   ./dev node test/web-fonts.corpus.ts [part of a path] [--every 20] [--pack ~/tenoffice/font-pack] [--show]
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fontsFor } from '../src/core/fonts/document-fonts.ts';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import type { FontPack } from '../src/core/fonts/pack.ts';
import { webFonts } from '../src/core/fonts/web.ts';
import type { Page, Scene } from '../src/core/paint/scene.ts';
import { LAB } from '../tools/corpus/source.ts';
import { corpus, NotThere, type OpenedDocument, pagesOf, readDocument } from '../tools/documents.ts';
import { labFonts } from '../tools/lab-fonts.ts';

const { values: { every, pack: root, show }, positionals: [part = ''] } = parseArgs({ allowPositionals: true, options: {
  every: { type: 'string', default: '20' }, pack: { type: 'string', default: join(homedir(), 'tenoffice/font-pack') }, show: { type: 'boolean', default: false } } });
const FORMATS = ['docx', 'doc', 'odt', 'pptx', 'ppt', 'xlsx'], PAGES = 20;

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

interface Result { readonly kilobytes: number; readonly files: number; readonly rounds: number; readonly stayed: boolean; readonly same: boolean }
const results = new Map<string, Result[]>(), popular = new Map<string, number>();
for (const [i, { path, format, password }] of (await corpus()).filter(({ path, format }) => path.includes(part) && FORMATS.includes(format)).entries()) {
  if (i % Number(every) || password) continue;
  try {
    const opened = await readDocument({ path: join(LAB, 'corpus', path) }), web = await webFonts(read, { faces: false });
    [bytes, files] = [0, []];
    const before = await look(opened, web.fonts);
    let after = before, rounds = 0;
    while (await web.load() && ++rounds < 10) after = await look(opened, web.fonts);
    const full = await look(opened, whole), moved = differ(before, after), other = differ(after, full);
    for (const file of files) popular.set(file, (popular.get(file) ?? 0) + 1);
    if (show) console.log(`${path}: ${(bytes / 1024).toFixed(0)} KB in ${files.length} files, ${rounds} rounds${moved ? `\n  moved: ${moved}` : ''}${other ? `\n  not as with the whole fonts: ${other}` : ''}`);
    results.set(format, [...results.get(format) ?? [], { kilobytes: bytes / 1024, files: files.length, rounds, stayed: !moved, same: !other }]);
  } catch (error) {
    if (!(error instanceof NotThere) && show) console.log(`${path}: ${String(error).slice(0, 120)}`);
  }
}
const middle = (values: readonly number[], at = 0.5): number => values.toSorted((a, b) => a - b)[Math.floor(at * values.length)] ?? 0;
const percent = (some: number, all: number): string => `${Math.round((100 * some) / all)}%`;
for (const [format, all] of results) {
  const sizes = all.map(({ kilobytes }) => kilobytes);
  console.log(`${format.padEnd(5)} ${String(all.length).padStart(4)} documents: median ${middle(sizes).toFixed(0)} KB in ${middle(all.map(({ files }) => files))} files, one in ten more than ${middle(sizes, 0.9).toFixed(0)} KB; `
    + `lines stay when the fonts come ${percent(all.filter(({ stayed }) => stayed).length, all.length)}, as with the whole fonts ${percent(all.filter(({ same }) => same).length, all.length)}`);
}
console.log([...popular].sort(([, a], [, b]) => b - a).slice(0, 25).map(([file, count]) => `${count} ${file.split('/').slice(1).join('/')}`).join(', '));
