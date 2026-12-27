// Earlier files differ from today's QA examples, including the original issue attachments.
import assert from 'node:assert/strict';
import type { TextField } from '../../src/core/drawing/model.ts';
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
import { naturalSize, sniff } from '../../src/core/image/sniff.ts';
import { sceneBounds } from '../../src/core/paint/bounds.ts';
import { imagesIn, loadImages } from '../../src/core/paint/images.ts';
import { plainText } from '../../src/core/text/text.ts';
import { himetric } from '../../src/core/units.ts';
import { fitting, loadPainters } from '../../src/slides/layout/index.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { sheetOf } from '../../src/slides/resolve/index.ts';
import type { Example } from './example.ts';
import { exported, folder, painted, paragraphs, shape } from './slides-qa.ts';

const core = 'https://github.com/LibreOffice/core/blob/';
const fields = 'libreoffice-7.2.7.2/sd/qa/unit/data/';
const formats = core + '8d71d29d553c0f7dcbfa38fbfda25ee34cce99a2/sd/qa/unit/export-tests-ooxml2.cxx#L';
const smart = 'libreoffice-7.6.7.2/sd/qa/unit/data/pptx/';
const imported = core + 'dd47e4b30cb7dab30588d6c79c651f218165e3c5/sd/qa/unit/import-tests-smartart.cxx#L';
const emf = 'vcl/qa/cppunit/pdfexport/';
const slide = (doc: Presentation) => doc.slides[0]!;

function comment(doc: Presentation, text: string) {
  const list = slide(doc).comments;
  assert.equal(list?.length, 1);
  const note = list[0]!;
  assert.equal(plainText(note.text), text);
  assert.equal(doc.commentAuthors?.[note.author]?.initials, 'RH');
  // Numbered PowerPoint comments use eighths of a point.
  assert.deepEqual([Math.round(note.x! * 8), Math.round(note.y! * 8)], [2032, 1029]);
}

// PDF object counts depend on the exporter. Inspect the two embedded vector pictures
// on the page and their chemical labels, including the Unicode in the EMF copy.
const diagrams: Example<Presentation>['check'] = async (doc, _stage, pages) => {
  const printed = await pages();
  assert.equal(printed.length, 1);
  const ids = imagesIn(printed[0]!.scene);
  assert.equal(ids.size, 2);
  const images = await loadImages(doc.media, ids, { fonts: fixedFonts() });
  const labels = Array.from(ids, (id) => {
    const picture = images.get(id);
    assert.ok(picture?.scene && picture.media.type === 'image/x-emf');
    const bounds = sceneBounds(picture.scene);
    assert.ok(bounds.width > picture.width * 0.9 && bounds.height > picture.height * 0.9);
    return painted(picture.scene).map(({ text }) => text).join('');
  });
  assert.deepEqual(labels, ['R3CBrR3C++Br-慢异裂', 'R3C++OH2R3COH2－H+R3COH+快']);
};

function field(doc: Presentation, index: number) {
  const run = paragraphs(shape(doc, 0, index))[0]!.content[0]!;
  assert.ok(run.embed?.type === 'field');
  return (run.embed as TextField).field;
}

export const slideReleases: readonly Example<Presentation>[] = [
  {
    file: 'libreoffice-25.2.7.2/sd/qa/unit/data/odp/tdf133502.odp', issue: 'tdf#133502', office: true,
    source: core + '5cbfd1ab6520636bb5f7b99185aa69bd7456825d/sd/qa/unit/export-tests-ooxml2.cxx#L983',
    title: 'The comment from attachment 161399 keeps its text, initials and position',
    check(doc) { comment(doc, 'Test for creator-initials'); },
  },
  {
    file: folder + 'odp/tdf133502.odp', issue: 'tdf#133502', source: exported(2, 1009), office: true,
    title: 'The updated comment also preserves angle brackets, ampersand and both quotes',
    check(doc) { comment(doc, 'Test for creator-initials\n< > & " \''); },
  },
  {
    file: 'libreoffice-7.4.7.2/' + emf + 'data/tdf145873.pptx', issue: 'tdf#145873',
    source: core + '723314e595e8007d3cf785c16538505a1c878ca5/' + emf + 'pdfexport.cxx#L3674',
    title: 'Both reaction diagrams from attachment 176495 show their original Chinese labels',
    check: diagrams,
  },
  {
    file: 'libreoffice/' + emf + 'data/tdf145873.pptx', issue: 'tdf#145873',
    source: core + '3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/' + emf + 'pdfexport3.cxx#L1339',
    title: 'The revised PPTX retains the complete EMF reactions on the page',
    check: diagrams,
  },
  {
    file: fields + 'odp/numfmt.odp', issue: 'testDatetimeFieldNumberFormat', source: formats + 815, office: true,
    title: 'The two AM/PM fields differ by seconds and the fixed time stays fixed',
    check(doc) {
      assert.equal(field(doc, 5), 'datetime12');
      assert.equal(field(doc, 6), 'datetime13');
      assert.equal(paragraphs(shape(doc, 0, 4))[0]!.content[0]!.text, '17:04');
    },
  },
  {
    file: fields + 'pptx/numfmt.pptx', issue: 'testDatetimeFieldNumberFormatPPTX', source: formats + 829,
    title: 'The four clock fields keep 12-hour or 24-hour display with or without seconds',
    check(doc) {
      assert.deepEqual([3, 4, 5, 6].map((i) => field(doc, i)), ['datetime11', 'datetime10', 'datetime12', 'datetime13']);
    },
  },
  {
    file: fields + 'pptx/slidenum_field.pptx', issue: 'testSlideNumberFieldPPTX', source: formats + 855,
    title: 'The slide number in the 7.2 sample stays editable as a field',
    check(doc) { assert.equal(field(doc, 0), 'slidenum'); },
  },
  {
    file: 'libreoffice-24.8.7.2/sd/qa/unit/data/pptx/shape-soft-edges.pptx', issue: 'testShapeSoftEdgeEffect',
    source: core + 'e07d0a63a46349d29051da79b1fde8160bab2a89/sd/qa/unit/export-tests-ooxml4.cxx#L572',
    title: 'The soft edge effect on the first shape has an 18-point radius',
    check(doc) { assert.equal(shape(doc).effects?.softEdge?.radius, 18); },
  },
  {
    file: 'libreoffice-7.5.9.2/sd/qa/unit/data/pptx/tdf152070.pptx', issue: 'tdf#152070',
    source: core + 'cdeefe45c17511d326101eed8008ac4092f278a9/sd/qa/unit/import-tests.cxx#L2007',
    title: 'The tiled background begins 50% across and 83% down a scaled image',
    check(doc) {
      const bg = slide(doc).background;
      assert.ok(bg && 'fill' in bg && bg.fill.type === 'image' && bg.fill.media && bg.fill.tile);
      const size = naturalSize(sniff(doc.media[bg.fill.media]!.data)!);
      const { x, y, scaleX, scaleY } = bg.fill.tile;
      assert.equal(Math.round(x! * 100 / (size.width * scaleX!)), 50);
      assert.equal(Math.round(y! * 100 / (size.height * scaleY!)), 83);
    },
  },
  {
    file: smart + 'tdf148665.pptx', issue: 'tdf#148665', source: imported + 220,
    title: 'The first of three SmartArt labels keeps its initial empty paragraph',
    async check(doc) {
      const first = slide(doc).shapes[0];
      assert.ok(first?.type === 'diagram' && first.content);
      const fit = fitting({ fonts: fixedFonts(), ...await loadPainters(doc) });
      const items = fit.diagram!(first, sheetOf(doc, slide(doc)));
      const expected = ['\nFufufu', 'Susu', 'Sasa Haha'];
      assert.deepEqual(first.content.points.map(({ text }) => plainText(text)), expected);
      assert.deepEqual(items.map((item) => item.type === 'shape' && item.text && plainText(item.text)), expected);
    },
  },
  {
    file: smart + 'tdf148921.pptx', issue: 'tdf#148921', source: imported + 234,
    title: 'The nested diagram draws one inset item without duplicating shapes',
    check(doc) {
      const group = slide(doc).shapes[0];
      assert.ok(group?.type === 'group' && group.children.length === 2);
      const diagram = group.children[1];
      assert.ok(diagram?.type === 'diagram' && diagram.frame);
      // Impress counts a background shape. Here the frame is the background.
      assert.equal(diagram.shapes?.length, 1);
      const child = diagram.shapes[0]!.frame!;
      assert.ok(child.x > 0 && child.y > 0);
      assert.ok(child.width < diagram.frame.width && child.height < diagram.frame.height);
    },
  },
  {
    file: smart + 'tdf149551_SmartArt_Pie.pptx', issue: 'tdf#149551', source: imported + 1605,
    title: 'The first pie label uses the transformed text box and its four insets',
    check(doc) {
      const pie = slide(doc).shapes[0];
      assert.ok(pie?.type === 'diagram' && pie.frame);
      const part = pie.shapes?.find((shape) => shape.type === 'shape' && shape.text);
      assert.ok(part?.type === 'shape' && part.textFrame && part.body);
      const { textFrame: box, body } = part, x = pie.frame.x + box.x, y = pie.frame.y + box.y;
      const edges = [x + body.insetLeft!, y + body.insetTop!, x + box.width - body.insetRight!, y + box.height - body.insetBottom!];
      for (const [i, expected] of [12658, 5073, 15627, 7990].entries()) {
        assert.ok(Math.abs(edges[i]! - himetric(expected)) <= himetric(4));
      }
    },
  },
];
