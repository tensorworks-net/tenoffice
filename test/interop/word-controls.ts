import assert from 'node:assert/strict';
import { isParagraph, plainText } from '../../src/core/text/text.ts';
import type { ControlStart, WordDocument } from '../../src/word/model.ts';
import { resolveParagraph } from '../../src/word/resolve/index.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

type Case = Example<WordDocument>;
const upstream = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sw/qa/';
const root = 'libreoffice/sw/qa/';
function exported(part: number, line: number, file: string, title: string, check: Case['check'], issue?: string): Case {
  const dir = 'extras/ooxmlexport/';
  return {
    file: root + dir + 'data/' + file, issue: issue ?? file.replace(/^(tdf|fdo)(\d+).*/, '$1#$2'),
    source: upstream + dir + 'ooxmlexport' + part + '.cxx#L' + line, title, check,
  };
}

function controls(doc: WordDocument): ControlStart[] {
  return [doc.body, ...Object.values(doc.headers)].flatMap((text) =>
    [...embedsIn(text)].map(({ embed }) => embed).filter((e): e is ControlStart => e.type === 'controlStart'));
}

function distinct(items: ControlStart[]) {
  const ids = items.map(({ id }) => Number(id));
  assert.ok(ids.every((id) => Number.isInteger(id) && id !== 0));
  assert.equal(new Set(ids).size, ids.length);
}

function gallery(doc: WordDocument, at: 'Top' | 'Bottom') {
  const [item] = controls(doc).filter((c) => c.kind === 'gallery');
  assert.equal(item?.extra, '<w:docPartObj><w:docPartGallery w:val="Page Numbers (' + at + ' of Page)"/><w:docPartUnique/></w:docPartObj>');
}

export const wordControls: readonly Case[] = [
  exported(18, 646, 'customxml-two-data-stores.docx', 'Look up each control in the custom XML item named by its own binding', (doc, stage) => {
    const items = controls(doc);
    assert.equal(new Set(items.map((item) => item.binding?.store)).size, 2);
    assert.deepEqual(items.map((item) => item.binding?.shown), ['ABC', 'HERUNTERLADEN']);
    assert.equal(plainText(doc.body).trim(), 'Placeholder -> ABC\nPlaceholder -> HERUNTERLADEN');
    if (stage === 'saved') distinct(items);
  }, 'customxml-two-data-stores'),
  exported(18, 614, 'tdf147724.docx', 'An explicit store wins even when a second store contains the same path', (doc, stage) => {
    const items = controls(doc);
    assert.equal(items.length, 2);
    assert.equal(items[0]?.binding?.shown, 'ABC');
    assert.ok(['ABC', 'HERUNTERLADEN'].includes(items[1]?.binding?.shown ?? ''));
    if (stage === 'saved') distinct(items);
  }),
  exported(27, 199, 'tdf172878_dropDownDataBinding.docx', 'Show the label for the bound dropdown value 1', (doc) => {
    assert.match(plainText(doc.body), /^Inline: Wert 1\b/);
    const items = controls(doc);
    assert.equal(items.length, 2);
    for (const item of items) {
      assert.equal(item.kind, 'dropdown');
      assert.equal(item.binding?.shown, 'Wert 1');
      assert.equal(item.items?.find(({ value }) => value === '1')?.text, 'Wert 1');
    }
  }),
  exported(27, 211, 'sdt-picture-databinding.docx', 'The picture control shows the image instead of its base64 source', (doc) => {
    assert.equal(controls(doc)[0]?.kind, 'picture');
    const pictures = [...embedsIn(doc.body)].filter(({ embed }) => embed.type === 'drawing' && embed.drawing.type === 'picture');
    assert.equal(pictures.length, 1);
    assert.equal(plainText(doc.body).trim(), '');
  }, 'testSdtPictureDataBinding'),
  exported(27, 219, 'Cool15788_symbolContentControl.docx', 'Keep the dropdown symbol as ordinary Unicode text', (doc) => {
    assert.equal(controls(doc)[0]?.items?.length, 3);
    assert.equal(plainText(doc.body).trim(), '\uf04b');
    const first = doc.body.blocks[0]!;
    assert.ok(isParagraph(first));
    assert.equal(first.content.find(({ text }) => !!text)?.props.font?.symbol, undefined);
  }, 'Cool#15788'),
  exported(19, 1024, 'tdf138093B.docx', 'Keep all three year controls in the paragraph and table cells with distinct saved IDs', (doc, stage) => {
    const dates = controls(doc).filter((e) => e.kind === 'date');
    for (const { embed } of embedsIn(doc.body)) if (embed.type === 'table')
      for (const row of embed.rows) for (const cell of row.cells)
        dates.push(...(cell.props.controls?.start ?? []).filter((e) => e.kind === 'date'));
    assert.deepEqual(dates.map((e) => e.alias), ['Év', 'Év', 'Év']);
    if (stage === 'saved') distinct(dates);
  }),
  exported(16, 482, 'tdf148671.docx', 'Keep the three block tags without emitting empty footer placeholders', (doc, stage) => {
    const items = controls(doc);
    assert.deepEqual(items.map((item) => item.tag).filter(Boolean), ['Onderwerp', 'Datum', 'Versie']);
    if (stage === 'saved') assert.ok(items.every((item) => !item.extra?.includes('<w:placeholder/>')));
  }),
  exported(17, 939, 'tdf81507.docx', 'Only the first of four comment controls allows multiple lines', (doc, stage) => {
    const items = controls(doc);
    assert.deepEqual(items.map((item) => !!item.multiline), [true, false, false, false]);
    assert.ok(items.every((item) => item.alias === 'Comments' && item.binding?.path.includes('description')));
    if (stage === 'saved') distinct(items);
  }),
  exported(11, 39, 'tdf57589_hashColor.docx', 'Read hash-prefixed magenta shading and retain each list code as four bytes', (doc, stage) => {
    const fills = doc.body.blocks.slice(0, 2).map((block) => isParagraph(block) && resolveParagraph(doc, block.props).props.shading?.fill);
    assert.deepEqual(fills, [{ rgb: 'FF00FF' }, { auto: true }]);
    const codes = Object.values(doc.listDefinitions).map((list) => list.code);
    assert.deepEqual(codes.map((code) => Number.parseInt(code!, 16)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 0xabcdef1, 0xabcdef2]);
    if (stage === 'saved') assert.ok(codes.every((code) => code?.length === 8));
  }),
  exported(8, 101, 'fdo79738.docx', 'Keep the bottom page number gallery and normalize its empty unique flag', (doc, stage) => {
    assert.equal(controls(doc)[0]?.kind, 'gallery');
    if (stage === 'saved') gallery(doc, 'Bottom');
  }),
  {
    file: root + 'extras/docbookexport/data/tdf91095.docx', issue: 'tdf#91095',
    source: upstream + 'extras/docbookexport/docbookexport.cxx#L35',
    title: 'The last page number gallery wins when the footer declares two',
    check(doc, stage) {
      assert.match(controls(doc)[0]?.extra ?? '', /Top of Page/);
      if (stage === 'saved') gallery(doc, 'Top');
    },
  },
  {
    file: root + 'writerfilter/dmapper/data/sdt-run-rich-text.docx', issue: 'SdtHelper',
    source: upstream + 'writerfilter/dmapper/SdtHelper.cxx#L35',
    title: 'Keep the two differently sized runs in a single rich text control',
    check(doc) {
      const items = controls(doc);
      assert.deepEqual(items.map((item) => item.kind), ['richText']);
      const p = doc.body.blocks[0]!;
      assert.ok(isParagraph(p));
      assert.deepEqual(p.content.filter(({ text }) => text).map((r) => [r.text, r.props.size]), [['aaa', undefined], ['bbb', 24]]);
    },
  },
  {
    file: root + 'extras/uiwriter/data/tdf151548_tabNavigation.docm', issue: 'tdf#151548',
    source: upstream + 'extras/uiwriter/uiwriter4.cxx#L1622',
    title: 'Keep four legacy fields and three unchecked content controls in the macro-enabled document',
    check(doc, stage) {
      const formFields = [...embedsIn(doc.body)].filter(({ embed }) => embed.type === 'fieldStart' && embed.form);
      assert.equal(formFields.length, 4);
      const items = controls(doc);
      assert.deepEqual(items.map((item) => [item.kind, item.checked]), Array(3).fill(['checkbox', false]));
      if (stage === 'saved') assert.ok(items.every((item) => !item.extra?.includes('tabIndex')));
    },
  },
];
