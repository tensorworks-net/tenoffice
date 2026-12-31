import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { richText } from '../../core/text/text.ts';
import { newPage } from '../blank.ts';
import type { VisioDocument, VisioShape } from '../model.ts';
import { drawingOf, shapeOf } from '../testing.ts';
import { repair, validate } from './check.ts';

const fixed = (document: VisioDocument) => {
  const after = applyAll(document, repair(document));
  expect([...validate(after)]).toEqual([]);
  expect(repair(after)).toEqual([]);
  return after;
};

test('repair catches long background cycles and preserves the rest of each chain', () => {
  const length = 500, pages = Array.from({ length }, (_, i) => ({
    ...newPage(String(i), 'Background ' + i), background: true as const, behind: String((i + 1) % length),
  }));
  const drawing = drawingOf([], { pages: [{ ...newPage('700', 'Drawing'), behind: '3' }, ...pages] });
  expect([...validate(drawing)]).toHaveLength(length);
  const result = fixed(drawing);
  expect(result.pages.filter((page) => page.behind === undefined)).toHaveLength(1);
  expect(result.pages[0]?.behind).toBe('3');
});

test('a renumbered group can have children that also have duplicate numbers', () => {
  const group = shapeOf('7', {}, { type: 'group', shapes: [shapeOf('1'), shapeOf('1'), shapeOf('7'), shapeOf('none')] });
  const result = fixed(drawingOf([shapeOf('7'), group, shapeOf('9007199254740991')]));
  expect(result.pages[0]!.shapes[1]?.shapes).toHaveLength(4);
  expect(result.pages[0]!.shapes[0]?.id).toBe('7');
});

test('empty groups disappear from the inside out, preserving labels and detaching references', () => {
  const empty = (id: string, shapes: VisioShape[] = []) => shapeOf(id, {}, { type: 'group', shapes });
  const group = empty('1', [empty('2', [empty('3')]), empty('4')]);
  const text = { ...empty('5', [empty('6')]), text: richText('Keep this') };
  const valid = shapeOf('7', { Width: [2, 'Sheet.1!Width'] });
  const result = fixed(drawingOf([group, text, empty('8'), empty('9'), valid]));
  expect(result.pages[0]!.shapes.map(({ id }) => id)).toEqual(['5', '7']);
  expect(result.pages[0]!.shapes[0]).toMatchObject({ type: 'shape', text: text.text });
  expect(result.pages[0]!.shapes[1]?.cells.Width).toEqual({ value: 2 });
});

test('duplicate comment ids, orphaned replies, nested threads and unrelated page comments', () => {
  const start = drawingOf([shapeOf('4')]);
  const comment = { page: start.pages[0]!.id, author: 'Writer', text: 'Message', id: '1' };
  const result = fixed({ ...start, comments: [
    comment, { ...comment, shape: '4' }, { ...comment, id: '2', parent: '1' }, { ...comment, id: '3', parent: '2' },
    { ...comment, id: '4', shape: '5' }, { ...comment, id: '5', parent: '4' }, { ...comment, id: '6', page: '9999' },
  ] });
  expect(result.comments?.map(({ id, parent }) => [id, parent])).toEqual([['1', undefined], ['6', undefined], ['2', '1'], ['3', undefined], ['5', undefined]]);
});
