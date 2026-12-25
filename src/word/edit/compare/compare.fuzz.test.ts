// Of any two documents: rejecting all changes of the comparison gives the first, and accepting them the second, but for what
// cannot be tracked.
import { expect, test } from 'vitest';
import { dice, pick } from '../../../../test/dice.ts';
import { applyAll } from '../../../core/document/op.ts';
import { select } from '../../../core/text/edit/index.ts';
import type { WordDocument } from '../../model.ts';
import { validate } from '../check.ts';
import { COMMANDS, STARTS } from '../fuzzing.ts';
import { acceptRevisions, rejectRevisions, revisionsIn } from '../revisions.ts';
import { compareDocuments } from './index.ts';
import { essence } from './testing.ts';

const RUNS = Number(process.env['FUZZ'] ?? 40), FIRST = Number(process.env['SEED'] ?? 1), HOME = select(['body'], 0), who = { author: 'A' };
const names = Object.keys(COMMANDS);

test(`${RUNS} random pairs`, () => {
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
    const roll = dice(seed), edited = (document: WordDocument, steps: number): WordDocument => {
      let selection = HOME;
      for (let step = 0; step < steps; step++) {
        const { ops, selection: after } = COMMANDS[step % 2 ? pick(roll, names) : 'anywhere']!(document, selection, roll);
        [document, selection] = [applyAll(document, ops), after];
      }
      return document;
    };
    const first = edited(pick(roll, STARTS)(), roll(8)), second = roll(4) ? edited(first, 1 + roll(12)) : edited(pick(roll, STARTS)(), roll(8));
    let both: WordDocument;
    try { both = compareDocuments(first, second, who).document; } catch (error) { throw new Error(`seed ${seed}`, { cause: error }); }
    expect(validate(both).map(({ message, path }) => `${message} at ${path.join('/')}`), `seed ${seed}`).toEqual([]);
    const plain = (document: WordDocument): WordDocument => applyAll(document, acceptRevisions(document, HOME).ops);
    const accepted = plain(both), rejected = applyAll(both, rejectRevisions(both, HOME).ops);
    expect(essence(accepted), `seed ${seed}, accepted`).toEqual(essence(plain(second)));
    expect(essence(rejected, false), `seed ${seed}, rejected`).toEqual(essence(plain(first), false));
    expect(revisionsIn(compareDocuments(first, first, who).document), `seed ${seed}, with itself`).toEqual([]);
  }
}, 30_000 + 200 * RUNS);
