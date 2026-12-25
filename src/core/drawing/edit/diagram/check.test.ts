import { expect, test } from 'vitest';
import { Editor } from '../../../edit/index.ts';
import { richText } from '../../../text/text.ts';
import type { DiagramFrame } from '../../model.ts';
import { Draft } from '../draft.ts';
import { faultsOfDiagram, repairDiagram } from './check.ts';
import { demote, pointPath, removePoints, type DiagramSelection } from './index.ts';

interface Page { readonly shapes: readonly DiagramFrame[] }
const page = (...levels: readonly (readonly [string, number])[]): Page =>
  ({ shapes: [{ type: 'diagram', id: '1', parts: {}, content: { points: levels.map(([id, level]) => ({ id, level, text: richText(id) })) } }] });
const select = (point: number): DiagramSelection => ({ diagram: { path: ['shapes', 0] }, points: [{ path: pointPath(['shapes', 0], point) }] });
const said = ({ shapes: [diagram] }: Page): unknown[] => diagram!.content!.points.map(({ id, level }) => [id, level]);
const repaired = (document: Page): Page => { const draft = new Draft(document); repairDiagram(draft, ['shapes', 0]); return draft.document; };

test('points below nothing come up, and what is below them with them', () => {
  const start = page(['A', 0], ['B', 0], ['C', 1]), [one, two] = [1, 2].map((client) => new Editor<Page>(start, { client })) as [Editor<Page>, Editor<Page>];
  one.apply(demote(one.document, select(2)).ops);
  one.apply(demote(one.document, select(1)).ops);
  two.apply(removePoints(two.document, select(0)).ops);
  one.merge(two.changes(one.version));
  two.merge(one.changes(two.version));
  expect(two.document).toEqual(one.document);
  expect([...faultsOfDiagram(one.document.shapes[0]!)]).toEqual(['has a point that is below nothing']);
  const next = repaired(one.document);
  expect(said(next)).toEqual([['B', 0], ['C', 1]]);
  expect([...faultsOfDiagram(next.shapes[0]!)]).toEqual([]);
});

test('two points of one id get different ones, the same for everybody', () => {
  const twice = page(['A', 0], ['A', 0], ['A', 1]), next = repaired(twice);
  expect(new Set(next.shapes[0]!.content!.points.map(({ id }) => id)).size).toBe(3);
  expect(next.shapes[0]!.content!.points[0]!.id).toBe('A');
  expect(repaired(twice)).toEqual(next);
});

test('what is whole is left alone', () => {
  const whole = page(['A', 0], ['B', 1], ['C', 2], ['D', 1], ['E', 0]);
  expect(repaired(whole)).toBe(whole);
});
