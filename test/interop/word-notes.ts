import assert from 'node:assert/strict';
import { plainText, type RichText } from '../../src/core/text/text.ts';
import type { Note, WordDocument } from '../../src/word/model.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

type Case = Example<WordDocument>;
const source = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';
const suite = 'sw/qa/extras/ooxmlexport/';
function docx(number: number, line: number, id: number, title: string, check: Case['check'], suffix = ''): Case {
  return {
    file: 'libreoffice/' + suite + 'data/tdf' + id + suffix + '.docx', issue: 'tdf#' + id,
    source: source + suite + 'ooxmlexport' + number + '.cxx#L' + line, title, check,
  };
}

const notes = (doc: WordDocument) => Array.from(embedsIn(doc.body), ({ embed }) => embed)
  .filter((e): e is Note => e.type === 'footnote' || e.type === 'endnote');
const content = (n: Note) => plainText(n.content, () => '');
const six = ['1', '2', '3', '4.', '5', ' 6'].map((n) => 'Footnote for pg' + n);
const ordered = (texts: string[]): Case['check'] => (doc) => assert.deepEqual(notes(doc).map((n) => content(n).trim()), texts);

const chartInLastNote = (count: number): Case['check'] => (doc) => {
  const charts = (story: RichText) => [...embedsIn(story)].filter(({ embed }) => embed.type === 'drawing' && embed.drawing.type === 'chart');
  assert.equal(charts(doc.body).length, 0);
  const all = notes(doc);
  assert.equal(all.length, count);
  assert.equal(all.flatMap((note) => charts(note.content)).length, 1);
  assert.equal(charts(all.at(-1)!.content).length, 1);
};

export const wordNotes: readonly Case[] = [
  {
    file: 'libreoffice/sw/qa/extras/rtfimport/data/footnote-in-text-box.rtf', issue: 'Writer RTF import',
    source: 'https://github.com/LibreOffice/core/commit/3e219f1f7a376e0045245fb7b2f1d4495d0c4be6', office: true,
    title: 'A note inside a text box becomes bracketed text on DOCX conversion',
    check(doc, stage) {
      const drawing = [...embedsIn(doc.body)].map((i) => i.embed).find((e) => e.type === 'drawing')!.drawing;
      assert.ok(drawing.type === 'shape' && drawing.text);
      if (stage === 'office') {
        assert.equal(plainText(drawing.text), 'frame text [note text]');
        assert.equal(notes(doc).length, 0);
      } else {
        assert.equal(plainText(drawing.text), 'frame text');
        assert.equal(notes(doc)[0]!.type, 'endnote');
        assert.equal(content(notes(doc)[0]!).trim(), 'note text');
      }
    },
  },
  {
    file: 'libreoffice/sw/qa/extras/odfimport/data/nested_footnote.fodt', issue: 'tdf#163974',
    source: source + 'sw/qa/extras/odfimport/odfimport.cxx#L1792', office: true,
    title: 'The inner footnote stays readable beside the outer note after DOCX conversion',
    check(doc, stage) {
      const [outer] = notes(doc);
      assert.equal(outer!.type, 'footnote');
      if (stage === 'office') assert.match(content(outer!), /semper\. \[Proin luctus .*posuere\.\]$/);
      else assert.ok([...embedsIn(outer!.content)].some(({ embed }) => embed.type === 'footnote'));
    },
  },
  docx(19, 301, 87460, 'An endnote attached inside a table stays in that cell', (doc) => {
    const table = [...embedsIn(doc.body)].map((item) => item.embed).find((e) => e.type === 'table')!;
    const refs = table.rows.flatMap((r) => r.cells.flatMap((c) => [...embedsIn(c.content)].filter((x) => x.embed.type === 'endnote')));
    assert.equal(refs.length, 1);
    assert.equal(content(notes(doc)[0]!).trim(), 'endnote');
  }),
  docx(3, 70, 92470, 'The four footnotes retain the setting to restart numbering on each page', (doc) => {
    assert.equal(doc.settings.footnotes?.restart, 'page');
    assert.equal(notes(doc).length, 4);
  }, '_footnoteRestart'),
  docx(24, 513, 105095, 'The tab after the automatic footnote number survives', (doc) => {
    assert.equal(content(notes(doc)[0]!), '\tfootnote');
  }),
  docx(24, 985, 115557, 'The chart appears once in the second footnote', chartInLastNote(2)),
  {
    file: 'libreoffice/chart2/qa/extras/data/docx/tdf115558_footnote_chart.docx', issue: 'tdf#115558',
    source: source + 'chart2/qa/extras/chart2export.cxx#L667',
    title: 'The third footnote still owns its chart after saving', check: chartInLastNote(3),
  },
  docx(5, 443, 121441, 'The symbol in the footnote has no extra automatic number', (doc) => {
    const [note] = notes(doc);
    assert.equal(note!.mark, '\uf0a7');
    assert.equal(content(note!).trim(), note!.mark);
    assert.ok(![...embedsIn(note!.content)].some(({ embed }) => embed.type === 'noteMark'));
  }),
  docx(5, 669, 123262, 'Separator text stays separate from the four footnotes', (doc) => {
    const list = notes(doc);
    assert.equal(list.length, 4);
    assert.equal(content(list[0]!), ' Microsoft Office.');
    assert.equal(list[1]!.content.blocks.length, 2);
    assert.match(plainText(doc.noteSeparators!.footnote!.first!), /Text in footnote separator/);
  }, '_textFootnoteSeparators'),
  docx(23, 396, 141172, 'Both endnotes retain their tables', (doc) => {
    const list = notes(doc);
    assert.equal(list.length, 2);
    for (const note of list) {
      assert.equal(note.type, 'endnote');
      assert.equal(note.content.blocks.filter((b) => b.type === 'table').length, 1);
    }
  }),
  docx(23, 406, 141548, 'Text in the run containing the endnote reference survives with its line break', (doc) => {
    assert.match(content(notes(doc)[1]!), /another endnote\vnew line/);
  }),
  docx(23, 418, 143399, 'Endnotes and footnotes in the same document keep their own text', (doc) => {
    const list = notes(doc);
    assert.deepEqual(list.map((n) => n.type), ['endnote', 'footnote', 'footnote']);
    assert.deepEqual(list.map((n) => content(n).trim()), ['Endnotes', 'Footnotes_graphic2', 'Footnotes_graphic']);
  }),
  docx(23, 437, 143583, 'The four footnotes retain their closing paragraphs', (doc) => {
    assert.deepEqual(notes(doc).map((note) => note.content.blocks.length), [2, 2, 3, 3]);
  }, '_emptyParaAtEndOfFootnote'),
  docx(23, 542, 146346, 'Eight tables in the footnotes fit with the body on one page', async (doc, _stage, pages) => {
    assert.equal(notes(doc).filter((note) => note.content.blocks.some((b) => b.type === 'table')).length, 8);
    assert.equal((await pages()).length, 1);
  }),
  docx(23, 452, 152203, 'Six footnotes follow the order of the references in the body', ordered(six)),
  docx(23, 470, 152506, 'The notes on pages five and six stay in order despite nonconsecutive IDs', ordered(six.slice(4))),
  // Word 2021 refuses the dangling IDs on normal open. With repair, it leaves the three unmatched notes blank.
  // Writer pairs unmatched references with the remaining notes in numeric order.
  docx(23, 488, 153255, 'Word repair keeps all six references and uses only matching footnote IDs',
    ordered(['', ...six.slice(1, 4), '', ''])),
  docx(23, 524, 153804, 'The two remaining footnotes both retain their text', ordered(six.slice(4))),
  docx(21, 777, 171002, 'The first of two endnotes retains its body text', (doc) => {
    const list = notes(doc);
    assert.deepEqual(list.map((n) => n.type), ['endnote', 'endnote']);
    assert.equal(content(list[0]!), 'SSSS');
  }),
];
