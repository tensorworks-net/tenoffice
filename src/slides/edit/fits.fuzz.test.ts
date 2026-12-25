// Whatever strangers send: what `fits` lets through is laid out, played, put right and written without an error, and soon.
import { expect, test } from 'vitest';
import { dice } from '../../../test/dice.ts';
import { troubleWith } from '../../../test/slides-bear.ts';
import { Places, strangeOp } from '../../../test/strange.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { Editor } from '../../core/edit/index.ts';
import type { Presentation } from '../model.ts';
import { editPresentation } from './index.ts';
import { randomEdit, randomPresentation, seedIds } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 2), FIRST = Number(process.env['SEED'] ?? 1), fonts = fixedFonts();

test(`${RUNS} presentations that strangers have been at`, async () => {
  let refused = 0, taken = 0;
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), restore = seedIds(roll);
    try {
      const honest = editPresentation(randomPresentation(roll), { client: 1 }), start = honest.document;
      for (let i = 0; i < 12; i++) { const made = randomEdit(honest.document, roll); if (made) honest.apply(made.edit.ops); }
      const done: string[] = [];
      for (let who = 2; who < 14; who++) {
        const stranger = new Editor<Presentation>(start, { client: who }), before = honest.version;
        stranger.merge(honest.changes());
        const op = strangeOp(new Places(stranger.document), roll);
        try { stranger.apply([op]); } catch { continue; } // nobody would take that
        const met = honest.merge(stranger.changes(before)).length;
        if (met) { refused++; continue; }
        taken++;
        done.push(JSON.stringify(op).slice(0, 400));
      }
      const trouble = await troubleWith(honest.document, fonts, 2);
      if (trouble) throw new Error(`seed ${seed}: ${trouble}\n${done.join('\n')}`);
    } finally { restore(); }
  }
  // Or this is a test of nothing.
  expect([refused, taken].every((count) => count >= RUNS)).toBe(true);
}, 600_000);
