// Documents with drawings of many parts, and how long they take to open, to lay out and to paint:
// `./dev long node tools/drawing/slowest.ts [part of a path] [--least 400] [--every 1] [--most 10] [--app word]`. Of those with
// so many things to paint on one page or sheet, the slowest of each application, by the page that takes longest. In processor
// time, for the servers are never idle; pictures are not decoded. slowest.browser.ts opens some of them in Chromium.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { paintScene } from '../../src/core/paint/canvas.ts';
import type { Scene } from '../../src/core/paint/scene.ts';
import { LAB } from '../corpus/source.ts';
import { APPS, corpus, openDocument, pagesOf } from '../documents.ts';
import { canvas, fontsOf, paintOptions } from '../environment.ts';

const { values: { least, every, most, app: only }, positionals: [wanted = ''] } = parseArgs({ allowPositionals: true, options: {
  least: { type: 'string', default: '400' }, every: { type: 'string', default: '1' }, most: { type: 'string', default: '10' }, app: { type: 'string' },
} });
const LARGEST = 4e7, MOST_PAGES = 400;

const DRAWINGS: ReadonlySet<unknown> = new Set(['shape', 'picture', 'group', 'ink', 'object', 'chart', 'diagram']);
// How many drawings there are, each with those in it, and how many commands their own outlines have.
function countOf(value: unknown): { drawings: number; commands: number } {
  const count = { drawings: 0, commands: 0 }, seen = new Set<object>(), left: unknown[] = [value];
  while (left.length) {
    const one = left.pop();
    if (typeof one !== 'object' || one === null || ArrayBuffer.isView(one) || seen.has(one)) continue;
    seen.add(one);
    if (Array.isArray(one)) { for (const each of one) left.push(each); continue; }
    const { type, commands } = one as Record<string, unknown>;
    if (DRAWINGS.has(type)) count.drawings++;
    if (Array.isArray(commands)) { count.commands += commands.length; continue; }
    for (const key in one) if (key !== 'media' && key !== 'cells') left.push((one as Record<string, unknown>)[key]);
  }
  return count;
}
const itemsIn = (scene: Scene): number => scene.reduce((sum, item) => sum + (item.type === 'group' ? itemsIn(item.items) : 1), 0);

async function timed<T>(work: () => T | Promise<T>): Promise<readonly [T, number]> {
  const start = process.cpuUsage(), result = await work(), { user, system } = process.cpuUsage(start);
  return [result, (user + system) / 1000];
}

interface Taken { readonly app: string; readonly path: string; readonly drawings: number; readonly commands: number; readonly pages: number; readonly open: number; readonly layout: number; readonly paint: number; readonly items: number; readonly fullest: number }
const all: Taken[] = [];
let files = 0, isStopped = false;
process.on('SIGTERM', () => { isStopped = true; });

for (const { path } of (await corpus()).filter(({ path: name, app }) => name.includes(wanted) && APPS.includes(app as never) && (!only || app === only)).filter((_, i) => i % Number(every) === 0)) {
  if (isStopped) break;
  try {
    const data = new Uint8Array(await readFile(join(LAB, 'corpus', path)));
    if (data.length > LARGEST) continue;
    const [opened, open] = await timed(() => openDocument(data, path)), { drawings, commands } = countOf(opened.document);
    files++;
    if (drawings < Number(least) && commands < 20 * Number(least)) continue;
    // Slides are laid out one by one; documents before the first page is there.
    const [iterator, before] = await timed(async () => (await pagesOf(opened, { fonts: fontsOf(opened.document) }))[Symbol.iterator]());
    let paint = 0, items = 0, layout = 0, pages = 0, fullest = 0;
    for (; pages < MOST_PAGES && !isStopped; pages++) {
      const [{ done, value: page }, time] = await timed(() => iterator.next());
      if (done) break;
      const count = itemsIn(page.scene);
      layout = Math.max(layout, time + (pages ? 0 : before));
      if (count < items / 2) continue;
      paint = Math.max(paint, (await timed(() => paintScene(canvas(page.width, page.height).context, page.scene, paintOptions)))[1]);
      if (count > items) [items, fullest] = [count, pages + 1];
    }
    if (items < Number(least)) continue;
    all.push({ app: opened.app, path, drawings, commands, pages, open, layout, paint, items, fullest });
    console.error(JSON.stringify(all.at(-1)));
  } catch { /* the other scripts say what cannot be read */ }
}

console.log(`${files} files, ${all.length} with at least ${least} things on a page`);
for (const app of APPS) for (const part of ['open', 'layout', 'paint'] as const) {
  console.log(`\n${app}, ${part}`);
  for (const one of all.filter((each) => each.app === app).sort((a, b) => b[part] - a[part]).slice(0, Number(most))) {
    console.log(`  ${Math.round(one[part])} ms  ${one.path}: ${one.drawings} drawings, ${one.commands} commands of outlines, ${one.items} items on page ${one.fullest} of ${one.pages}`);
  }
}
