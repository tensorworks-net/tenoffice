import assert from 'node:assert/strict';
import type { Scene } from '../../src/core/paint/scene.ts';
import { plainText } from '../../src/core/text/text.ts';
import { surveyOf, textBetween } from '../../src/word/fields/survey.ts';
import { updateFields } from '../../src/word/fields/update.ts';
import type { WordDocument } from '../../src/word/model.ts';
import type { Example } from './example.ts';

const core = 'https://github.com/LibreOffice/core/blob/';
const current = core + '3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';
const tests = current + 'sw/qa/core/fields/fields.cxx#L';
const data = 'libreoffice/sw/qa/core/fields/data/';
const shown = (scene: Scene): string => scene.map((item) =>
  item.type === 'group' ? shown(item.items) : item.type === 'text' && (item.fill || item.stroke || !item.text.trim()) ? item.text : '').join('');
const refreshed = (doc: WordDocument) => surveyOf(updateFields(doc).document).fields.map(({ at, start, end }) =>
  textBetween(at.text, start + 1, end));

export const wordReferences: readonly Example<WordDocument>[] = [
  {
    file: data + 'styleref.odt', issue: 'testODFStyleRef', office: true, source: tests + '768-L801',
    title: 'The body, footnote and page margins each find the heading in their own context',
    async check(doc, _stage, pages) {
      assert.deepEqual(refreshed(doc).slice(0, 2), ['In document text', 'In footnotes']);
      const [one, two] = await pages();
      assert.ok(shown(one!.scene).includes('from 1: With STYLEREF, many things are possible to 2: STYLEREF in different locations'));
      assert.ok(shown(two!.scene).includes('from 3: Field flags to 4: Thank you!'));
    },
  },
  {
    file: data + 'styleref-flags.docx', issue: 'testOOXMLStyleRefFlags', source: tests + '733-L762',
    title: 'Number suppression and first or last heading selection also work together',
    async check(doc, _stage, pages) {
      assert.deepEqual(refreshed(doc).slice(0, 2), ['2.1', 'Heading 2.1']);
      const text = shown((await pages())[0]!.scene);
      assert.ok(text.includes('Has search-bottom-to-top flag: The last top level heading'));
      assert.ok(text.includes('Does not have search-bottom-to-top flag: A top level heading at the top of the page'));
      assert.ok(text.includes('Has both flags: 3'));
    },
  },
  {
    file: data + 'suppress-non-numerical.docx', issue: 'testNumericalStyleRef', source: tests + '706-L732',
    title: 'STYLEREF suppresses literal words and digits but keeps number placeholders and delimiters',
    check(doc) {
      assert.deepEqual(refreshed(doc), ['3', 'Chapter 3.!', '.2\\|a.....', '.2\\@123^&~|a.....']);
    },
  },
  {
    file: data + 'tdf143424.odt', issue: 'tdf#143424', office: true, source: tests + '415-L442',
    title: 'The chapter name and number refresh separately and together',
    check(doc) { assert.deepEqual(refreshed(doc), ['Another title', '2', 'Chapter 2 -', 'Chapter 2 - Another title']); },
  },
  {
    file: data + 'chapter_field_followedby.odt', issue: 'testChapterFieldsFollowedBy', office: true, source: tests + '443-L478',
    title: 'Chapter references turn a tab or line break into a space while respecting an explicit empty separator',
    check(doc) {
      assert.deepEqual(refreshed(doc), [
        'Followed by tab', '>I<', '>I< Followed by tab', 'I',
        'Followed by space', '>I.I<', '>I.I< Followed by space', 'I.I',
        'Followed by nothing', '>I.I.I<', '>I.I.I<Followed by nothing', 'I.I.I',
        'Followed by newline', '>I.I.I.I<', '>I.I.I.I< Followed by newline', 'I.I.I.I',
      ]);
    },
  },
  {
    file: data + 'tdf86790.docx', issue: 'tdf#86790', source: tests + '480-L508',
    title: 'Heading references use the numbering applied to the actual paragraph, including manual overrides',
    check(doc) { assert.deepEqual(refreshed(doc), ['1', '1.1', '1.1', '4', '22.2']); },
  },
  {
    file: 'libreoffice/writerperfect/qa/unit/data/writer/epubexport/tdf128955-cross-references.odt',
    issue: 'tdf#128955', office: true, source: current + 'writerperfect/qa/unit/data/writer/epubexport/tdf128955-cross-references.odt',
    title: 'Bookmark, reference mark, figure, note and style references all resolve after refresh',
    check(doc) {
      assert.deepEqual(refreshed(doc), ['Heading 1', 'Reference target', '1', 'Figure 1', '1', 'Style target heading alpha']);
    },
  },
  {
    file: 'libreoffice-7.3.7.2/sw/qa/extras/layout/data/forcepoint76-1.rtf', issue: 'testForcepoint76', office: true,
    source: core + 'e114eadc50a9ff8d8c8a0567d6da8f454beeb84f/sw/qa/extras/layout/layout.cxx#L2496-L2500',
    title: 'The 7.3 archive keeps DEL between the reference mark and digits of footnote 176',
    check(doc) {
      // The upstream crash sample has a literal 0x7f where later versions have a space.
      // Word 2021 preserves it in both the body and note range on save and reopen.
      const { notes } = surveyOf(doc);
      assert.equal(notes.length, 345);
      assert.equal(notes[175]!.note.type, 'footnote');
      assert.ok(plainText(notes[175]!.note.content).startsWith('\x7f2917  Stet'));
    },
  },
];
