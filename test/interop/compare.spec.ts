// Negative controls for the release comparisons. Run with node --test test/interop/*.spec.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { embedded, paragraph, richText } from '../../src/core/text/text.ts';
import { createWorkbook } from '../../src/sheets/create.ts';
import { createPresentation } from '../../src/slides/create.ts';
import { createDocument } from '../../src/word/create.ts';
import { differences } from './compare.ts';

test('referenced running text is compared even when the body stays the same', () => {
  const doc = createDocument('Body', { header: 'A', footer: 'B' });
  const swapped = createDocument('Body', { header: 'B', footer: 'A' });
  assert.deepEqual(differences(doc, swapped, 'docx').map((v) => v.what), ['headers', 'footers']);
  const orphan = { ...doc, headers: { ...doc.headers, spare: richText('unreferenced') } };
  assert.deepEqual(differences(doc, orphan, 'docx'), []);
});

test('an anchored Word comment or its reply cannot vanish, but an orphan may', () => {
  const end = { type: 'commentEnd', id: 'one' } as const;
  const doc = createDocument([paragraph([embedded(end)])]);
  const one = { author: 'A', content: richText('Question') };
  const thread = { ...doc, comments: { one, two: { ...one, parent: 'one', content: richText('Answer') } } };
  assert.equal(differences(thread, doc, 'docx')[0]?.what, 'comments');
  assert.equal(differences(thread, { ...doc, comments: { one } }, 'docx')[0]?.what, 'comments');
  assert.deepEqual(differences({ ...doc, comments: { other: one } }, doc, 'docx'), []);
});

test('speaker notes, comments and slide visibility matter independently of slide text', () => {
  const before = createPresentation({ slides: [{ title: 'A', notes: 'Presenter', hidden: true,
    comments: [{ id: 'one', author: 'A', text: richText('Question') }] }] });
  const after = createPresentation({ slides: [{ title: 'A' }] });
  assert.deepEqual(differences(before, after, 'pptx').map((v) => v.what), ['speaker notes', 'comments', 'visibility']);
});

test('the cell named by a comment, the chart and sheet visibility are checked without rendering', () => {
  const first = { name: 'A', rows: [['Month', 'Count'], ['June', 1]] };
  const comment = { id: '1', cell: 'A1', text: richText('Check') };
  const before = createWorkbook({ sheets: [{ ...first, comments: [comment],
    charts: [{ kind: 'column', data: 'A1:B2', at: 'E1' }] }, { name: 'B', state: 'veryHidden' }] });
  const after = createWorkbook({ sheets: [{ ...first, comments: [{ ...comment, cell: 'A2' }] }, { name: 'B', state: 'hidden' }] });
  assert.deepEqual(differences(before, after, 'xlsx').map((v) => v.what), ['comments', 'charts', 'visibility']);
});
