// LibreOffice's public Visio bug attachments, pinned in interop/visio.tsv. Downloads are opt-in.
// node test/visio.corpus.ts [--fetch] [--root directory] [--only tdf165700]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyAll } from '../src/core/document/op.ts';
import { fixedFonts } from '../src/core/fonts/fixed-fonts.ts';
import { readBmp } from '../src/core/image/dib.ts';
import type { Scene } from '../src/core/paint/scene.ts';
import { holdOf, moveShapes, selectShapes, settled } from '../src/visio/edit/index.ts';
import { read, write } from '../src/visio/files.ts';
import { fillOf } from '../src/visio/layout/fills.ts';
import { pages } from '../src/visio/layout/index.ts';
import type { VisioDocument } from '../src/visio/model.ts';
import { sizeOf } from '../src/visio/resolve/pages.ts';
import { textIn } from '../src/visio/resolve/shape-functions.ts';
import { pageSheets } from '../src/visio/resolve/sheets.ts';
import { paragraphProps } from '../src/visio/resolve/text.ts';
import { placement } from '../src/visio/resolve/transform.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { root = join(LAB, 'cache/visio'), only, fetch: download } } = parseArgs({ options: {
  root: { type: 'string' }, only: { type: 'string' }, fetch: { type: 'boolean' },
} });
const sources = readFileSync(new URL('./interop/visio.tsv', import.meta.url), 'utf8').trimEnd().split(/\r?\n/).map((line) => {
  const parsed = /^([a-f0-9]{64})\t(tdf(\d+)-(\d+)\.v[a-z]+)$/.exec(line);
  assert.ok(parsed, line);
  return { hash: parsed[1]!, file: parsed[2]!, issue: Number(parsed[3]), attachment: Number(parsed[4]) };
});
assert.equal(new Set(sources.map(({ attachment }) => attachment)).size, 44);
const selected = sources.filter(({ file }) => !only || file.includes(only));
assert.ok(selected.length, 'No matching Visio files');
const digest = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

async function input({ hash, file, attachment }: typeof sources[number]): Promise<Uint8Array> {
  const path = join(root, file);
  if (!existsSync(path) && download) {
    const url = 'https://bugs.documentfoundation.org/attachment.cgi?id=' + attachment;
    const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
    assert.ok(response.ok, url + ' ' + response.status);
    const bytes = new Uint8Array(await response.arrayBuffer());
    assert.equal(digest(bytes), hash, 'Changed attachment ' + url);
    mkdirSync(root, { recursive: true });
    writeFileSync(path, bytes, { flag: 'wx' });
    return bytes;
  }
  const bytes = readFileSync(path);
  assert.equal(digest(bytes), hash, 'Changed fixture ' + path);
  return bytes;
}

const environment = { fonts: fixedFonts() };
function checkScene(items: Scene): void {
  for (const item of items) {
    if (item.type === 'group') {
      assert.ok(!item.transform || item.transform.every(Number.isFinite), 'Invalid transform');
      checkScene(item.items);
    } else if (item.type === 'path') {
      for (const segment of item.path) for (let i = 1; i < segment.length; i++) assert.ok(Number.isFinite(segment[i]), 'Invalid ' + segment[0] + ' coordinate');
    } else if (item.type === 'text') {
      assert.ok([item.x, item.y, item.width].every(Number.isFinite), 'Invalid text placement');
    }
  }
}

// Check specific symptoms of the original reports on import and again after each save.
function checkIssue(issue: number, attachment: number, drawing: VisioDocument): void {
  const page = drawing.pages[0]!, sheets = pageSheets(drawing, page), first = sheets.shapes[0];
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
  }
}

// VDX stores bitmaps without their file header. Compare the decoded pixels, including files with a
// pixel offset inside the color masks (tdf#146684), and the actual bytes for other picture formats.
const pictures = new WeakMap<Uint8Array, string>();
function picture(drawing: VisioDocument, id?: string): string | undefined {
  if (!id) return;
  const media = drawing.media[id];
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

function inspect(drawing: VisioDocument) {
  const visible = [...pages(drawing, environment)];
  assert.equal(visible.length, drawing.pages.filter(({ background }) => !background).length);
  for (const page of visible) checkScene(page.scene);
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
  return { visible: visible.length, pages: drawing.pages.length, places };
}

const close = (after: readonly number[], before: readonly number[]) => after.every((n, i) => Math.abs(n - before[i]!) <= 1e-7 * Math.max(1, Math.abs(n)));
function compare(before: ReturnType<typeof inspect>, after: ReturnType<typeof inspect>): void {
  assert.equal(after.pages, before.pages);
  assert.equal(after.visible, before.visible);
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
    const before = inspect(drawing);
    opened++;
    for (const format of ['vsdx', 'vdx'] as const) {
      stage = format;
      const back = await read(await write(drawing, format));
      checkIssue(source.issue, source.attachment, back);
      compare(before, inspect(back));
      reopened++;
    }
  } catch (error) {
    console.error(source.file, stage, error instanceof Error ? error.message.slice(0, 500) : error);
    failed++;
  }
}
console.log({ files: selected.length, opened, reopened, failed });
if (failed) process.exitCode = 1;
