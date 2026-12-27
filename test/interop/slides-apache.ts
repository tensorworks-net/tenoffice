// Reproduce Apache OpenOffice's Impress GUI tests with document edits and the slide show renderer.
import assert from 'node:assert/strict';
import { applyAll } from '../../src/core/document/op.ts';
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
import { plainText } from '../../src/core/text/text.ts';
import { selectSlides } from '../../src/slides/edit/context.ts';
import { footersOf, setFooters } from '../../src/slides/edit/footers.ts';
import { settled } from '../../src/slides/edit/settle.ts';
import { loadPainters } from '../../src/slides/layout/index.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { odp } from '../../src/slides/odp/index.ts';
import { ppt } from '../../src/slides/ppt/index.ts';
import { pptx } from '../../src/slides/pptx/index.ts';
import { click, currentSlide, next, paintShow, pointAt, startShow } from '../../src/slides/show/index.ts';
import type { Example } from './example.ts';
import { render } from './slides-pixels.ts';

const folder = 'openoffice/test/testgui/data/';
const qa = 'https://github.com/apache/openoffice/blob/085a44c2023a98250ef1ad97f49ab703c89f5773/test/testgui/source/';
const header = qa + 'fvt/gui/sd/headerandfooter/DocumentWithHeaderFooter.java#L';

function footers(file: string, issue: string, line: number, date: string, footer: string): Example<Presentation> {
  const legacy = file.endsWith('.ppt');
  function verify(doc: Presentation, numbered: boolean) {
    assert.equal(doc.slides.length, 2);
    for (const slide of doc.slides) {
      const items = footersOf(slide);
      assert.equal(plainText(items.date!), date);
      assert.equal(plainText(items.footer!), footer);
      assert.equal(!!items.slideNumber, numbered);
    }
  }
  return {
    file: folder + 'sd/' + file, issue, source: header + line, office: true,
    title: 'Removing all slide numbers keeps the fixed date and footer on both slides',
    async check(doc, stage) {
      verify(doc, true);
      const edit = setFooters(doc, selectSlides(0), { slideNumber: false }, { all: true });
      const changed = applyAll(doc, settled(doc, edit).ops);
      const codec = stage === 'office' ? pptx : legacy ? ppt : odp;
      const saved = await codec.read!(await codec.write!(changed));
      verify(saved, false);
      if (legacy && stage === 'read') verify(await odp.read!(await odp.write!(saved)), false);
    },
  };
}

export const slideApache: readonly Example<Presentation>[] = [
  footers('AOO3.4HeaderFooter.odp', 'testOpenAOO34WithHeaderFooter', 65, 'fixed date', 'footer test'),
  footers('gfdd.ppt', 'testOpenPPTWithHeaderFooter', 100, 'testdte', 'yesy'),
  {
    file: folder + 'bvt/slideshow.odp', issue: 'testSlideShow', source: qa + 'bvt/gui/BasicFunctionTest.java#L287', office: true,
    title: 'The slide show advances through red, green and blue rectangles and ends on the last click',
    async check(doc) {
      const environment = { fonts: fixedFonts(), ...await loadPainters(doc) }, { width, height } = doc;
      let state = startShow(doc, 0);
      for (const [index, rgb] of [[255, 0, 0], [0, 255, 0], [0, 0, 255]].entries()) {
        const now = 3 + 2 * index;
        const scene = paintShow(doc, state, now, environment);
        const bitmap = await render(doc, { width, height, scene }, undefined, 320, 240);
        assert.deepEqual([...bitmap.getImageData(160, 120, 1, 1).data], [...rgb, 255]);
        const spot = pointAt(doc, state, width / 2, height / 2, now, environment);
        state = index === 1 ? next(doc, state, now) : click(doc, state, spot, now);
      }
      assert.equal(currentSlide(doc, state), undefined);
    },
  },
  {
    file: folder + 'pvt/slideshow.odp', issue: 'slideShow', source: qa + 'pvt/gui/Benchmark.java#L174', office: true,
    title: 'The first full-screen picture is green at the top center on starting the show',
    async check(doc) {
      const scene = paintShow(doc, startShow(doc, 0), 1, { fonts: fixedFonts(), ...await loadPainters(doc) });
      const bitmap = await render(doc, { width: doc.width, height: doc.height, scene }, 'image/png', 320, 240);
      assert.deepEqual([...bitmap.getImageData(160, 2, 2, 2).data], Array(4).fill([0, 255, 0, 255]).flat());
    },
  },
];
