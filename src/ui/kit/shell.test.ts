import { expect, test } from 'vitest';
import { Editor } from '../../core/edit/editor.ts';
import { plainText, richText } from '../../core/text/text.ts';
import { editorWith } from './shell.ts';

const original = { body: richText('draft') };
const make = (document: typeof original, options: { client?: number }) => new Editor(document, options);

test('opening changes are in the first document and keep their identities for later edits', () => {
  const writer = make(original, { client: 1 });
  writer.apply({ path: ['body'], delta: [{ insert: 'First ' }] });
  const opened = editorWith(make, original, { client: 2, changes: writer.changes().values() });
  expect(plainText(opened.document.body)).toBe('First draft');
  expect(opened.version).toEqual(writer.version);
  expect(opened.canUndo).toBe(false);
  opened.apply({ path: ['body'], delta: [{ retain: 5 }, { insert: ' saved' }] });
  expect(writer.merge(opened.changes(writer.version))).toEqual([]);
  expect(plainText(writer.document.body)).toBe('First saved draft');
  opened.undo();
  expect(plainText(opened.document.body)).toBe('First draft');
});

test('a refused change fails opening instead of displaying partial history', () => {
  const changes = [{ client: 1, seq: 0, after: {}, ops: [] }];
  expect(() => editorWith(make, original, { changes })).toThrow('Invalid document history.');
});
