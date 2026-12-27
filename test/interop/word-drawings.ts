import assert from 'node:assert/strict';
import type { Shape } from '../../src/core/drawing/model.ts';
import type { Item, Scene } from '../../src/core/paint/scene.ts';
import { isParagraph, plainText } from '../../src/core/text/text.ts';
import type { WordDocument } from '../../src/word/model.ts';
import { drawingsIn, embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

const root = 'https://github.com/LibreOffice/core/blob/';
const suite = '/sw/qa/extras/ooxmlexport/', data = suite + 'data/';
const source = root + '3522c0c1d1b0d1ef3ab59d1e3b5622731611688c' + suite + 'ooxmlexport';
const shapes = (doc: WordDocument): Shape[] => [doc.body, ...Object.values(doc.headers)].flatMap((story) =>
  [...embedsIn(story)].flatMap(({ embed }) => embed.type === 'drawing' ? [...drawingsIn(embed.drawing)].filter((item) => item.type === 'shape') : []));
const leaves = (scene: Scene): Item[] => scene.flatMap((item) => item.type === 'group' ? leaves(item.items) : [item]);
const shown = (scene: Scene) => leaves(scene).map((item) => item.type === 'text' && (item.fill || item.stroke) ? item.text : '').join('');
const letters = (text: string) => text.normalize('NFKC').replace(/[^\p{L}\d]/gu, '');

const article: Example<WordDocument>['check'] = async (doc, _stage, pages) => {
  const linked = shapes(doc).filter((shape) => shape.textFlow);
  assert.deepEqual(linked.map((s) => s.textFlow!.part), [1, 0]);
  assert.equal(linked[0]!.textFlow!.id, linked[1]!.textFlow!.id);
  const text = letters(plainText(linked[1]!.text!));
  assert.ok(text.startsWith('Congratulations') && text.length > 3000);
  assert.equal(letters(shown((await pages())[0]!.scene)), text);
};

const watermark = (family: string): Example<WordDocument>['check'] => async (doc, _stage, pages) => {
  const [mark] = shapes(doc);
  assert.ok(mark?.body?.fromWordArt);
  assert.equal(mark.frame?.rotation, 315);
  assert.equal(plainText(mark.text!), 'SAMPLE');
  const first = mark.text!.blocks[0]!;
  assert.ok(isParagraph(first));
  assert.equal(first.content[0]!.props.font?.latin, family);
  const ink = leaves((await pages())[0]!.scene).flatMap((item) => item.type === 'path' && item.path.length ? [item.fill] : []);
  assert.deepEqual(ink, [{ type: 'solid', color: [192, 192, 192, 0.5] }]);
};

export const wordDrawings: readonly Example<WordDocument>[] = [
  {
    file: 'libreoffice' + data + 'tdf87348_linkedTextboxes.docx', issue: 'tdf#87348', source: source + '7.cxx#L1129-L1191',
    title: 'Thirteen VML text boxes form four chains despite their mixed order in the document',
    async check(doc, _stage, pages) {
      const boxes = shapes(doc);
      assert.equal(boxes.length, 13);
      const chains = Map.groupBy(boxes, (s) => s.textFlow?.id);
      assert.equal(chains.has(undefined), false);
      const order = [...chains.values()].map((chain) => {
        chain.sort((a, b) => a.textFlow!.part - b.textFlow!.part);
        assert.deepEqual(chain.map((s) => s.textFlow!.part), chain.map((_, i) => i));
        return chain.map((s) => Number(s.id.replace('_x0000_s', '')));
      });
      assert.deepEqual(order.sort((a, b) => a[0]! - b[0]!), [[1030, 1029], [1031, 1026, 1027], [1034, 1033, 1032], [1035, 1038, 1036, 1037, 1028]]);
      const { scene } = (await pages())[0]!;
      const digits = leaves(scene).flatMap((item) => item.type === 'text' && item.fill && /^\d$/.test(item.text) ? [item.text] : []);
      assert.deepEqual(digits.sort(), ['1', '2', '3', '4', '5']);
      assert.ok(letters(shown(scene)).includes('Moreconventionallyitisjustnormaltextthatflowsfromoneboxtoanother'));
    },
  },
  {
    file: 'libreoffice' + data + 'LinkedTextBoxes.docx', issue: 'fdo#77122', source: source + '7.cxx#L612-L620',
    title: 'The continuation precedes the article in DrawingML and the full article fits on one page', check: article,
  },
  {
    file: 'libreoffice-4.3.7.2' + data + 'LinkedTextBoxes.docx', issue: 'fdo#77122',
    source: root + '8a35821d8636a03b8bf4e15b48f59794652c68ba' + data + 'LinkedTextBoxes.docx',
    title: 'Additional shapes in the 4.3 article leave its two linked text frames intact', check: article,
  },
  {
    file: 'libreoffice' + data + 'TextFrameRotation.docx', issue: 'fdo#80894', source: source + '7.cxx#L964-L978',
    title: 'The frame carrying the three groups of digits retains its 270 degree rotation',
    check(doc) {
      const [frame] = shapes(doc);
      assert.equal(frame?.frame?.rotation, 270);
      assert.deepEqual(plainText(frame.text!).split(/\s+/), ['33333', '33333', '33333']);
    },
  },
  {
    file: 'libreoffice' + data + 'tdf159207_footerFramePrBorder.docx', issue: 'tdf#159207', source: source + '21.cxx#L756-L772',
    title: 'The footer frame keeps its half-point top border without acquiring a left border',
    check(doc) {
      const first = Object.values(doc.headers)[0]!.blocks[0]!;
      assert.ok(isParagraph(first) && first.props.frame);
      assert.equal(first.props.borderStart, undefined);
      assert.equal(first.props.borderTop?.style, 'single');
      assert.equal(first.props.borderTop?.width, 0.5);
    },
  },
  {
    file: 'libreoffice' + data + 'textframe-gradient.docx', issue: 'testTextframeGradient', source: source + '2.cxx#L855-L873',
    title: 'The two text frames keep the distinct axial red and black gradients',
    check(doc) {
      const frames = shapes(doc);
      assert.deepEqual(frames.map((s) => plainText(s.text!)), ['foo', 'bar']);
      assert.deepEqual(frames.map(({ fill }) => {
        assert.ok(fill?.type === 'gradient');
        return fill.stops.map(({ at, color }) => [at, 'rgb' in color && color.rgb]);
      }), [[[0, 'D99594'], [0.5, 'C0504D'], [1, 'D99594']], [[0, '666666'], [0.5, '000000'], [1, '666666']]]);
    },
  },
  {
    file: 'libreoffice' + data + 'watermark.docx', issue: 'testWatermark', source: source + '2.cxx#L997-L1016',
    title: 'The Liberation Serif SAMPLE text path renders once in translucent gray', check: watermark('Liberation Serif'),
  },
  {
    file: 'libreoffice-5.4.7.2' + data + 'watermark.docx', issue: 'testWatermark',
    source: root + 'c838ef25c16710f8838b1faec480ebba495259d0' + data + 'watermark.docx',
    title: 'The earlier Calibri SAMPLE text path keeps the same opacity and rotation', check: watermark('Calibri'),
  },
];
