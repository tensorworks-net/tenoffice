// Charts embedded in documents beside the pictures that Excel or Microsoft Graph made of them, which every embedded
// object has. For charts of old files these are the only word we have from Office on how they look.
//
//   ./dev long node tools/charts/previews.ts [doc|ppt|docx|pptx]… [part of a path]… [--sample 100] [--worst 24] [--seed 1] [--name previews] [--width 620] [--texts]
//
// With --texts it prints instead what only one of the two has written, which finds scales, formats and names that differ;
// and all texts with their places and sizes go to <name>.json, with the charts themselves.
//
// → ~/tenoffice/tmp/charts/<name>-1.png…: ours, Office's, the least alike first. Those that are wider than --width are
// scaled down, which makes thin lines pale: these are to be judged with a --width that is large enough.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Chart } from '../../src/core/chart/model.ts';
import type { Media } from '../../src/core/document/document.ts';
import type { ObjectFrame } from '../../src/core/drawing/model.ts';
import { OFFICE_THEME } from '../../src/core/drawing/office-theme.ts';
import type { Theme } from '../../src/core/drawing/theme.ts';
import { paintScene } from '../../src/core/paint/canvas.ts';
import { loadImages } from '../../src/core/paint/images.ts';
import { likeness, type Pixels } from '../compare/pictures.ts';
import type { CorpusDocument } from '../corpus/index.ts';
import { LAB } from '../corpus/source.ts';
import { corpus, readDocument } from '../documents.ts';
import { canvas, decodeImage, fonts, paintOptions } from '../environment.ts';
import { mayHaveCharts } from './find.ts';
import { layoutChart } from '../../src/core/chart/paint/paint.ts';
import { chartEnvironment, drawChart } from './show.ts';
import { textsIn, type PlacedText } from './texts.ts';

type Shown = ObjectFrame & { readonly chart: Chart; readonly image: NonNullable<ObjectFrame['image']>; readonly frame: NonNullable<ObjectFrame['frame']> };
const isShown = (value: object): value is Shown => 'type' in value && value.type === 'object' && 'chart' in value && 'image' in value && 'frame' in value;

// The first master says which color of the theme is that of text.
type Masters = Readonly<Record<string, { readonly colorMap?: Partial<Record<'tx1' | 'bg1' | 'tx2' | 'bg2', string>> }>>;
function asOnSlides(theme: Theme, { tx1 = 'dk1', bg1 = 'lt1', tx2 = 'dk2', bg2 = 'lt2' }: NonNullable<Masters[string]['colorMap']> = {}): Theme {
  const colorOf = (name: string): Theme['colors']['dk1'] => theme.colors[name as 'dk1'] ?? theme.colors.dk1;
  return { ...theme, colors: { ...theme.colors, dk1: colorOf(tx1), lt1: colorOf(bg1), dk2: colorOf(tx2), lt2: colorOf(bg2) } };
}

function* objectsIn(value: unknown, seen = new Set<unknown>()): Generator<Shown> {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value) || seen.has(value)) return;
  seen.add(value);
  if (isShown(value)) yield value;
  else for (const inner of Object.values(value)) yield* objectsIn(inner, seen);
}

function* first(documents: readonly CorpusDocument[], count: number): Generator<CorpusDocument> {
  for (const document of documents) {
    if (count <= 0) return;
    if (!mayHaveCharts(document.path)) continue;
    count--;
    yield document;
  }
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  sample: { type: 'string', default: '100' }, worst: { type: 'string', default: '24' }, seed: { type: 'string', default: '1' }, name: { type: 'string', default: 'previews' }, width: { type: 'string', default: '620' }, texts: { type: 'boolean' },
} });
const FORMATS = ['doc', 'ppt', 'docx', 'pptx'], SCALE = 1.5, PER_SHEET = 8, MOST_IN_ONE = 3;
const formats = positionals.filter((one) => FORMATS.includes(one)), names = positionals.filter((one) => !FORMATS.includes(one));
type Picture = Awaited<ReturnType<typeof drawChart>>;
const compared: { readonly label: string; readonly plots: string; readonly chart: Chart; readonly width: number; readonly height: number; readonly ours: readonly PlacedText[]; readonly theirs: readonly PlacedText[] }[] = [];
// Lines may break elsewhere: only what no line of the other has in it counts.
const onlyIn = (some: readonly PlacedText[], others: readonly PlacedText[]): string[] => {
  const all = others.map(({ text }) => text).join(' ');
  return [...new Set(some.filter(({ text }) => text && !all.includes(text)).map(({ text }) => text))];
};
const pairs: { readonly ours: Picture; readonly office: Picture; readonly like: number; readonly label: string }[] = [];

const random = (seed: number) => (hash: string): number => (Number.parseInt(hash.slice(0, 8), 16) * (2 * seed + 1)) % 4294967291;
const order = random(Number(values.seed)), all = (await corpus()).filter(({ format, flags }) => (formats.length ? formats : FORMATS).includes(format) && !flags.length);
const documents = names.length ? all.filter(({ path, sha256 }) => names.some((name) => path.includes(name) || sha256.startsWith(name)))
  : [...first(all.toSorted((a, b) => order(a.sha256) - order(b.sha256)), Number(values.sample))];

for (const entry of documents) {
  const { path, sha256 } = entry;
  try {
    const { document } = await readDocument({ ...entry, path: join(LAB, 'corpus', path) });
    const media = (document as { readonly media?: Readonly<Record<string, Media>> }).media ?? {}, own = document as { readonly theme?: Theme; readonly themes?: Readonly<Record<string, Theme>> };
    const theme = asOnSlides(own.theme ?? Object.values(own.themes ?? {})[0] ?? OFFICE_THEME, Object.values((document as { readonly masters?: Masters }).masters ?? {})[0]?.colorMap);
    for (const { chart, image, frame, program } of [...objectsIn({ ...document, media: undefined })].slice(0, MOST_IN_ONE)) {
      const { width, height } = frame, images = image.media === undefined ? undefined : await loadImages(media, [image.media], { decode: decodeImage, fonts });
      if (!images?.size || width < 40 || height < 40) continue;
      if (values.texts) {
        const drawn = images.get(image.media!), theirs = drawn?.scene ? [...textsIn(drawn.scene, [width / drawn.width, 0, 0, height / drawn.height, 0, 0])] : [];
        const ours = [...textsIn(layoutChart(chart, width, height, await chartEnvironment({ chart, width, height, media, theme, transparent: true })).scene)];
        if (theirs.length) compared.push({ label: `${sha256.slice(0, 12)} ${program ?? ''} ${path}`, plots: chart.plots.map(({ type }) => type).join(), chart, width, height, ours, theirs });
        continue;
      }
      const ours = await drawChart({ chart, width, height, media, theme, transparent: true }, SCALE), { canvas: office, context } = canvas(ours.width, ours.height);
      paintScene(context, [{ type: 'image', image: image.media!, bounds: { x: 0, y: 0, width: ours.width, height: ours.height } }], { ...paintOptions, crisp: true, images });
      const pixels = (one: Picture): Pixels => one.getContext('2d').getImageData(0, 0, one.width, one.height);
      pairs.push({ ours, office, like: likeness(pixels(ours), pixels(office)), label: `${sha256.slice(0, 12)} ${program ?? ''} ${chart.plots.map(({ type }) => type).join(', ')} ${path}` });
    }
  } catch (error) {
    console.log(`${sha256.slice(0, 12)} ${path}: ${String(error).split('\n')[0]}`);
  }
}

const directory = join(LAB, 'tmp/charts');
mkdirSync(directory, { recursive: true });
if (values.texts) {
  let same = 0, all = 0;
  for (const { label, ours, theirs } of compared) {
    const missing = onlyIn(theirs, ours), added = onlyIn(ours, theirs);
    same += theirs.length - missing.length;
    all += theirs.length;
    if (missing.length || added.length) console.log(`${label}\n    theirs: ${missing.join(' | ')}\n    ours:   ${added.join(' | ')}`);
  }
  writeFileSync(join(directory, `${values.name}.json`), JSON.stringify(compared));
  console.log(`${documents.length} documents, ${compared.length} charts, ${((same / all) * 100).toFixed(1)} % of ${all} texts of Office's are in ours`);
  process.exit();
}
pairs.sort((a, b) => a.like - b.like);
for (let sheet = 0; sheet * PER_SHEET < Math.min(pairs.length, Number(values.worst)); sheet++) {
  const shown = pairs.slice(sheet * PER_SHEET, (sheet + 1) * PER_SHEET), width = Number(values.width), scaleOf = ({ ours }: { readonly ours: Picture }): number => Math.min(1, width / ours.width);
  const { canvas: picture, context } = canvas((width + 6) * 2, shown.reduce((sum, pair) => sum + pair.ours.height * scaleOf(pair) + 18, 0), '#ddd');
  let y = 0;
  for (const pair of shown) {
    context.fillStyle = '#a00';
    context.font = '11px "Liberation Sans"';
    context.fillText(`${pair.like.toFixed(3)} ${pair.label}`, 2, y + 11);
    for (const [i, one] of [pair.ours, pair.office].entries()) picture.getContext('2d').drawImage(one, i * (width + 6), y + 14, one.width * scaleOf(pair), one.height * scaleOf(pair));
    y += pair.ours.height * scaleOf(pair) + 18;
  }
  writeFileSync(join(directory, `${values.name}-${sheet + 1}.png`), picture.toBuffer('image/png'));
}
for (const { like, label } of pairs) console.log(like.toFixed(3), label);
console.log(`${documents.length} documents, ${pairs.length} charts, on average ${(pairs.reduce((sum, { like }) => sum + like, 0) / pairs.length).toFixed(3)}`);
