// Shows every sheet of the corpus as a window would, scrolls a little, asks what is where, and prints it. Tells what
// fails, what has no place, and what takes long, in processor time.
// Run: node test/sheets-rendering.corpus.ts [part of a path] [--sample 300] [--part 1/4] [--names]
import { basename } from 'node:path';
import { cellRect, geometryOf, measureRows, paintDrawings, drawingsIn, loadPainters, prepare, sheetHit, SheetTiles, toWindow, tooltipOf, windowOf, pages, type SheetEnvironment } from '../src/sheets/layout/index.ts';
import type { Workbook } from '../src/sheets/model.ts';
import { corpus, findDocuments, NotThere, readDocument } from '../tools/documents.ts';
import { fonts } from '../tools/environment.ts';

const SIZE = { width: 1440, height: 810 }, MOST_SHEETS = 12, MOST_PAGES = 40;
const [, , ...rest] = process.argv;
const option = (name: string): string | undefined => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
const name = rest[0]?.startsWith('--') ? '' : rest[0] ?? '', sample = Number(option('--sample') ?? 300);
const [part = 1, parts = 1] = (option('--part') ?? '1/1').split('/').map(Number);

const processor = (): number => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
const placeOf = (value: unknown, path = ''): string | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) < 1e9 ? undefined : `${path} is ${value}`;
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return undefined;
  for (const [key, inner] of Object.entries(value)) {
    if (key === 'source') continue; // what an item was painted from, with the values of charts
    const found = placeOf(inner, /^\d+$/.test(key) ? path : `${path}.${key}`);
    if (found) return found;
  }
  return undefined;
};

const problems = new Map<string, string[]>(), times: { readonly what: string; readonly path: string; readonly ms: number }[] = [];
const problem = (what: string, where: string): void => { problems.set(what, [...(problems.get(what) ?? []), where]); };
const timed = <T>(what: string, path: string, work: () => T): T => {
  const start = processor(), result = work();
  times.push({ what, path, ms: processor() - start });
  return result;
};

function show(workbook: Workbook, path: string, environment: SheetEnvironment): void {
  for (const [index, sheet] of workbook.sheets.entries()) {
    if (index >= MOST_SHEETS || (sheet.type ?? 'worksheet') !== 'worksheet') continue;
    const where = `${path} ${sheet.name}`, tiles = new SheetTiles(), last = sheet.grid.used?.bottom ?? 0;
    for (const [what, scroll] of [['first screen', { row: 0, column: 0 }], ['next screen', { row: 30, column: 0 }], ['last screen', { row: Math.max(0, last - 10), column: 0 }]] as const) {
      const scene = timed(what, where, () => {
        const window = windowOf(workbook, index, scroll, SIZE, environment), { geometry } = window;
        return window.panes.flatMap(({ cells, rect }) => [
          ...tiles.tiles(workbook, index, cells, geometry, environment).flatMap((tile) => tile.scene),
          ...paintDrawings(workbook, index, drawingsIn(sheet, geometry, { x: 0, y: geometry.rows.start(cells.top), width: rect.width, height: rect.height }), geometry, environment),
        ]);
      });
      const wrong = placeOf(scene);
      if (wrong) problem(`no place: ${wrong}`, where);
    }
    // In the middle of a cell that shows is that cell, or something that lies over it.
    const window = windowOf(workbook, index, { row: 0, column: 0 }, SIZE, environment), { geometry } = window;
    const pane = window.panes.at(-1)!, { cells } = pane;
    for (const [row, column] of [[cells.top, cells.left], [cells.top + 3, cells.left + 1], [Math.max(cells.top, cells.bottom - 2), cells.left]] as const) {
      if (!geometry.rows.size(row) || !geometry.columns.size(column)) continue;
      const { x, y, width, height } = cellRect(geometry, row, column);
      const [px, py] = toWindow(pane, window.zoom, x + width / 2, y + height / 2);
      if (px >= pane.rect.x + pane.rect.width || py >= pane.rect.y + pane.rect.height || width > SIZE.width) continue;
      const hit = sheetHit(workbook, index, window, px, py, environment);
      if (!hit || (hit.type === 'cell' && (hit.row > row || hit.column > column))) problem('another cell than the one that is there', `${where} ${row},${column}: ${JSON.stringify(hit)?.slice(0, 80)}`);
      tooltipOf(workbook, index, hit);
    }
    const { rows } = geometryOf(workbook, sheet, fonts);
    measureRows(workbook, index, geometry, 0, Math.min(last, 200), environment);
    for (const row of [0, 7, 40, last]) if (rows.size(row) > 0 && rows.at(rows.start(row) + rows.size(row) / 2) !== row) problem('a row that is not found where it is', `${where} ${row}`);
  }
}

const all = name ? await findDocuments(name) : (await corpus()).flatMap(({ path, app }) => (app === 'sheets' ? [path] : []));
const step = name ? 1 : Math.max(1, all.length / sample);
const chosen = Array.from({ length: Math.min(all.length, name ? all.length : sample) }, (_, i) => all[Math.floor(i * step)]!).filter((_, i) => i % parts === part - 1);
let opened = 0, printed = 0, unreadable = 0;
for (const item of chosen) {
  const file = typeof item === 'string' ? (await findDocuments(item))[0]! : item, path = file.path.split('/corpus/').at(-1)!;
  if (process.argv.includes('--names')) console.error(path); // to see which one does not come to an end
  let document;
  try {
    const read = await readDocument(file);
    if (read.app !== 'sheets') continue;
    document = read.document as Workbook;
  } catch (error) {
    if (error instanceof NotThere) unreadable++;
    else problem('cannot be read', path);
    continue;
  }
  opened++;
  try {
    const start = processor(), environment = await prepare(document, { fonts, ...await loadPainters(document) });
    times.push({ what: 'calculating', path, ms: processor() - start });
    show(document, path, environment);
    timed('printing', path, () => {
      let count = 0;
      for (const { scene, width, height } of pages(document as Workbook, environment)) {
        const wrong = placeOf([scene, width, height]);
        if (wrong) problem(`no place on paper: ${wrong}`, path);
        printed++;
        if (++count >= MOST_PAGES) break;
      }
    });
  } catch (error) {
    const { message, stack = '' } = error as Error;
    problem(`${message.slice(0, 120)}  ${/at .*\/src\/(.*?)\)?\n/.exec(stack)?.[1] ?? ''}`, path);
  }
}

console.log(`${opened} of ${chosen.length} documents opened (${unreadable} of formats without a reader), ${printed} pages printed`);
for (const what of new Set(times.map(({ what }) => what))) {
  const own = times.filter((time) => time.what === what).sort((a, b) => a.ms - b.ms);
  const at = (part: number): string => (own[Math.floor((own.length - 1) * part)]?.ms ?? 0).toFixed(1);
  console.log(`${what.padEnd(14)} median ${at(0.5)} ms, 95% within ${at(0.95)} ms, most ${own.slice(-3).reverse().map(({ ms, path }) => `${ms.toFixed(0)} ${path.split(' ').map((part) => basename(part)).join(' ')}`).join(' · ')}`);
}
for (const [what, where] of [...problems].sort(([, a], [, b]) => b.length - a.length)) console.log(`${String(where.length).padStart(5)} × ${what}\n        ${where.slice(0, 3).join('\n        ')}`);
