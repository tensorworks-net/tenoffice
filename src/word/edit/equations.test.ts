import { expect, test } from 'vitest';
import { applyAll, type Path } from '../../core/document/op.ts';
import { fromLinear } from '../../core/math/linear/read.ts';
import { toLinear } from '../../core/math/linear/write.ts';
import { deleteText, editEquation, tracking, typeText, type MathChange } from '../../core/math/edit/index.ts';
import { equationIn, equationText } from '../../core/math/omml.ts';
import { select } from '../../core/text/edit/index.ts';
import { embedded, paragraph, run, type Paragraph } from '../../core/text/text.ts';
import type { MathEmbed, WordDocument } from '../model.ts';
import { validate } from './check.ts';
import { insertEquation, isOwnEquation } from './equations.ts';
import { acceptRevisions, nextRevision, rejectRevisions, revisionsAt, revisionsIn } from './revisions.ts';
import { document, done, shown } from './testing.ts';
import { tracked } from './track.ts';

const ann = { author: 'Ann', date: '2024-01-01T00:00:00Z' }, bob = { author: 'Bob', date: '2024-01-02T00:00:00Z' };
const math = (text: string): MathEmbed => ({ type: 'math', omml: equationText({ lines: [fromLinear(text)] }) });
const start = document([paragraph([run('so '), embedded(math('a+b')), run('.')])]), where: Path = ['body', 3], none = select(['body'], 0);

const change = (value: WordDocument, offset: number, ...changes: MathChange[]): WordDocument => {
  const place = { row: [0], offset };
  return applyAll(value, editEquation(value, { path: where, anchor: place, focus: place }, ...changes).ops);
};
const said = (value: WordDocument): string => toLinear(equationIn((value.body.blocks[0] as Paragraph).content[1]!.embed as MathEmbed));

// Ann has typed a letter at the end of it, Bob has deleted the first.
const both = change(change(start, 3, tracking(ann, typeText('c'))), 1, tracking(bob, deleteText(false)));

test('changes within an equation are listed, found and gone to like others', () => {
  const all = revisionsIn(both);
  expect(all.map(({ kind, of, from, to, revision }) => [kind, of, from, to, revision.author])).toEqual([['deleted', 'equation', 3, 4, 'Bob'], ['inserted', 'equation', 3, 4, 'Ann']]);
  expect(revisionsAt(both, select(['body'], 3, 4))).toEqual(all);
  expect(revisionsAt(both, select(['body'], 0, 2))).toEqual([]);
  expect(nextRevision(both, none, 1)).toEqual(select(['body'], 3, 4));
});

test('they are accepted and rejected, together and one by one', () => {
  const [byBob, byAnn] = revisionsIn(both);
  expect(said(done(both, acceptRevisions(both, none)).document)).toBe('+bc');
  const rejected = done(both, rejectRevisions(both, none)).document;
  expect([said(rejected), revisionsIn(rejected)]).toEqual(['a+b', []]);
  const after = done(both, rejectRevisions(both, none, [byBob!])).document;
  expect([said(after), revisionsIn(after)]).toEqual(['a+bc', [byAnn]]);
  expect(validate(after)).toEqual([]);
});

test('an equation of which nothing is left goes', () => {
  const place = (offset: number) => ({ row: [0], offset });
  const emptied = applyAll(start, editEquation(start, { path: where, anchor: place(0), focus: place(3) }, tracking(ann, deleteText(false))).ops);
  expect(shown(emptied)).toBe('so <math>.');
  expect(done(emptied, acceptRevisions(emptied, none)).text).toBe('so .');
  expect(done(emptied, rejectRevisions(emptied, none)).document.body).toEqual(start.body);
});

test('one that somebody has put in is recorded as a whole', () => {
  const caret = select(['body'], 0), after = done(start, tracked(start, caret, insertEquation(start, caret, math('x').omml), ann)).document;
  expect(revisionsIn(after).map(({ of, from, to }) => [of, from, to])).toEqual([['text', 0, 1]]);
  expect([isOwnEquation(after, ['body', 0], ann), isOwnEquation(after, ['body', 0], bob), isOwnEquation(after, ['body', 4], ann)]).toEqual([true, false, false]);
});
