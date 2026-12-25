// Whatever strangers send: what `fits` lets through is laid out, painted, put right and written without an error, and soon.
import { expect, test } from 'vitest';
import { dice, pick } from '../../../test/dice.ts';
import { Places, strangeOp } from '../../../test/strange.ts';
import { troubleWith } from '../../../test/word-bear.ts';
import { newChart } from '../../core/chart/edit/index.ts';
import { Editor } from '../../core/edit/index.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import type { TextSelection } from '../../core/text/edit/index.ts';
import type { WordDocument } from '../model.ts';
import { insertDrawing, insertShape } from './drawings.ts';
import { COMMANDS, STARTS } from './fuzzing.ts';
import { editDocument, select } from './index.ts';

// FUZZ says how many, SEED where to begin: that of a failure, with FUZZ=1, is only that one again.
const RUNS = Number(process.env['FUZZ'] ?? 6), FIRST = Number(process.env['SEED'] ?? 1), fonts = fixedFonts();
const CHART = newChart('column');
const SEEN = {
  chart: (document: WordDocument, selection: TextSelection) => insertDrawing(document, selection, { type: 'chart', chart: CHART, frame: { x: 0, y: 0, width: 200, height: 100 } }),
  shape: (document: WordDocument, selection: TextSelection) => insertShape(document, selection, 'star5', { width: 30, height: 30 }, {}),
  ...Object.fromEntries(['textBox', 'picture', 'equation', 'table', 'note', 'comment', 'header', 'watermark', 'cover', 'control', 'field', 'list', 'section'].map((name) => [name, COMMANDS[name]!])),
};

test(`${RUNS} documents that strangers have been at`, async () => {
  const troubles: string[] = [];
  let refused = 0, taken = 0;
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), honest = editDocument(pick(roll, STARTS)(), { client: 1 }), start = honest.document;
    let selection: TextSelection = select(['body'], 0);
    for (let i = 0; i < 12; i++) {
      const edit = pick(roll, Object.values(i % 2 ? COMMANDS : SEEN))(honest.document, selection, roll);
      honest.apply(edit.ops);
      ({ selection } = edit);
    }
    const done: string[] = [];
    for (let who = 2; who < 14; who++) {
      const stranger = new Editor<WordDocument>(start, { client: who }), before = honest.version;
      stranger.merge(honest.changes());
      const op = strangeOp(new Places(stranger.document), roll);
      try { stranger.apply([op]); } catch { continue; } // nobody would take that
      if (honest.merge(stranger.changes(before)).length) { refused++; continue; }
      taken++;
      done.push(JSON.stringify(op).slice(0, 400));
    }
    const trouble = await troubleWith(honest.document, fonts);
    if (trouble) troubles.push(`seed ${seed}: ${trouble}\n${done.join('\n')}`);
  }
  expect(troubles.join('\n\n')).toBe('');
  // Or this is a test of nothing.
  expect([refused, taken].every((count) => count > RUNS)).toBe(true);
}, 30_000 + 3000 * RUNS);
