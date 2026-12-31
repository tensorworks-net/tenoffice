import assert from 'node:assert/strict';
import { read, write, type WordDocument } from '../../src/index.ts';
import { isParagraph, plainText } from '../../src/core/text/text.ts';
import { gridOf } from '../../src/word/layout/given.ts';
import { resolveCharacter, resolveParagraph } from '../../src/word/resolve/index.ts';
import type { Example } from './example.ts';
import { items, sample } from './word-qa.ts';

async function converted(doc: WordDocument, format: 'odt' | 'rtf'): Promise<WordDocument> {
  const back = await read(await write(doc, format), { name: 'converted.' + format });
  assert.equal(back.kind, 'word');
  return back;
}

function textBox(doc: WordDocument): string {
  const frames = items(doc, 'drawing');
  assert.equal(frames.length, 1);
  const { drawing } = frames[0]!;
  assert.ok(drawing.type === 'shape' && drawing.text);
  return plainText(drawing.text);
}

function guides(doc: WordDocument) {
  const ruby = items(doc, 'ruby');
  assert.equal(ruby.length, 19);
  assert.equal(plainText(ruby[0]!.text), 'きもん');
  assert.equal(plainText(ruby[0]!.base), '鬼門');
  assert.equal(ruby[0]!.size, 5);
  assert.deepEqual(ruby.filter((_, i) => i % 3 === 0).map(({ align }) => align),
    ['distributeSpace', 'center', 'distributeLetter', 'distributeSpace', 'left', 'right', 'rightVertical']);
}

function fontOf(doc: WordDocument, index: number, contains = '') {
  const p = doc.body.blocks.filter(isParagraph)[index]!;
  const run = p.content.find(({ text }) => text?.includes(contains));
  assert.ok(run);
  return resolveCharacter(doc, run.props, resolveParagraph(doc, p.props));
}

function sizes(doc: WordDocument) {
  const first = fontOf(doc, 0), second = fontOf(doc, 1);
  assert.equal(first.languageEastAsian, 'ja-JP');
  assert.equal(first.font?.eastAsian, 'MS UI Gothic');
  assert.equal(first.size, 20);
  assert.equal(first.font?.complex, 'Mangal');
  assert.equal(first.sizeComplex, 20);
  assert.equal(second.languageComplex, 'he-IL');
  assert.equal(second.sizeComplex, 32);
}

function mixedRuby(doc: WordDocument) {
  // Nine guides are legacy EQ fields, mixed with ordinary w:ruby in the same paragraph.
  const ruby = items(doc, 'ruby');
  assert.equal(ruby.length, 30);
  for (const [base, text] of [['今日', 'きょう'], ['二月', 'にがつ'], ['一日', 'ついたちひ']]) {
    assert.equal(ruby.filter((item) => plainText(item.base) === base && plainText(item.text) === text).length, 10);
  }
  assert.equal(fontOf(doc, 1, '2. Kozuka Mincho Pro').size, 11);
}

export const wordCjk: readonly Example<WordDocument>[] = [
  sample('cjk', 42, 'tdf115079.odt', 'Lay out all thirty Japanese tables across pages', async (doc, _stage, pages) => {
    assert.equal(items(doc, 'table').length, 30);
    assert.ok((await pages()).length > 1);
  }),
  sample('odfexport4', 1828, 'fdo66811-1.odt', 'Keep a single text frame where a tracked deletion covers its anchor', (doc) => {
    assert.equal(textBox(doc), 'NoSQL技術テストデータなのですThis is test data');
  }),
  sample('ooxmlexport11', 508, 'tdf49073.docx', 'Retain the phonetic guides, size and alignments in Word', guides),
  sample('rtfexport', 484, 'tdf49073.rtf', 'Recover the size and alignments of phonetic guides from RTF equations', guides),
  sample('rtfexport6', 1005, 'tdf137894.odt', 'Keep the Japanese and complex-script font sizes separate in RTF', async (doc, stage, pages) => {
    sizes(doc);
    if (stage === 'read') {
      const back = await converted(doc, 'rtf');
      sizes(back);
      assert.equal((await pages(back)).length, 1);
    }
  }),
  sample('rtfexport6', 1028, 'tdf138779.docx', 'Keep all guides and the following Latin text at its own size in RTF', async (doc, stage) => {
    mixedRuby(doc);
    if (stage === 'read') mixedRuby(await converted(doc, 'rtf'));
  }),
  sample('odfexport', 204, 'tdf130314.docx', 'Finish layout after Word to OpenDocument conversion', async (doc, stage, pages) => {
    assert.equal((await pages()).length, 2);
    if (stage === 'read') assert.equal((await pages(await converted(doc, 'odt'))).length, 2);
  }),
  sample('ooxmlexport17', 1190, 'tdf139128.odt', 'Carry the soft line break in the text box into DOCX', (doc) => {
    assert.equal(textBox(doc), 'First line with Shift-Enter:\vSecond line');
  }),
  sample('ooxmlexport17', 1179, 'tdf149089.docx', 'Use the line pitch alone when the Word grid adds no character spacing', async (doc, stage) => {
    assert.deepEqual(gridOf(doc.section, 12), { pitch: 15.6 });
    if (stage === 'read') assert.equal((await converted(doc, 'odt')).section.grid?.type, 'lines');
  }),
];
