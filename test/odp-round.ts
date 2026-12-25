// Temporary: writes some presentations and says what differs when they are read again.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { LAB } from '../tools/corpus/source.ts';
import { corpus } from '../tools/documents.ts';
import * as formats from '../src/slides/odp/index.ts';
import { differences } from './differences.ts';
import type { Drawing } from '../src/core/drawing/model.ts';
import { cascadeCharacter, cascadeParagraph } from '../src/core/drawing/paint/paragraphs.ts';
import { PLAIN, PLAIN_PARAGRAPH } from '../src/core/odf/plain.ts';
import { plainLook } from '../src/core/odf/resolve.ts';
import { isParagraph } from '../src/core/text/text.ts';
import type { Presentation } from '../src/slides/model.ts';
import { sheetAt, stylesOf } from '../src/slides/resolve/index.ts';

// Documents with what text really looks like in place of where that comes from.
const list = (document: Presentation, path: (string | number)[], shapes: readonly Drawing[]): readonly unknown[] => shapes.map((shape) => {
  if (shape.type === 'group') return { ...shape, children: list(document, path, shape.children) };
  if (shape.type !== 'shape') return shape;
  const { text, listStyle: _, ...rest } = shape, sheet = sheetAt(document, path);
  if (!text?.blocks.some((block) => isParagraph(block) && block.content.length) || !sheet) return rest;
  const styles = [{ base: { character: { ...PLAIN, size: 18, color: { theme: 'tx1' } as const }, paragraph: { ...PLAIN_PARAGRAPH, bullet: { type: 'none' } as const } }, levels: [] }, ...stylesOf(shape, sheet, plainLook(shape, sheet.theme).text)];
  return { ...rest, text: text.blocks.map((block) => {
    if (!isParagraph(block)) return block;
    const level = block.props.level ?? 0, own = cascadeCharacter(styles, level);
    return { ...cascadeParagraph(styles, level, block.props), content: block.content.map((run) => ({ ...run, props: { ...own, ...run.props, font: { ...own.font, ...run.props.font } } })) };
  }) };
});
const effective = (document: Presentation): unknown => ({
  ...document, slides: document.slides.map((slide, i) => ({ ...slide, shapes: list(document, ['slides', i], slide.shapes), ...(slide.notes && { notes: { ...slide.notes, shapes: list(document, ['slides', i, 'notes'], slide.notes.shapes) } }) })),
  masters: Object.fromEntries(Object.entries(document.masters).map(([id, master]) => [id, { ...master, shapes: list(document, ['masters', id], master.shapes) }])),
  ...(document.notesMaster && { notesMaster: { ...document.notesMaster, shapes: list(document, ['notesMaster'], document.notesMaster.shapes) } }),
});

const [dir = 'x', every = '40', from = '0', most = '12', name = ''] = process.argv.slice(2);
for (const one of [dir, `${dir}-from`]) mkdirSync(one, { recursive: true });
const all = (await corpus()).filter(({ format, path }) => /^(odp|otp|fodp)$/.test(format) && path.includes(name)), files = all.filter((_, i) => i % Number(every) === Number(from) % Number(every));
const places = new Map<string, { readonly files: Set<string>; readonly count: number; readonly values: string }>();
for (const { path, format } of files) {
  const started = performance.now(), own = formats[format as 'odp'];
  try {
    const data = new Uint8Array(readFileSync(join(LAB, 'corpus', path))), document = await own.read!(data), written = await own.write!(document);
    writeFileSync(join(dir, basename(path)), written);
    writeFileSync(join(`${dir}-from`, basename(path)), data);
    const found = [...differences(effective(document), effective(await own.read!(written)))].filter(([place]) => place !== '.properties.application');
    console.log(`${found.length ? 'DIFFERS' : 'ok'} ${path} ${Math.round(performance.now() - started)} ms ${found.length || ''}`);
    if (process.env['ALL']) for (const [place, values] of found) console.log(place, values.slice(0, 3000));
    for (const [place, values] of found) {
      const known = places.get(place) ?? { files: new Set(), count: 0, values: `${basename(path)}: ${values}` };
      places.set(place, { ...known, files: known.files.add(path), count: known.count + 1 });
    }
  } catch (error) {
    console.log(`FAILED ${path} ${(error as Error).name === 'DocumentError' ? (error as Error).message : (error as Error).stack?.split('\n').slice(0, 4).join(' ')}`);
  }
}
for (const [place, { files: { size }, count, values }] of [...places].sort((a, b) => b[1].files.size - a[1].files.size).slice(0, Number(most))) console.log(`${size}/${count}`, place, '|', values.slice(0, 330));
