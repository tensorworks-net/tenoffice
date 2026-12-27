import assert from 'node:assert/strict';
import type { Item, Page, Scene } from '../../src/core/paint/scene.ts';
import { plainText } from '../../src/core/text/text.ts';
import type { WordDocument } from '../../src/word/model.ts';
import type { Example } from './example.ts';

const path = 'libreoffice/sw/qa/core/header_footer/data/';
const upstream = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/sw/qa/core/header_footer/HeaderFooterTest.cxx#L';
const items = (scene: Scene): Item[] => scene.flatMap((item) => item.type === 'group' ? items(item.items) : [item]);
const text = ({ scene }: Page): string => items(scene).map((item) => item.type === 'text' && (item.fill || item.stroke) ? item.text : '').join('');

function alternating(format: 'docx' | 'odt'): Example<WordDocument> {
  return {
    file: path + 'tdf135216_evenOddFooter.' + format, issue: 'tdf#135216', office: format === 'odt',
    source: upstream + (format === 'docx' ? '536-L572' : '574-L612'),
    title: 'Start at page 2 and alternate the left footer and first right footer',
    async check(_doc, _stage, pages) {
      const shown = (await pages()).map(text);
      assert.equal(shown.length, 4);
      assert.match(shown[0]!, /^even page.*2$/);
      assert.deepEqual(shown.slice(1), ['odd page - first footer3', 'even page4', 'odd page - first footer5']);
    },
  };
}

export const wordHeaders: readonly Example<WordDocument>[] = [
  alternating('docx'), alternating('odt'),
  {
    file: path + 'tdf69635.docx', issue: 'tdf#69635', source: upstream + '614-L632',
    title: 'Keep the inactive left header without showing it on the second page',
    async check(doc, _stage, pages) {
      assert.equal(plainText(doc.headers[doc.section.headers!.even!]!), 'left');
      assert.ok(!doc.settings.evenAndOddHeaders);
      assert.deepEqual((await pages()).map(text), ['1st', 'right', 'right']);
    },
  },
  {
    file: path + 'tdf112694.docx', issue: 'tdf#112694', source: upstream + '438-L452',
    title: 'Leave a first-page header inactive when the title-page switch is absent',
    async check(doc, _stage, pages) {
      assert.equal(plainText(doc.headers[doc.section.headers!.first!]!), 'header');
      assert.ok(!doc.section.firstPageDiffers);
      assert.deepEqual((await pages()).map(text), ['body']);
    },
  },
  {
    file: path + 'fdo65655.docx', issue: 'fdo#65655', source: upstream + '378-L406',
    title: 'Respect separate odd and even footers even when the even one is blank',
    async check(doc, _stage, pages) {
      assert.ok(doc.settings.evenAndOddHeaders);
      assert.deepEqual((await pages()).map((p) => text(p).includes('This is the ODD header')), [true, false, true, false]);
    },
  },
  {
    file: path + 'fdo66145.docx', issue: 'fdo#66145', source: upstream + '253-L275',
    title: 'An empty first-page footer leaves the distinct first header in place',
    async check(_doc, _stage, pages) {
      const shown = (await pages()).map(text);
      assert.equal(shown.length, 3);
      assert.match(shown[0]!, /This is the FIRST page header\./);
      for (const page of shown.slice(1)) assert.match(page, /This is the header for the REST OF THE FILE\./);
    },
  },
  {
    file: path + 'cont-sect-break-header-footer.docx', issue: 'testContSectBreakHeaderFooter', source: upstream + '454-L486',
    title: 'Apply a continuous section’s footer on the following page and inherit the regular header',
    async check(_doc, _stage, pages) {
      const shown = (await pages()).map(text);
      assert.equal(shown.length, 3);
      assert.match(shown[0]!, /First page header, section 1First page footer, section 1/);
      assert.match(shown[1]!, /First page header, section 2First page footer, section 2/);
      assert.match(shown[2]!, /Header, section 2Footer, section 3/);
    },
  },
  {
    file: path + 'tdf166205_first_page_header_footer_visible.docx', issue: 'tdf#166205', source: upstream + '512-L534',
    title: 'Keep both ends of a tall first-page header and the first footer visible',
    async check(_doc, _stage, pages) {
      const shown = (await pages()).map(text);
      assert.equal(shown.length, 2);
      assert.match(shown[0]!, /HEADER TOP #1HEADER BOTTOM #1THIS IS FOOTER #1/);
      assert.doesNotMatch(shown[1]!, /HEADER TOP #1|THIS IS FOOTER #1/);
    },
  },
  ...(['57155', '129582'] as const).map((id): Example<WordDocument> => ({
    file: path + 'tdf' + id + '.docx', issue: 'tdf#' + id, source: upstream + (id === '57155' ? '408-L421' : '423-L436'),
    title: id === '57155' ? 'Paint the repeated header and footer pictures on the second page' : 'Paint the footer picture on the second page',
    async check(_doc, _stage, pages) {
      const images = (await pages()).map((p) => items(p.scene).filter((item) => item.type === 'image').length);
      assert.deepEqual(images, id === '57155' ? [2, 2] : [1, 1]);
    },
  })),
];
