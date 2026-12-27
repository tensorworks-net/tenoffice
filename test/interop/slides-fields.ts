// Fields that Impress writes as a:fld and expects to edit again after saving to PowerPoint.
import assert from 'node:assert/strict';
import type { TextField } from '../../src/core/drawing/model.ts';
import type { Presentation } from '../../src/slides/model.ts';
import type { Example } from './example.ts';
import { exported, folder, paragraphs, shape } from './slides-qa.ts';

function field(doc: Presentation, index = 0): TextField {
  const run = paragraphs(shape(doc, index))[0]!.content[0]!;
  assert.ok(run.embed?.type === 'field', 'The field became plain text');
  return run.embed as TextField;
}

export const slideFields: readonly Example<Presentation>[] = [
  {
    file: folder + 'odp/slidenum_field.odp', issue: 'testSlideNumberField', source: exported(2, 903), office: true,
    title: 'The OpenDocument page number remains a slide-number field',
    check(doc) { assert.equal(field(doc).field, 'slidenum'); },
  },
  {
    file: folder + 'pptx/slidenum_field.pptx', issue: 'testSlideNumberFieldPPTX', source: exported(2, 913),
    title: 'The PowerPoint slide number retains its type and displayed value',
    check(doc) {
      assert.equal(field(doc).field, 'slidenum');
      assert.equal(field(doc).text, '1');
    },
  },
  {
    file: folder + 'odp/slidecount_field.odp', issue: 'testSlideCountField', source: exported(2, 923), office: true,
    title: 'The slide count is a field with the number of slides in the deck',
    check(doc) {
      assert.equal(field(doc).field, 'slidecount');
      assert.equal(field(doc).text, String(doc.slides.length));
    },
  },
  {
    file: folder + 'odp/slidename_field.odp', issue: 'testSlideNameField', source: exported(2, 933), office: true,
    title: 'The page-name field shows the default name for the first slide',
    check(doc) {
      assert.equal(field(doc).field, 'slidename');
      assert.equal(field(doc).text, 'Slide 1');
    },
  },
  {
    file: folder + 'odp/extfile_field.odp', issue: 'testExtFileField', source: exported(2, 943), office: true,
    title: 'Full path, directory, base name and file name with extension remain distinct fields',
    check(doc) {
      const fields = [0, 1, 2, 3].map((i) => field(doc, i));
      assert.deepEqual(fields.map(({ field }) => field), ['file', 'file1', 'file2', 'file3']);
      assert.ok(fields.every(({ text }) => text === 'Untitled1'));
    },
  },
  {
    file: folder + 'odp/author_field.odp', issue: 'testAuthorField', source: exported(2, 974), office: true,
    title: 'The author field remains editable with its saved name',
    check(doc) {
      assert.equal(field(doc).field, 'author');
      assert.ok(field(doc).text.trim());
    },
  },
];
