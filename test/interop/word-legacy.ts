import assert from 'node:assert/strict';
import { toPdf } from '../../src/core/paint/pdf.ts';
import type { Scene } from '../../src/core/paint/scene.ts';
import type { WordDocument } from '../../src/word/model.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

const painted = (scene: Scene): string => scene.map((item) => item.type === 'group' ? painted(item.items)
  : item.type === 'text' && (item.fill || item.stroke) ? item.text : '').join('');

export const wordLegacy: readonly Example<WordDocument>[] = [
  {
    file: 'libreoffice/vcl/qa/cppunit/pdfexport/data/forcepoint80-1.rtf', issue: 'ForcePoint#80', office: true,
    source: 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/vcl/qa/cppunit/pdfexport/pdfexport.cxx#L2431-L2436',
    title: 'PDF export completes and the layout shows the body table and values around a damaged cell boundary',
    async check(doc, _stage, pages) {
      const table = [...embedsIn(doc.body)].map(({ embed }) => embed).find((e) => e.type === 'table');
      assert.deepEqual(table?.rows.map((row) => row.cells.length), [3, 3, 3, 3, 3, 3]);
      const laid = await pages();
      const text = laid.map(({ scene }) => painted(scene)).join('').replace(/\s+/g, '');
      assert.match(text, /Planavimo.*Prognozavimo.*Galimybiųįžvelgimo/);
      // The last note's table has a damaged \cell between these values. Both numbers should survive.
      assert.match(text, /00\.41.?1\.22/);
      const pdf = toPdf(laid);
      assert.match(Buffer.from(pdf.subarray(-32)).toString('ascii'), /%%EOF\s*$/);
    },
  },
];
