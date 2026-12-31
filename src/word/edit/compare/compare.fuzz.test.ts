// Of any two documents: rejecting all changes of the comparison gives the first, and accepting them the second, but for what
// cannot be tracked.
import { expect, test, vi } from 'vitest';
import { dice, pick, type Dice } from '../../../../test/dice.ts';
import { applyAll } from '../../../core/document/op.ts';
import { equal } from '../../../core/equal.ts';
import { select } from '../../../core/text/edit/index.ts';
import type { WordDocument } from '../../model.ts';
import { validate } from '../check.ts';
import { editDocument } from '../editor.ts';
import { COMMANDS, STARTS } from '../fuzzing.ts';
import { acceptRevisions, hasRevisions, rejectRevisions, revisionsIn } from '../revisions.ts';
import { compareDocuments, compareInto } from './index.ts';
import { essence } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 40), FIRST = Number(process.env['SEED'] ?? 1), HOME = select(['body'], 0), who = { author: 'A' };
const names = Object.keys(COMMANDS);

const editing = (roll: Dice) => (document: WordDocument, steps: number): WordDocument => {
  let selection = HOME;
  for (let step = 0; step < steps; step++) {
    const { ops, selection: after } = COMMANDS[step % 2 ? pick(roll, names) : 'anywhere']!(document, selection, roll);
    [document, selection] = [applyAll(document, ops), after];
  }
  return document;
};

// New names are made by chance. Counted from the same start, two that do the same give the same ones.
function counted<T>(make: () => T): T {
  let count = 0;
  const chance = vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => { (array as Uint32Array)[0] = 1e9 + count++; return array; });
  try { return make(); } finally { chance.mockRestore(); }
}

test(`${RUNS} random pairs`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), edited = editing(roll);
    const first = edited(pick(roll, STARTS)(), roll(8)), second = roll(4) ? edited(first, 1 + roll(12)) : edited(pick(roll, STARTS)(), roll(8));
    let both: WordDocument;
    try { both = compareDocuments(first, second, who).document; } catch (error) { throw new Error(`seed ${seed}`, { cause: error }); }
    expect(validate(both).map(({ message, path }) => `${message} at ${path.join('/')}`), `seed ${seed}`).toEqual([]);
    const plain = (document: WordDocument): WordDocument => applyAll(document, acceptRevisions(document, HOME).ops);
    for (const document of [first, second, both]) expect(hasRevisions(document), `seed ${seed}, whether there are any`).toBe(revisionsIn(document).length > 0);
    const accepted = plain(both), rejected = applyAll(both, rejectRevisions(both, HOME).ops);
    expect(essence(accepted), `seed ${seed}, accepted`).toEqual(essence(plain(second)));
    expect(essence(rejected), `seed ${seed}, rejected`).toEqual(essence(plain(first)));
    expect(revisionsIn(compareDocuments(first, first, who).document), `seed ${seed}, with itself`).toEqual([]);
  }
}, 30_000 + 200 * RUNS);

test('and put into the one that is open, by edits that others get and that can be undone', () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), edited = editing(roll);
    const editor = editDocument(edited(pick(roll, STARTS)(), roll(8))), other = roll(4) ? edited(editor.document, 1 + roll(8)) : edited(pick(roll, STARTS)(), roll(8)), before = editor.document, is = pick(roll, ['older', 'newer'] as const);
    const { edit: { ops, selection } } = counted(() => compareInto(before, HOME, other, who, { is }));
    const { document: wanted } = counted(() => (is === 'older' ? compareDocuments(before, other, who) : compareDocuments(other, before, who)));
    editor.apply(ops, { selection });
    for (const part of ['body', 'section', 'headers', 'lists'] as const) expect(equal(editor.document[part], part === 'body' || part === 'section' ? wanted[part] : { ...before[part], ...wanted[part] }), `seed ${seed}, ${part}`).toBe(true);
    editor.undo();
    expect(equal({ ...editor.document, media: {} }, { ...before, media: {} }), `seed ${seed}, undone`).toBe(true);
  }
}, 30_000 + 200 * RUNS);
