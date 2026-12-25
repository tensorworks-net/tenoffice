// Charts embedded in documents beside the pictures that Excel or Microsoft Graph made of them, which every embedded
// object has. For charts of old files these are the only word we have from Office on how they look.
//
//   ./dev long node tools/charts/previews.ts [doc|ppt|docx|pptx]… [part of a path]… [--sample 100] [--worst 24] [--seed 1] [--name previews]
//
// → ~/tenoffice/tmp/charts/<name>-1.png…: ours, Office's, the least alike first.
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
import { drawChart } from './show.ts';

type Shown = ObjectFrame & { readonly chart: Chart; readonly image: NonNullable<ObjectFrame['image']>; readonly frame: NonNullable<ObjectFrame['frame']> };
const isShown = (value: object): value is Shown => 'type' in value && value.type === 'object' && 'chart' in value && 'image' in value && 'frame' in value;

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
  sample: { type: 'string', default: '100' }, worst: { type: 'string', default: '24' }, seed: { type: 'string', default: '1' }, name: { type: 'string', default: 'previews' },
} });
const FORMATS = ['doc', 'ppt', 'docx', 'pptx'], SCALE = 1.5, PER_SHEET = 8, MOST_IN_ONE = 3;
const formats = positionals.filter((one) => FORMATS.includes(one)), names = positionals.filter((one) => !FORMATS.includes(one));
type Picture = Awaited<ReturnType<typeof drawChart>>;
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
    const theme = own.theme ?? Object.values(own.themes ?? {})[0] ?? OFFICE_THEME;
    for (const { chart, image, frame, program } of [...objectsIn({ ...document, media: undefined })].slice(0, MOST_IN_ONE)) {
      const { width, height } = frame, images = image.media === undefined ? undefined : await loadImages(media, [image.media], { decode: decodeImage, fonts });
      if (!images?.size || width < 40 || height < 40) continue;
      const ours = await drawChart({ chart, width, height, media, theme, transparent: true }, SCALE), { canvas: office, context } = canvas(ours.width, ours.height);
      paintScene(context, [{ type: 'image', image: image.media!, bounds: { x: 0, y: 0, width: ours.width, height: ours.height } }], { ...paintOptions, images });
      const pixels = (one: Picture): Pixels => one.getContext('2d').getImageData(0, 0, one.width, one.height);
      pairs.push({ ours, office, like: likeness(pixels(ours), pixels(office)), label: `${sha256.slice(0, 12)} ${program ?? ''} ${chart.plots.map(({ type }) => type).join(', ')} ${path}` });
    }
  } catch (error) {
    console.log(`${sha256.slice(0, 12)} ${path}: ${String(error).split('\n')[0]}`);
  }
}

pairs.sort((a, b) => a.like - b.like);
const directory = join(LAB, 'tmp/charts');
mkdirSync(directory, { recursive: true });
for (let sheet = 0; sheet * PER_SHEET < Math.min(pairs.length, Number(values.worst)); sheet++) {
  const shown = pairs.slice(sheet * PER_SHEET, (sheet + 1) * PER_SHEET), width = 620, scaleOf = ({ ours }: { readonly ours: Picture }): number => Math.min(1, width / ours.width);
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
