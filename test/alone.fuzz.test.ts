// Whoever edits alone has another editor than those who edit together (core/edit/alone.ts), and nobody may notice: any command
// in any document of the three, undone and done again, comes to the same document and the same selection.
import { afterEach, expect, test } from 'vitest';
import { applyAll, type Op } from '../src/core/document/op.ts';
import { OFFICE_THEME } from '../src/core/drawing/office-theme.ts';
import type { Editing } from '../src/core/edit/editing.ts';
import { caret } from '../src/core/text/edit/index.ts';
import { random, sheet, workbook } from '../src/sheets/edit/testing.ts';
import { anyCommand, isLarge } from '../src/sheets/edit/trying.ts';
import { editWorkbook, editWorkbookAlone, type SheetSelection } from '../src/sheets/edit/index.ts';
import { editPresentation, editPresentationAlone } from '../src/slides/edit/index.ts';
import { randomEdit, randomPresentation, seedIds } from '../src/slides/edit/testing.ts';
import { COMMANDS, STARTS } from '../src/word/edit/fuzzing.ts';
import { editDocument, editDocumentAlone, type TextSelection } from '../src/word/edit/index.ts';
import { dice, pick, type Dice } from './dice.ts';

const RUNS = Number(process.env['FUZZ'] ?? 5), FIRST = Number(process.env['SEED'] ?? 1);
let restore = (): void => {};
afterEach(() => restore());

interface Made { readonly ops: readonly Op[]; readonly selection?: unknown }

function compare<D>(label: string, roll: Dice, others: Editing<D, unknown>, alone: Editing<D, unknown>, make: (document: D, selection: unknown) => Made | undefined): void {
  const start = alone.document, both = [others, alone];
  let followed = start, kept: unknown[] = [];
  alone.on(({ ops }) => { followed = applyAll(followed, ops); });
  for (let step = 0; step < 30; step++) {
    const what = roll(6), made = what > 1 ? make(others.document, others.selection) : undefined;
    for (const editor of both) {
      if (what === 0) editor.undo();
      else if (what === 1) editor.redo();
      else if (made) editor.apply(made.ops, { ...(made.selection !== undefined && { selection: made.selection }), ...(what === 5 && { join: 'x' }) });
    }
    const state = ({ document, selection, canUndo, canRedo }: Editing<D, unknown>) => ({ document, selection, canUndo, canRedo });
    expect(state(alone), `${label}, step ${step}`).toEqual(state(others));
    expect(followed, `${label}, step ${step}, followed`).toEqual(alone.document);
    if (step % 5 === 0) kept = both.map((editor) => editor.keep(editor.selection));
    if (step % 5 === 3) expect(alone.restore(kept[1]) === undefined, `${label}, step ${step}, kept`).toBe(others.restore(kept[0]) === undefined);
  }
  while (alone.canUndo) alone.undo();
  const bare = (document: D): object => ({ ...document, media: undefined }); // files stay
  expect(bare(alone.document), `${label}, undone`).toEqual(bare(start));
}

test(`${RUNS} documents`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), document = pick(roll, STARTS)(), home = caret(['body'], 0);
    compare(`seed ${seed}`, roll, editDocument<unknown>(document, { client: 1 }), editDocumentAlone<unknown>(document), (now, selection) =>
      COMMANDS[pick(roll, Object.keys(COMMANDS))]!(now, (selection as TextSelection | undefined) ?? home, roll));
  }
}, 60_000 + 1000 * RUNS);

test(`${RUNS} workbooks`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = random(seed), book = workbook([
      sheet('S', { A1: 'x', B2: 2, C3: '=SUM(A1:B2)+T!A1', D5: '=C3' }, { merges: ['E1:F2'], conditions: [{ ranges: 'B2:B5', priority: 1, rule: { type: 'duplicates' } }] }),
      sheet('T', { A1: 1, B2: '=S!B2' }),
    ], { theme: OFFICE_THEME });
    compare(`seed ${seed}`, roll, editWorkbook<unknown>(book, { client: 1 }), editWorkbookAlone<unknown>(book), (now) => {
      const { result } = anyCommand(now, roll);
      return isLarge(applyAll(now, result.ops)) ? undefined : { ops: result.ops, selection: result.selection as SheetSelection | undefined };
    });
  }
}, 60_000 + 1000 * RUNS);

test(`${RUNS} presentations`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed);
    restore = seedIds(roll);
    const start = randomPresentation(roll);
    compare(`seed ${seed}`, roll, editPresentation(start, { client: 1 }), editPresentationAlone(start), (now) => randomEdit(now, roll)?.edit);
    restore();
  }
}, 60_000 + 1000 * RUNS);
