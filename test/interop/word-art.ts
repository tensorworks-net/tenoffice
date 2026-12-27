import assert from 'node:assert/strict';
import type { Shape } from '../../src/core/drawing/model.ts';
import type { Page, Scene } from '../../src/core/paint/scene.ts';
import { isParagraph, plainText } from '../../src/core/text/text.ts';
import type { WordDocument } from '../../src/word/model.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

const source = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';
const sw = 'libreoffice/sw/qa/extras/', oox = 'libreoffice/oox/qa/unit/data/';
const ww = source + 'sw/qa/extras/ww8export/ww8export2.cxx#', docx = source + 'sw/qa/extras/ooxmlexport/ooxmlexport';

// The words on a text path are outlines. Look for the tagged figure with ink, not ordinary text beside an empty shape.
function ink(scene: Scene): boolean {
  return scene.some((item) => item.type === 'group' ? ink(item.items) : item.type === 'path' && item.path.length && (item.fill || item.stroke));
}
const figures = (scene: Scene): string[] => scene.flatMap((item) => item.type !== 'group' ? []
  : item.tag?.role === 'Figure' && item.tag.alt && ink(item.items) ? [item.tag.alt] : figures(item.items));

function art(doc: WordDocument, pages: readonly Page[], text: string, preset: string, count = 1): Shape {
  const shapes = [doc.body, ...Object.values(doc.headers)].flatMap((story) => [...embedsIn(story)].flatMap(({ embed }) =>
    embed.type === 'drawing' && embed.drawing.type === 'shape' && embed.drawing.body?.warp ? [embed.drawing] : []));
  assert.ok(shapes.length);
  for (const shape of shapes) {
    assert.equal(shape.body?.warp?.preset, preset);
    assert.equal(plainText(shape.text!), text);
  }
  assert.deepEqual(pages.flatMap(({ scene }) => figures(scene)), Array<string>(count).fill(text));
  return shapes[0]!;
}

const mm100 = (points: number) => Math.round(points * 2540 / 72); // the units of the upstream size assertions
const letters = (shape: Shape) => {
  const first = shape.text!.blocks[0]!;
  assert.ok(isParagraph(first));
  return first.content[0]!.props;
};

export const wordArt: readonly Example<WordDocument>[] = [
  {
    file: sw + 'ww8export/data/tdf91687.doc', issue: 'tdf#91687', office: true, source: ww + 'L528-L535',
    title: 'The diagonal DRAFT watermark keeps its unrotated size and half opacity',
    async check(doc, _stage, pages) {
      const mark = art(doc, await pages(), 'DRAFT', 'textPlain'), { width, height, rotation } = mark.frame!;
      assert.deepEqual([mm100(width), mm100(height), rotation], [18105, 5172, 315]);
      assert.equal(mark.body?.fullLines, true);
      assert.equal(letters(mark).font?.latin, 'DejaVu Serif');
      assert.deepEqual(letters(mark).color?.changes, [['alpha', 0.5]]);
    },
  },
  {
    file: sw + 'ww8export/data/tdf114308.doc', issue: 'tdf#114308', office: true, source: ww + 'L537-L543',
    title: 'The trimmed binary watermark has no extra vertical padding',
    async check(doc, _stage, pages) {
      const mark = art(doc, await pages(), 'DRAFT', 'textPlain');
      assert.equal(mm100(mark.frame!.height), 8729);
      assert.ok(!mark.body?.fullLines);
    },
  },
  {
    file: sw + 'ww8export/data/tdf111480.doc', issue: 'tdf#111480', office: true, source: ww + 'L545-L552',
    title: 'The two parts of the circular inscription stay on the same large WordArt shape',
    async check(doc, _stage, pages) {
      const mark = art(doc, await pages(), 'Suchet der Stadt Bestes\n\nStadtgebet', 'textButton');
      assert.ok(mm100(mark.frame!.width) > 11000 && mm100(mark.frame!.height) > 11000);
    },
  },
  {
    file: sw + 'rtfexport/data/watermark.rtf', issue: 'testWatermark', office: true,
    source: source + 'sw/qa/extras/rtfexport/rtfexport7.cxx#L1127-L1154',
    title: 'The RTF watermark keeps its 66 point DejaVu Serif face and 50 percent transparency',
    async check(doc, _stage, pages) {
      const { font, size, color } = letters(art(doc, await pages(), 'WatermarkRTF', 'textPlain'));
      assert.equal(font?.latin, 'DejaVu Serif');
      assert.equal(size, 66);
      assert.deepEqual(color?.changes, [['alpha', 0.5]]);
    },
  },
  {
    file: sw + 'rtfimport/data/watermark.rtf', issue: 'testWatermark', office: true,
    source: source + 'sw/qa/extras/rtfimport/rtfimport2.cxx#L684-L693',
    title: 'The RTF ASAP watermark retains its width and height',
    async check(doc, _stage, pages) {
      const { width, height } = art(doc, await pages(), 'ASAP', 'textPlain').frame!;
      assert.deepEqual([mm100(width), mm100(height)], [14965, 7482]);
    },
  },
  {
    file: sw + 'ooxmlimport/data/WordArt.docx', issue: 'testWordArtResizing',
    source: source + 'sw/qa/extras/ooxmlimport/ooxmlimport.cxx#L643-L654',
    title: 'The WordArt arch retains its original size independent of the text font size',
    async check(doc, _stage, pages) {
      const { width, height } = art(doc, await pages(), 'WORD-ART', 'textArchUp').frame!;
      assert.deepEqual([mm100(width), mm100(height)], [10105, 4755]);
    },
  },
  {
    file: sw + 'ooxmlexport/data/watermark-font.docx', issue: 'testWatermarkFont', source: docx + '2.cxx#L1024-L1040',
    title: 'TestFont retains the DejaVu Serif font and its 72 point size',
    async check(doc, _stage, pages) {
      const { font, size } = letters(art(doc, await pages(), 'TestFont', 'textPlain'));
      assert.equal(font?.latin, 'DejaVu Serif');
      assert.equal(size, 72);
    },
  },
  {
    file: sw + 'ooxmlexport/data/textWatermark.docx', issue: 'testTextWatermark', source: docx + '7.cxx#L100-L114',
    title: 'Word can identify the watermark by both its PowerPlus name and Office shape ID',
    async check(doc, _stage, pages) {
      art(doc, await pages(), 'Airplane', 'textPlain');
      const name = 'PowerPlusWaterMarkObject93701316';
      const all = Object.values(doc.headers).flatMap((story) => [...embedsIn(story)]);
      const mark = all.find(({ embed }) => embed.type === 'drawing' && embed.drawing.name === name)?.embed;
      assert.ok(mark?.type === 'drawing');
      assert.match(mark.vml!.xml, /<v:shape\b[^>]* o:spid="[^"]+"/);
    },
  },
  {
    file: sw + 'ooxmlexport/data/watermark-shapetype.docx', issue: 'testWatermark', source: docx + '24.cxx#L732-L744',
    title: 'A later header reuses an earlier watermark type and shows POUFNE on both pages',
    async check(doc, _stage, pages) {
      const laid = await pages();
      art(doc, laid, 'POUFNE', 'textPlain', 2);
      assert.deepEqual(laid.map(({ scene }) => figures(scene)), [['POUFNE'], ['POUFNE']]);
    },
  },
  {
    file: sw + 'ooxmlexport/data/fdo78663.docx', issue: 'fdo#78663', source: docx + '7.cxx#L828-L848',
    title: 'A legacy VML text path stays inside a newer text box without a nested text box',
    async check(doc, _stage, pages) {
      const mark = art(doc, await pages(), 'Welcome to...\n"History is fun\nand informative"', 'textDeflateInflateDeflate');
      const outer = [...embedsIn(doc.body)].find(({ embed }) => embed.type === 'drawing')!.embed;
      assert.ok(outer.type === 'drawing' && outer.drawing.type === 'shape');
      const inner = [...embedsIn(outer.drawing.text!)].find(({ embed }) => embed.type === 'drawing')!.embed;
      assert.ok(inner.type === 'drawing' && inner.drawing === mark);
      assert.match(inner.vml!.xml, /<v:textpath\b[^>]* string="Welcome/);
      assert.doesNotMatch(inner.vml!.xml, /w:txbxContent/);
    },
  },
  {
    file: sw + 'ooxmlexport/data/testWordArtWithinDraingtool.docx', issue: 'testWordArtWithinDraingtool', source: docx + '7.cxx#L808-L826',
    title: 'The three lines of the slanted WordArt stay on the text path inside the drawing',
    async check(doc, _stage, pages) {
      art(doc, await pages(), 'Watch LIVE\nprogram and \nask questions!', 'textSlantUp');
    },
  },
  {
    file: oox + 'tdf153258_VML_import_WordArt_detection.docx', issue: 'tdf#153258', source: source + 'oox/qa/unit/vml.cxx#L224-L240',
    title: 'VML with a separate band for each of three lines stays at the size of the shape',
    async check(doc, _stage, pages) {
      const { width, height } = art(doc, await pages(), 'zero\none\nmore', 'textDeflateInflateDeflate').frame!;
      assert.ok(Math.abs(mm100(width) - 7514) <= 2 && Math.abs(mm100(height) - 4540) <= 2);
    },
  },
  {
    file: oox + 'tdf125885_WordArt.docx', issue: 'tdf#125885', source: source + 'oox/qa/unit/shape.cxx#L561-L613',
    title: 'A two-line double wave keeps both adjustable handles and appears as WordArt',
    async check(doc, _stage, pages) {
      const shape = art(doc, await pages(), 'abc Transform\nThis is a longer second line.', 'textDoubleWave1');
      assert.deepEqual(shape.body?.warp?.adjust, { adj1: 12500, adj2: 0 });
    },
  },
  {
    file: oox + 'WPC_tdf158339_shape_text_in_group.docx', issue: 'tdf#158339', source: source + 'oox/qa/unit/wpc_drawing_canvas.cxx#L260-L281',
    title: 'The two labels remain attached to the grouped shapes on a single Word canvas',
    check(doc) {
      const drawings = [...embedsIn(doc.body)].flatMap(({ embed }) => embed.type === 'drawing' ? [embed.drawing] : []);
      assert.equal(drawings.length, 1);
      const canvas = drawings[0]!;
      assert.ok(canvas.type === 'group' && canvas.background);
      const [group] = canvas.children;
      assert.ok(group?.type === 'group');
      assert.deepEqual(group.children.map((shape) => shape.type === 'shape' && plainText(shape.text!)), ['Text in a', 'Group']);
    },
  },
];
