// LibreOffice's public Visio bug attachments, pinned in interop/visio.tsv. Downloads are opt-in.
// node test/visio.corpus.ts [--fetch] [--root directory] [--only tdf165700] [--patterns]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseRgb, toHex } from '../src/core/color.ts';
import { applyAll } from '../src/core/document/op.ts';
import { outlineBounds } from '../src/core/drawing/geometry/path.ts';
import { entryOf } from '../src/core/entries.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { readBmp } from '../src/core/image/dib.ts';
import { readZip } from '../src/core/package/zip.ts';
import type { GradientStop, PathItem } from '../src/core/paint/scene.ts';
import { blankDrawing } from '../src/visio/blank.ts';
import { copyShapes, holdOf, moveShapes, pasteShapes, selectShapes, settled } from '../src/visio/edit/index.ts';
import { read, write } from '../src/visio/files.ts';
import { placeOf } from '../src/visio/formula/parse.ts';
import { fillOf, lineColorOf } from '../src/visio/layout/fills.ts';
import { loadPainters, pages } from '../src/visio/layout/index.ts';
import type { VisioDocument } from '../src/visio/model.ts';
import { sizeOf } from '../src/visio/resolve/pages.ts';
import { CUSTOM, PATTERN_CELLS, patternIn } from '../src/visio/resolve/patterns.ts';
import { textIn } from '../src/visio/resolve/shape-functions.ts';
import { pageSheets } from '../src/visio/resolve/sheets.ts';
import { paragraphProps } from '../src/visio/resolve/text.ts';
import { placement } from '../src/visio/resolve/transform.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { root = join(LAB, 'cache/visio'), only, fetch: download, patterns } } = parseArgs({ options: {
  root: { type: 'string' }, only: { type: 'string' }, fetch: { type: 'boolean' }, patterns: { type: 'boolean' },
} });
interface Source {
  readonly file: string;
  readonly hash: string;
  readonly url: string;
  readonly issue: number;
  readonly attachment: number;
  readonly counts?: readonly number[];
  readonly archive?: string;
}
const sources: Source[] = readFileSync(new URL('./interop/visio.tsv', import.meta.url), 'utf8').trimEnd().split(/\r?\n/).map((line) => {
  const parsed = /^([a-f0-9]{64})\t(tdf(\d+)-(\d+)\.v[a-z]+)$/.exec(line);
  assert.ok(parsed, line);
  return { hash: parsed[1]!, file: parsed[2]!, issue: Number(parsed[3]), attachment: Number(parsed[4]), url: 'https://bugs.documentfoundation.org/attachment.cgi?id=' + parsed[4] };
});
assert.equal(new Set(sources.map(({ attachment }) => attachment)).size, 58);
// Vislog's custom-pattern examples and John Marshall's Christmas lights.
if (patterns) {
  const base = 'https://visualsignals.co.uk/blogs/vislog/2008/03/assets_00008/';
  for (const [file, hash, counts] of [
    ['FunkyLinePatterns.vsd', '6e5173b6614f8e3fff56a563d91838de77c4d8112bc37885463237a613fdf9f2', [6, 7, 7, 8, 20]],
    ['GolfCustomPatterns.vsd', '0e382d4151fed8928aee08157262db28ceacdf38d1035f151a8f24f1b2e30bb7', [4]],
    ['LineWeightAndCustomLinePatterns.vsd', '87848742ceeadd09a2ce95766ce2688bb16e795902049a1a357b2090e7cb3eb3', [4]],
    ['SampleCustomPatterns.vsd', '34b126cd74498651ec521500a74970eb73b1a74d7442513b2bf29ffbb7f278a8', [10, 21, 54]],
  ] as const) sources.push({ file, url: base + file, hash, counts, issue: 0, attachment: 0 });
  sources.push({ file: 'ChristmasLights.vsd', hash: 'bbdefa3520b04bc791079dacf67931c81f3dddb8f7d5e40c281af5b21997367e', counts: [8], issue: 0, attachment: 0,
    url: 'https://johnvisiomvp.ca/wp-content/uploads/2020/05/christmaslights.zip', archive: '65b43a9bc8cea116a7b2d4f7df3a3c8693bada416f00828d6571021c4b69b02b' });
}
const selected = sources.filter(({ file }) => !only || file.includes(only));
assert.ok(selected.length, 'No matching Visio files');
const digest = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

async function input({ hash, file, url, archive }: Source): Promise<Uint8Array> {
  const path = join(root, file);
  if (!existsSync(path) && download) {
    const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
    assert.ok(response.ok, url + ' ' + response.status);
    let bytes = new Uint8Array(await response.arrayBuffer());
    if (archive) {
      assert.equal(digest(bytes), archive, 'Changed archive ' + url);
      bytes = readZip(bytes).get(file)!.read();
    }
    assert.equal(digest(bytes), hash, 'Changed attachment ' + url);
    mkdirSync(root, { recursive: true });
    writeFileSync(path, bytes, { flag: 'wx' });
    return bytes;
  }
  const bytes = readFileSync(path);
  assert.equal(digest(bytes), hash, 'Changed fixture ' + path);
  return bytes;
}

const fonts = fixedFonts();

// Check all custom masters a sheet uses, even when they are needed only by
// something pasted from another document.
function patternsOn(doc: VisioDocument, page: number): string[] {
  const uses: string[] = [];
  for (const view of pageSheets(doc, doc.pages[page]!).all()) for (const name of PATTERN_CELLS) {
    if (view.number(name) !== CUSTOM) continue;
    const formula = view.find(placeOf(name))?.formula, master = formula && patternIn(doc.masters, name, formula);
    assert.ok(master, 'Missing pattern ' + name + ' of ' + view.id);
    uses.push([name, master.name, master.attributes?.['PatternFlags']].join(':'));
  }
  return uses.sort();
}

async function checkPaste(drawing: VisioDocument, counts: readonly number[]): Promise<void> {
  assert.equal(drawing.pages.length, counts.length);
  for (const [i, page] of drawing.pages.entries()) {
    const uses = patternsOn(drawing, i);
    assert.equal(uses.length, counts[i]);
    const selection = selectShapes(...page.shapes.map((_, j) => ['pages', i, 'shapes', j]));
    const clip = copyShapes(drawing, selection), target = blankDrawing();
    assert.ok(clip, 'Empty clipboard for ' + page.name);
    const copy = applyAll(target, settled(target, pasteShapes(target, ['pages', 0], clip)).ops);
    for (const doc of [clip, copy, await read(await write(copy)), await read(await write(copy, 'vdx'))]) assert.deepEqual(patternsOn(doc, 0), uses);
  }
}

// Check specific symptoms of the original reports on import and again after each save.
function checkIssue(issue: number, attachment: number, drawing: VisioDocument, legacy = false): void {
  const page = drawing.pages[0]!, sheets = pageSheets(drawing, page), first = sheets.shapes[0];
  const solid = (id: string, rgb: string) => assert.deepEqual(fillOf(sheets.get(id)!), { type: 'solid', color: { rgb } });
  const ramp = (id: string, start: string, end: string, middle?: string) => {
    const fill = fillOf(sheets.get(id)!);
    assert.ok(fill?.type === 'gradient');
    assert.equal(fill.angle, middle ? (legacy ? 90 : 60) : (legacy ? 270 : 250));
    assert.deepEqual(fill.stops.map(({ at, color }) => [at, 'rgb' in color && color.rgb]), legacy ? [[0, start], [1, end]]
      : middle ? [[0, start], [0.24, middle], [0.54, end]] : [[0, start], [0.48, start], [0.82, end]]);
  };
  switch (issue) {
    case 44574:
      assert.deepEqual(sheets.shapes.slice(0, 4).map((shape) => paragraphProps(shape).align), ['start', 'center', 'end', 'justify']);
      break;
    case 45031:
    case 118446:
      assert.ok(Math.abs(first!.number('Angle') - (issue === 45031 ? 1 : -1) * Math.PI / 2) < 1e-6);
      break;
    case 50178:
      if (attachment === 62074) assert.deepEqual([[...sheets.all()].length, drawing.masters.length], [141, 20]);
      break;
    case 57117: {
      const change = moveShapes(drawing, selectShapes(['pages', 0, 'shapes', 0]), [72, 0]);
      const moved = applyAll(drawing, settled(drawing, change).ops), view = pageSheets(moved, moved.pages[0]!).get(first!.id)!;
      assert.equal(textIn(view), 'test');
      assert.ok(Math.abs(view.number('PinX') - first!.number('PinX') - 1) < 1e-6, 'Text must move with the box');
      break;
    }
    case 57119: assert.equal(first!.number('EndArrow'), 5); break;
    case 58425: assert.equal(drawing.masters.length, attachment === 71677 ? 13 : 16); break;
    case 60639: assert.equal(drawing.masters.length, 292); break;
    case 67914: {
      const one = sheets.get('27')!, twelve = sheets.get('103')!;
      assert.deepEqual([textIn(one), one.shape?.masterShape, textIn(twelve), twelve.shape?.masterShape], ['1', '8', '12', '84']);
      const block = (view: typeof one) => ['TxtPinX', 'TxtPinY', 'TxtWidth'].map((name) => Number(view.number(name).toFixed(6)));
      assert.deepEqual(block(one), [-0.023622, 0.023622, 0.085743]);
      assert.deepEqual(block(twelve), [-0.035433, 0.022638, 0.124363]);
      break;
    }
    case 73908:
      assert.equal(page.connects?.length, 10);
      for (const { from, fromCell, to } of page.connects!) assert.equal(holdOf(sheets.get(from)!, fromCell === 'BeginX' ? 'Begin' : 'End')?.shape, to);
      break;
    case 76988: {
      const gradient = fillOf(sheets.get('185')!);
      assert.ok(gradient?.type === 'gradient');
      assert.deepEqual(gradient.stops.map(({ color }) => 'rgb' in color && color.rgb), ['FF6600', 'E7E4CD', 'FF6600']);
      const corner = fillOf(sheets.get('217')!);
      assert.ok(corner?.type === 'gradient' && corner.path === 'circle');
      assert.deepEqual(corner.focus, { left: 1, top: 1, right: 0, bottom: 0 });
      break;
    }
    case 92270:
      solid('46', 'ED7D31');
      ramp('57', '62983D', '70AD47');
      ramp('60', 'E0A900', 'FEC000');
      ramp('63', '386389', '41719C');
      ramp('66', '668BB3', '759FCC');
      break;
    case 98791: {
      assert.equal(page.name, 'New Page');
      assert.deepEqual(sheets.shapes.map(({ id }) => id), ['1', '3', '5', '6', '8', '10']);
      const ends = ['5', '10'].flatMap((id) => [holdOf(sheets.get(id)!, 'Begin'), holdOf(sheets.get(id)!, 'End')]);
      assert.deepEqual(ends, [{ shape: '1', site: '1' }, { shape: '3', site: '0' }, { shape: '6', site: '4' }, { shape: '8', site: '0' }]);
      const change = moveShapes(drawing, selectShapes(['pages', 0, 'shapes', 0]), [36, 0]);
      const moved = applyAll(drawing, settled(drawing, change).ops), line = pageSheets(moved, moved.pages[0]!).get('5')!;
      assert.ok(Math.abs(line.number('BeginX') - sheets.get('5')!.number('BeginX') - 0.5) < 1e-6);
      break;
    }
    case 126292:
      assert.deepEqual(['7', '12', '13', '19'].map((id) => textIn(sheets.get(id)!)), [
        '1(32.12.1899) date 31.12.1899', 'Number1 with unit [cm] 1 cm', 'Number 1 with unit [cm] hidden 1', 'Number 100 with [%] unit 100%',
      ]);
      break;
    case 126402: {
      const ends = [...sheets.all()].flatMap((shape) => [shape.number('BeginArrow'), shape.number('EndArrow')]).filter(Boolean);
      const counts = new Map<number, number>();
      for (const end of ends) counts.set(end, (counts.get(end) ?? 0) + 1);
      if (attachment === 152782) assert.deepEqual([...counts.keys()].sort((a, b) => a - b), Array.from({ length: 45 }, (_, i) => i + 1));
      else assert.deepEqual(counts, new Map([[10, 35], [13, 4], [20, 3]]));
      break;
    }
    case 146684: assert.equal([...sheets.all()].filter((shape) => shape.image?.media).length, 20); break;
    case 154336:
      assert.equal(drawing.pages.length, 5);
      assert.ok(drawing.pages.some((p) => [...pageSheets(drawing, p).all()].some((view) => textIn(view).includes('開孔率'))), 'Lost Traditional Chinese text');
      break;
    case 165700:
      if (attachment === 199783) {
        const fill = fillOf(pageSheets(drawing, drawing.pages[1]!).get('221')!);
        assert.ok(fill?.type === 'gradient' && fill.path === 'circle');
        assert.deepEqual(fill.focus, { left: 0, top: 0, right: 1, bottom: 1 });
      }
      break;
    case 163170: assert.equal(drawing.pages.filter((p) => !p.background).length, attachment === 196730 ? 1 : 2); break;
    case 168475:
      switch (attachment) {
        case 202885: case 202894: ramp(attachment === 202885 ? '7' : '1', '3CA057', '45B664'); break;
        case 202889: case 202895: ramp(attachment === 202889 ? '7' : '1', '3A64AC', '4372C4'); break;
        case 202891: solid('1', 'B43500'); solid('2', 'FFC000'); break;
        case 202892: assert.deepEqual(lineColorOf(sheets.get('8')!), [0, 0, 0, 1]); break;
        case 202893: assert.deepEqual(lineColorOf(sheets.get('1')!), [165, 165, 165, 1]); break;
        case 202896: solid('1', '4672C4'); ramp('424', 'E9EBF5', 'FEFFFF', 'F4F5FA'); break;
        default: assert.fail('Unchecked theme sample ' + attachment);
      }
      break;
  }
}

// VDX stores bitmaps without their file header. Compare the decoded pixels, including files with a
// pixel offset inside the color masks (tdf#146684), and the actual bytes for other picture formats.
const pictures = new WeakMap<Uint8Array, string>();
function picture(drawing: VisioDocument, id?: string): string | undefined {
  if (!id) return;
  const media = entryOf(drawing.media, id);
  assert.ok(media, 'Missing picture ' + id);
  let key = pictures.get(media.data);
  if (key) return key;
  const contents = media.type === 'image/bmp' ? readBmp(media.data).decode() : media.data;
  if (!(contents instanceof Uint8Array)) {
    assert.ok(contents.data.some((value, i) => i % 4 !== 3 && value !== 0), 'Unexpected black bitmap');
    key = [contents.width, contents.height, digest(contents.data)].join(' ');
  } else key = digest(contents);
  pictures.set(media.data, key);
  return key;
}

async function inspect(drawing: VisioDocument) {
  const visible = [...pages(drawing, { fonts, ...await loadPainters(drawing) })];
  assert.equal(visible.length, drawing.pages.filter(({ background }) => !background).length);
  const places = [...drawing.pages, ...drawing.masters].map((page) => {
    const { width, height, scale } = sizeOf(drawing, page);
    return {
      id: page.id, name: page.name, size: [width, height, scale],
      connections: page.connects ?? [],
      shapes: [...pageSheets(drawing, page).all()].map((view) => ({
        id: view.id, type: view.type, parent: view.parent?.id, master: view.shape?.master, member: view.shape?.masterShape,
        text: textIn(view), picture: picture(drawing, view.image?.media),
        frame: [...placement(view), view.number('Width'), view.number('Height')],
      })),
    };
  });
  return { drawing, scenes: visible.map(({ scene }) => scene), pages: drawing.pages.length, places };
}

type State = Awaited<ReturnType<typeof inspect>>;

// Intermediate opaque colors in the two-color shadings of these VDX
// conversions. The original theme stops are checked in checkIssue.
const middles = new Map<string, readonly string[]>([
  ['3CA057', ['41AB5E']], ['3A64AC', ['3F6BB9']], ['E9EBF5', ['F4F5FA']], ['62983D', ['69A342']],
  ['E0A900', ['E8AF00', 'F7BB00']], ['386389', ['3D6A93']], ['668BB3', ['6A90BA', '729AC6']],
]);

// Compare what is painted in order, including clip paths, nested pattern tiles,
// effects, text runs and picture placement. Sources point back into the model.
function compareScenes(before: State, after: State, legacy: boolean, source: Source, warnings: string[]): void {
  const tags = new Map<string, string>(), reverse = new Map<string, string>();
  const visit = (left: unknown, right: unknown, path: string): void => {
    if (typeof left === 'number' && typeof right === 'number') {
      if (!Number.isFinite(left) || !Number.isFinite(right) || Math.abs(left - right) > 1e-6 * Math.max(1, Math.abs(left), Math.abs(right))) assert.fail(`${path}: ${left} became ${right}`);
      return;
    }
    if (Array.isArray(left) && Array.isArray(right)) {
      assert.equal(left.length, right.length, path + ' length');
      for (let i = 0; i < left.length; i++) visit(left[i], right[i], path + '[' + i + ']');
      return;
    }
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') {
      assert.equal(left, right, path);
      return;
    }
    let a = left as Readonly<Record<string, unknown>>;
    const b = right as Readonly<Record<string, unknown>>;
    if (legacy && a['type'] === 'shadow' && a['blur']) {
      assert.ok(warnings.some((w) => w.includes('shadow blurs')));
      a = { ...a, blur: 0 };
    }
    // VDX has elliptical shadings in place of circles reaching the far
    // corner. Check the actual center, each radius and both colors.
    if (legacy && (source.issue === 76988 || source.issue === 165700) && a['type'] === 'path') {
      const item = a as unknown as PathItem, fill = item.fill;
      if (fill?.type === 'radial' && !fill.transform) {
        assert.ok(warnings.some((w) => w.includes('radial gradients')));
        const { x, y, width, height } = outlineBounds(item.path);
        const [cx, cy] = fill.center, w = Math.max(cx - x, x + width - cx), h = Math.max(cy - y, y + height - cy);
        assert.ok(Math.abs(Math.hypot(w, h) - fill.radius) < 1e-5);
        assert.equal(fill.stops[0]!.at, 0);
        assert.equal(fill.stops.at(-1)!.at, 1);
        a = { ...a, fill: { type: 'radial', center: [0, 0], radius: 1, transform: [w, 0, 0, h, cx, cy], stops: [fill.stops[0], fill.stops.at(-1)] } };
      }
    }
    // VDX has vertical two-color shadings in place of the angled ramps.
    if (legacy && (source.issue === 92270 || source.issue === 168475) && a['type'] === 'path') {
      const item = a as unknown as PathItem, fill = item.fill;
      if (fill?.type === 'linear') {
        assert.ok(warnings.some((w) => w.includes('gradient fills')));
        const { x, y, width, height } = outlineBounds(item.path), center = x + width / 2, down = source.attachment === 202896;
        const start = fill.stops[0]!.color, end = fill.stops.at(-1)!.color, middle = middles.get(toHex(start));
        assert.ok(middle);
        const colors = [start, ...middle.map(parseRgb), end], stops = colors.map((color, i) => ({ at: i / (colors.length - 1), color }));
        a = { ...a, fill: { ...fill, from: [center, down ? y : y + height], to: [center, down ? y + height : y], stops } };
      }
    }
    // tdf#76988's mirrored horizontal shading runs right to left with a
    // stop at 1%. The VDX preset runs left to right with stops at 0/50/100%.
    if (legacy && source.issue === 76988 && a['type'] === 'linear') {
      const stops = a['stops'] as readonly GradientStop[];
      if (stops.length === 3 && stops[0]!.at === 0.01 && stops[1]!.at === 0.5 && stops[2]!.at === 1) {
        assert.deepEqual(stops[0]!.color, stops[2]!.color);
        assert.ok(warnings.some((w) => w.includes('gradient fills')));
        a = { ...a, from: a['to'], to: a['from'], stops: stops.map(({ color }, i) => ({ color, at: i / 2 })) };
      }
    }
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (key === 'source') continue;
      const x = entryOf(a, key), y = entryOf(b, key);
      // Tag ids are allocated during layout. Check that repeated tags stay together.
      if (key === 'id' && path.endsWith('.tag') && typeof x === 'string' && typeof y === 'string') {
        assert.equal(tags.get(x) ?? y, y, path);
        assert.equal(reverse.get(y) ?? x, x, path);
        tags.set(x, y);
        reverse.set(y, x);
      } else if (key === 'image' && typeof x === 'string' && typeof y === 'string') assert.equal(picture(before.drawing, x), picture(after.drawing, y), path);
      else visit(x, y, path + '.' + key);
    }
  };
  visit(before.scenes, after.scenes, 'page');
}

const close = (after: readonly number[], before: readonly number[]) => after.every((n, i) => Math.abs(n - before[i]!) <= 1e-7 * Math.max(1, Math.abs(n)));
function compare(before: State, after: State): void {
  assert.equal(after.pages, before.pages);
  assert.equal(after.places.length, before.places.length);
  for (const [i, { size, shapes, ...page }] of before.places.entries()) {
    const { size: now, shapes: next, ...saved } = after.places[i]!;
    assert.deepEqual(saved, page);
    assert.ok(close(now, size), 'Size of ' + page.name);
    assert.equal(next.length, shapes.length, 'Shape count in ' + page.name);
    for (const [j, { frame, ...shape }] of shapes.entries()) {
      const { frame: position, ...copy } = next[j]!;
      assert.deepEqual(copy, shape);
      assert.ok(close(position, frame), 'Position of ' + page.name + ' / ' + shape.id);
    }
  }
}

let opened = 0, reopened = 0, failed = 0;
for (const source of selected) {
  let stage = 'input';
  try {
    const drawing = await read(await input(source));
    checkIssue(source.issue, source.attachment, drawing);
    const before = await inspect(drawing);
    if (source.counts) await checkPaste(drawing, source.counts);
    opened++;
    for (const format of ['vsdx', 'vdx'] as const) {
      stage = format;
      const warnings: string[] = [];
      const back = await read(await write(drawing, format, { onWarning: ({ message }) => warnings.push(message) }));
      checkIssue(source.issue, source.attachment, back, format === 'vdx');
      const after = await inspect(back);
      compare(before, after);
      compareScenes(before, after, format === 'vdx', source, warnings);
      if (source.counts) for (const i of source.counts.keys()) assert.deepEqual(patternsOn(back, i), patternsOn(drawing, i));
      reopened++;
    }
  } catch (error) {
    console.error(source.file, stage, error instanceof Error ? error.message.slice(0, 500) : error);
    failed++;
  }
}
console.log({ files: selected.length, opened, reopened, failed });
if (failed) process.exitCode = 1;
