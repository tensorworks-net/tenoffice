import { sample } from '../tools/compare/sample.ts';
import { layOut, picturesOf } from '../tools/compare/ours.ts';
import { likeness, strangeness } from '../tools/compare/pictures.ts';
import { LAB } from '../tools/corpus/source.ts';
import { APPS, readDocument } from '../tools/documents.ts';
import { canvas, paintOptions } from '../tools/environment.ts';
import { paintScene } from '../src/core/paint/canvas.ts';
import { paintScene as paintOld } from '../src/core/tmp-paint-old/canvas.ts';
const rows: { path: string; alike: number; strange: number; first: number; again: number; old: number }[] = [], until = Date.now() + 80_000;
for (const app of APPS.toReversed()) for (const document of await sample(app, 25)) {
  if (Date.now() > until) break;
  try {
    const opened = await readDocument({ ...document, path: `${LAB}/corpus/${document.path}` } as never), [page] = await layOut(opened, 1), images = await picturesOf(opened, [page!]);
    const show = (paint: typeof paintScene) => { const { context } = canvas(Math.ceil(page!.width * 1.5), Math.ceil(page!.height * 1.5)); context.scale(1.5, 1.5); const start = performance.now(); paint(context, page!.scene, { ...paintOptions, images } as never); const { width, height, data } = context.getImageData(0, 0, context.canvas.width, context.canvas.height); return { pixels: { width, height, data }, time: performance.now() - start }; };
    const old = show(paintOld as never), first = show(paintScene), again = show(paintScene);
    rows.push({ path: document.path, alike: Math.min(likeness(old.pixels, first.pixels), likeness(first.pixels, again.pixels)), strange: strangeness(old.pixels, first.pixels), first: first.time, again: again.time, old: old.time });
  } catch { /* others look after those */ }
}
console.log(rows.length, 'exactly alike', rows.filter(({ alike }) => alike === 1).length);
for (const row of rows.toSorted((a, b) => a.alike - b.alike).slice(0, 12)) console.log(row.alike.toFixed(4), row.strange.toFixed(3), row.path);
const sum = (key: 'first' | 'again' | 'old') => rows.reduce((all, row) => all + row[key], 0).toFixed(0);
console.log('ms in all: old', sum('old'), 'first', sum('first'), 'again', sum('again'));
for (const row of rows.toSorted((a, b) => b.old - a.old).slice(0, 8)) console.log(row.old.toFixed(0), row.first.toFixed(0), row.again.toFixed(0), row.path);
