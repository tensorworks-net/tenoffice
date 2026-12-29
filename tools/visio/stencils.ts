// Draws all shapes of stencils with their names, to look at: each small, as a panel shows it, and large beside.
//
//   ./dev light node tools/visio/stencils.ts [stencil…]    → ~/tenoffice/tmp/chart-stencils/<stencil>.png, all of them without names
//
//   --size 40x150    of the two, in pixels. One alone: 200
//   --stretch 2x0.6  each made so many times wider and higher on a page, to see what becomes of its corners
//   --theme <file>   with the theme of a drawing
//   --only <text>    the shapes that have this in their names
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyAll } from '../../src/core/document/op.ts';
import { paintScene } from '../../src/core/paint/canvas.ts';
import { blankDrawing } from '../../src/visio/blank.ts';
import { dropMasters, settled } from '../../src/visio/edit/index.ts';
import { read } from '../../src/visio/files.ts';
import { loadPainters, measuring, paintContents, sizeOf } from '../../src/visio/layout/index.ts';
import type { VisioDocument } from '../../src/visio/model.ts';
import { STENCILS } from '../../src/visio/stencils/index.ts';
import { canvas, fonts, paintOptions } from '../environment.ts';

const { values: { size, stretch, theme, only }, positionals } = parseArgs({ allowPositionals: true, options: { size: { type: 'string', default: '40x150' }, stretch: { type: 'string' }, theme: { type: 'string' }, only: { type: 'string', default: '' } } });
const out = join(homedir(), 'tenoffice/tmp/chart-stencils'), sizes = size.split('x').map(Number), [wider = 1, higher = 1] = (stretch ?? '1').split('x').map(Number), PAD = 14, LINE = 16, WIDE = 1500, SHARP = 1.5;
mkdirSync(out, { recursive: true });
const themed = theme ? await read(readFileSync(theme)) : undefined, look: Partial<VisioDocument> = themed ? { styles: themed.styles, ...(themed.themeParts && { themeParts: themed.themeParts }) } : {};

for (const { id, load } of STENCILS) {
  if (positionals.length && !positionals.includes(id)) continue;
  const start = performance.now(), stencil = await load(), took = performance.now() - start, masters = stencil.masters.filter(({ name }) => name.toLowerCase().includes(only.toLowerCase()));
  const environment = { fonts, ...await loadPainters(stencil) }, cell = sizes.reduce((sum, one) => sum + one + PAD, PAD), high = Math.max(...sizes) + LINE + PAD, columns = Math.max(1, Math.floor(WIDE / cell));
  const { canvas: sheet, context } = canvas(columns * cell * SHARP, Math.ceil(masters.length / columns) * high * SHARP);
  context.scale(SHARP, SHARP);
  for (const [i, master] of masters.entries()) {
    // On a page if anything is to be other than in the stencil itself
    const natural = sizeOf(stencil, master);
    let drawing = stencil, contents: VisioDocument['pages'][number] | VisioDocument['masters'][number] = master;
    if (stretch || theme) {
      const blank = { ...blankDrawing({ width: natural.width * wider, height: natural.height * higher }), ...look }, made = dropMasters(blank, ['pages', 0], [{ master: master.id, in: stencil, at: [natural.width * wider / 2, natural.height * higher / 2], width: natural.width * wider, height: natural.height * higher }]);
      drawing = applyAll(blank, settled(blank, made, measuring(environment)).ops);
      contents = drawing.pages[0]!;
    }
    const page = sizeOf(drawing, contents), scene = paintContents(drawing, contents, environment);
    let x = (i % columns) * cell + PAD;
    const y = Math.floor(i / columns) * high + PAD;
    for (const room of sizes) {
      const scale = Math.min(room / page.width, room / page.height, room > 60 ? 2 : 1);
      context.save();
      context.translate(x + (room - page.width * scale) / 2, y + (Math.max(...sizes) - page.height * scale) / 2);
      context.scale(scale, scale);
      paintScene(context, scene, paintOptions);
      context.restore();
      x += room + PAD;
    }
    const letters = sheet.getContext('2d');
    letters.save();
    letters.fillStyle = '#555';
    letters.font = '11px Carlito';
    letters.fillText(master.name, (i % columns) * cell + PAD, y + Math.max(...sizes) + LINE - 2);
    letters.restore();
  }
  writeFileSync(join(out, `${id}.png`), sheet.toBuffer('image/png'));
  console.log(`${id}: ${masters.length} shapes, made in ${took.toFixed()} ms`);
}
