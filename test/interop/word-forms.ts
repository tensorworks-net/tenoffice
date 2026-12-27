import assert from 'node:assert/strict';
import { pathBounds } from '../../src/core/paint/bounds.ts';
import type { PathItem, Scene } from '../../src/core/paint/scene.ts';
import { isParagraph, plainText } from '../../src/core/text/text.ts';
import type { WordDocument } from '../../src/word/model.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

const file = 'libreoffice/sw/qa/extras/';
const source = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sw/qa/extras/';
const suite = source + 'globalfilter/globalfilter.cxx#L';
const forms = (doc: WordDocument) => [...embedsIn(doc.body)].flatMap(({ embed }) => embed.type === 'fieldStart' && embed.form ? [embed.form] : []);
const paths = (scene: Scene): PathItem[] => scene.flatMap((item) => item.type === 'group' ? paths(item.items) : item.type === 'path' ? [item] : []);

export const wordForms: readonly Example<WordDocument>[] = [
  {
    file: file + 'odfexport/data/tdf165315.rtf', issue: 'tdf#165315', office: true, source: source + 'odfexport/odfexport2.cxx#L762-L771',
    title: 'The second paragraph keeps the 12 point Arial checkbox and Word’s square inset',
    async check(doc, _stage, pages) {
      const p = doc.body.blocks[1]!;
      assert.ok(isParagraph(p));
      const field = p.content.find((run) => run.embed?.type === 'fieldStart');
      assert.equal(field?.props.font?.latin, 'Arial');
      assert.equal(field?.props.size, 12);
      assert.deepEqual(forms(doc).map((form) => [form.type, form.checked ?? form.default]), [['checkbox', false]]);
      // Word 2021's exported PDF has a single empty square of 11.52 points.
      const marks = (await pages()).flatMap(({ scene }) => paths(scene));
      assert.equal(marks.length, 1);
      const { width, height } = pathBounds(marks[0]!.path);
      assert.ok(Math.abs(width - 11.52) < 0.1 && Math.abs(height - 11.52) < 0.1);
    },
  },
  {
    file: file + 'globalfilter/data/checkbox_form_field.odt', issue: 'testCheckBoxFormField', office: true, source: suite + '2041-L2094',
    title: 'Two checkbox fields stay unchecked and checked in that order',
    check(doc) {
      assert.deepEqual(forms(doc).map((form) => [form.type, form.checked]), [['checkbox', false], ['checkbox', true]]);
    },
  },
  {
    file: file + 'globalfilter/data/text_form_field.odt', issue: 'testTextFormField', office: true, source: suite + '1985-L2037',
    title: 'The empty text field keeps five en spaces beside a filled field',
    check(doc) {
      assert.deepEqual(forms(doc).map((form) => form.type), ['text', 'text']);
      assert.equal(plainText(doc.body), '\u2002'.repeat(5) + '\nxxxxx');
    },
  },
  {
    file: file + 'globalfilter/data/dropdown_form_field.odt', issue: 'testDropDownFormField', office: true, source: suite + '2098-L2179',
    title: 'An empty dropdown stays empty and the second keeps all four entries and its selection',
    check(doc) {
      assert.deepEqual(forms(doc).map((form) => [form.type, form.entries ?? [], form.selected]),
        [['dropdown', [], undefined], ['dropdown', ['1000', '2000', '3000', '4000'], 1]]);
    },
  },
];
