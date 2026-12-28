// Whatever strangers send: what `fits` lets through is laid out, hit, put right and written without an error, and soon.
import { expect, test } from 'vitest';
import { dice, seedIds } from '../../../test/dice.ts';
import { Places, strangeOp } from '../../../test/strange.ts';
import { applyAll } from '../../core/document/op.ts';
import { Editor } from '../../core/edit/index.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { read, write } from '../files.ts';
import { hitTest, loadPainters, measuring, pages } from '../layout/index.ts';
import type { VisioDocument } from '../model.ts';
import { editDrawing, moveShapes, repair, selectShapes, settled, validate } from './index.ts';
import { randomDrawing, randomEdit } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 3), FIRST = Number(process.env['SEED'] ?? 1), fonts = fixedFonts();

test(`${RUNS} drawings that strangers have been at`, async () => {
  let refused = 0, taken = 0;
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), restore = seedIds(roll);
    try {
      const honest = editDrawing(randomDrawing(roll), { client: 1 }), start = honest.document;
      for (let i = 0; i < 12; i++) { const made = randomEdit(honest.document, roll); if (made) honest.apply(made.edit.ops); }
      const done: string[] = [];
      for (let who = 2; who < 14; who++) {
        const stranger = new Editor<VisioDocument>(start, { client: who }), before = honest.version;
        stranger.merge(honest.changes());
        const op = strangeOp(new Places(stranger.document), roll);
        try { stranger.apply([op]); } catch { continue; } // nobody would take that
        if (honest.merge(stranger.changes(before)).length) { refused++; continue; }
        taken++;
        done.push(JSON.stringify(op).slice(0, 400));
      }
      try {
        for (const drawing of [honest.document, applyAll(honest.document, repair(honest.document))]) {
          const environment = { fonts, ...await loadPainters(drawing) }, began = performance.now();
          [...pages(drawing, environment)];
          hitTest(drawing, ['pages', 0], 100, 100, environment);
          await read(await write(drawing));
          if (drawing.pages[0]?.shapes.length) settled(drawing, moveShapes(drawing, selectShapes(['pages', 0, 'shapes', 0]), [5, 5]), measuring(environment));
          if (performance.now() - began > 20_000) throw new Error('It took too long');
        }
        const wrong = [...validate(applyAll(honest.document, repair(honest.document)))];
        if (wrong.length) throw new Error(`not repaired: ${wrong[0]}`);
      } catch (error) { throw new Error(`seed ${seed}\n${done.join('\n')}`, { cause: error }); }
    } finally { restore(); }
  }
  // Or this is a test of nothing.
  expect([refused, taken].every((count) => count >= RUNS)).toBe(true);
}, 600_000);
