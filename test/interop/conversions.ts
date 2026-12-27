import assert from 'node:assert/strict';
import type { WordDocument, Workbook } from '../../src/index.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

const calc = 'libreoffice/sc/qa/';
const issue = (id: number) => 'https://bugs.documentfoundation.org/show_bug.cgi?id=' + id;

export const conversions: readonly Example<Workbook>[] = [
  {
    file: calc + 'unit/data/ods/tdf79998.ods', issue: 'tdf#79998', source: issue(79998), office: true,
    title: 'The formula follows the long sheet name when XLSX shortens it to 31 characters',
    check(book, stage) {
      const name = 'Utilities (FX Kurse, Kreditkarten etc)';
      const expected = stage === 'office' ? name.slice(0, 31) : name;
      assert.equal(book.sheets[1]?.name, expected);
      assert.equal(book.sheets[0]!.grid.cell(0, 0)?.formula, "'" + expected + "'!A1");
    },
  },
  {
    file: calc + 'unit/data/ods/tdf134161.ods', issue: 'tdf#134161', source: issue(134161), office: true,
    title: 'Both sheets load and retain adjacent vertical merges through column AA',
    check(book) {
      assert.equal(book.sheets.length, 2);
      for (const sheet of book.sheets) {
        assert.equal(sheet.merges?.length, 26);
        for (const column of ['W', 'X', 'Y', 'Z', 'AA']) assert.ok(sheet.merges?.includes(column + '5:' + column + '6'));
      }
    },
  },
  {
    file: calc + 'uitest/data/tdf165658.csv', issue: 'tdf#165658', source: issue(165658), office: true,
    title: 'The semicolon-delimited lap log retains the time including seconds',
    check(book) {
      const { grid } = book.sheets[0]!;
      assert.equal(grid.cell(0, 17)?.value, 'Standard deviation');
      assert.equal(grid.used?.bottom, 3);
      const time = grid.cell(1, 1)?.value;
      assert.ok(typeof time === 'number');
      assert.equal(Math.round(time * 86400), 45223 * 86400 + 14 * 3600 + 5 * 60 + 15);
    },
  },
  {
    file: calc + 'unit/data/xls/forum-mso-de-49320.xls', issue: 'cool#16026', office: true,
    source: 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sc/qa/unit/subsequent_export_test4.cxx#L1565',
    title: 'A missing user-defined function retains its argument instead of becoming an empty add-in name',
    check(book) {
      const cell = book.sheets[0]!.grid.cell(2, 0);
      assert.equal(cell?.formula, '#REF!(SUM(A1:A2))');
      assert.deepEqual(cell.value, { error: '#REF!' });
    },
  },
];

export const pictures: Example<WordDocument> = {
  file: 'openoffice/main/writerfilter/qa/documents/docx/pictures/i97645 New example.docx', issue: 'i#97645',
  source: 'https://github.com/apache/openoffice/blob/085a44c2023a98250ef1ad97f49ab703c89f5773/main/writerfilter/qa/documents/docx/pictures/i97645%20New%20example.docx',
  title: 'The inline image and two floating pictures keep their distinct placements and shared image data',
  check(doc) {
    const images = [...embedsIn(doc.body)].flatMap(({ embed }) => embed.type === 'drawing' && embed.drawing.type === 'picture'
      ? [{ media: embed.drawing.image.media, offset: embed.anchor?.x?.offset }] : []);
    assert.deepEqual(images.map((i) => i.offset), [undefined, 0, 1.45]);
    assert.notEqual(images[0]!.media, images[1]!.media);
    assert.equal(images[1]!.media, images[2]!.media);
    for (const image of images) assert.ok(image.media && doc.media[image.media]);
  },
};
