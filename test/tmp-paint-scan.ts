// Which first slides have effects, gradients and patterns, and whether the groups stay the same objects when a letter is typed.
import { sample } from '../tools/compare/sample.ts';
import { readDocument } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';
import { fonts } from '../tools/environment.ts';
import { paintSlide, loadPainters } from '../src/slides/layout/index.ts';
import type { Presentation } from '../src/slides/index.ts';
const failures: string[] = [];
const rows: { path: string; effects: number; paints: number; patterns: number; masks: number; images: number }[] = [];
for (const document of await sample('slides', 90, ['pptx', 'ppt', 'potx'])) {
  try {
    const { document: opened } = await readDocument({ ...document, path: `${LAB}/corpus/${document.path}` }) as unknown as { document: Presentation };
    const environment = { fonts, ...await loadPainters(opened) } as never;
    const scene = paintSlide(opened, opened.slides[0]!, environment);
    const row = { path: document.path, effects: 0, paints: 0, patterns: 0, masks: 0, images: 0 };
    const walk = (items: readonly any[]): void => { for (const item of items) { if (item.effects?.length || item.opacity < 1 || item.blend) row.effects++; for (const paint of [item.fill, item.stroke?.paint]) { if (paint?.type === 'pattern') row.patterns++; else if (paint && paint.type !== 'solid') row.paints++; } if (item.type === 'image') row.images++; if (item.items) walk(item.items); } };
    walk(scene); rows.push(row);
  } catch (error) { failures.push(String(error).slice(0, 120)); }
}
for (const key of ['effects', 'paints', 'patterns', 'images'] as const) { console.log(key); for (const row of rows.toSorted((a, b) => b[key] - a[key]).slice(0, 7)) console.log('  ', JSON.stringify(row)); }
console.log(rows.length, failures.length, failures.slice(0, 3));
