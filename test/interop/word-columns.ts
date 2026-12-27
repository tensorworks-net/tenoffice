import assert from 'node:assert/strict';
import type { Scene } from '../../src/core/paint/scene.ts';
import { plainText } from '../../src/core/text/text.ts';
import type { WordDocument } from '../../src/word/model.ts';
import { allSections } from '../../src/word/sections.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

const painted = (scene: Scene): string => scene.map((item) => item.type === 'group' ? painted(item.items)
  : item.type === 'text' && (item.fill || item.stroke) ? item.text : '').join('');

export const wordColumns: readonly Example<WordDocument>[] = [
  {
    file: 'libreoffice/sw/qa/core/data/rtf/pass/forcepoint-105.rtf', issue: 'ForcePoint#105', office: true,
    source: 'https://github.com/LibreOffice/core/commit/f6bbd43dc254755c0394473a871f240492abf1e7',
    title: 'Recover a field crossing a footer cell and keep the text in columns that Word cannot print',
    async check(doc, _stage, pages) {
      const [first] = allSections(doc);
      const footer = doc.headers[first!.footers!.default!]!;
      const codes = [...embedsIn(footer)].flatMap(({ embed }) => embed.type === 'fieldStart' ? [embed.instruction.toUpperCase()] : []);
      assert.deepEqual(codes, ['NUMPAGES']);
      assert.match(plainText(footer), /_tabsnoovrlp1 \^clwWidth6300/);
      assert.match(plainText(doc.body), /Price Each/);
      // The Word 2021 reference PDF has the broken outer code as text. Only NUMPAGES computes.
      const laid = await pages();
      assert.equal(laid.length, 2);
      for (const page of laid) {
        const shown = painted(page.scene).replace(/\s+/g, '');
        assert.match(shown, /ifpage1=2/);
        assert.doesNotMatch(shown, /PriceEach/);
      }
    },
  },
  {
    file: 'libreoffice/sw/qa/extras/ooxmlexport/data/tdf76683_negativeTwipsMeasure.docx', issue: 'tdf#76683',
    source: 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sw/qa/extras/ooxmlexport/ooxmlexport11.cxx#L259-L268',
    title: 'Keep the wide first column and recognize the negative second width as missing',
    async check(doc, _stage, pages) {
      // Writer checks that the negative value did not become a very large width.
      // Word 2021 treats -1 like an omitted width and does not print a second column.
      const widths = doc.section.columns?.widths;
      assert.equal(widths?.length, 2);
      assert.equal(widths![0]!.width, 9406 / 20);
      assert.equal(widths![1]!.missing, true);
      const laid = await pages();
      assert.equal(laid.length, 1);
      assert.match(painted(laid[0]!.scene).replace(/\s+/g, ''), /Fehler:.*ausmeinerSichtja/);
    },
  },
];
