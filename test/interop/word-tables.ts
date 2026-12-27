import assert from 'node:assert/strict';
import { plainText } from '../../src/core/text/text.ts';
import type { Table, WordDocument } from '../../src/word/model.ts';
import type { Example } from './example.ts';

const file = 'libreoffice/sw/qa/extras/';
const source = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sw/qa/extras/';
const firstRows = (doc: WordDocument) => doc.body.blocks.flatMap((block) => block.type === 'table' ? [(block as Table).rows[0]!.cells] : []);

export const wordTables: readonly Example<WordDocument>[] = [
  {
    file: file + 'ooxmlexport/data/fdo65090.docx', issue: 'fdo#65090', source: source + 'ooxmlexport/ooxmlexport10.cxx#L394-L402',
    title: 'The two cells of the first row form one cell spanning both columns',
    check(doc) {
      const [cells] = firstRows(doc);
      assert.deepEqual(cells?.map(({ content, props }) => [plainText(content), props.span]), [['a', 2]]);
    },
  },
  {
    file: file + 'rtfexport/data/fdo65090.rtf', issue: 'fdo#65090', office: true, source: source + 'rtfexport/rtfexport5.cxx#L756-L775',
    title: 'The merged cell and its neighbor leave one separator in the first row',
    check(doc) {
      const [cells] = firstRows(doc);
      assert.deepEqual(cells?.map(({ content }) => plainText(content)), ['a', 'b']);
    },
  },
  {
    file: file + 'rtfimport/data/tdf117403.rtf', issue: 'tdf#117403', office: true, source: source + 'rtfimport/rtfimport2.cxx#L595-L609',
    title: 'A1 retains its solid bottom border over the full merge',
    check(doc) {
      const [cells] = firstRows(doc);
      assert.equal(cells?.length, 1);
      // Word 2021 opens a one-twip border at its minimum of two eighths of a point.
      assert.deepEqual(cells[0]!.props.borders?.bottom, { style: 'single', width: 0.25, color: { auto: true } });
    },
  },
  {
    file: file + 'rtfexport/data/fdo68779.rtf', issue: 'fdo#68779', office: true, source: source + 'rtfexport/rtfexport5.cxx#L777-L844',
    title: 'All four tables keep their borders when the RTF omits the width',
    check(doc) {
      const rows = firstRows(doc);
      assert.equal(rows.length, 4);
      for (const [i, style] of ['single', 'dotted', 'double', 'thinThickMediumGap'].entries()) {
        const edges = rows[i]![0]!.props.borders;
        for (const side of ['top', 'start', 'bottom', 'end'] as const) {
          assert.deepEqual(edges?.[side], { style, width: 0.75, color: { auto: true } });
        }
      }
    },
  },
];
