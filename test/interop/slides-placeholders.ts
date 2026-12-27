// Layout and master inheritance, and the outlines PowerPoint uses for picture placeholders.
import assert from 'node:assert/strict';
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
import { plainText } from '../../src/core/text/text.ts';
import { fromEmu, himetric } from '../../src/core/units.ts';
import { hitTest, loadPainters } from '../../src/slides/layout/index.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { ancestorsOf, behind, bodyOf, frameOf, isEmptyPlaceholder, paragraphOf, sheetOf } from '../../src/slides/resolve/index.ts';
import type { Example } from './example.ts';
import { exported, folder, imported, nodes, shape } from './slides-qa.ts';

const first = (doc: Presentation) => sheetOf(doc, doc.slides[0]!);
// The upstream conversions round positions to hundredths of a millimeter.
const hundredths = (points: number) => Math.round(fromEmu(points) / 360);

function checkPrompt(doc: Presentation, text: string, slide = 0) {
  const item = shape(doc, 0, slide), sheet = sheetOf(doc, doc.slides[slide]!);
  assert.ok(isEmptyPlaceholder(item));
  const [parent] = ancestorsOf(item, sheet);
  assert.ok(parent?.type === 'shape' && parent.placeholder?.customPrompt && parent.text);
  assert.equal(plainText(parent.text), text);
  assert.ok(!behind(sheet).some(({ shapes }) => shapes.includes(parent)));
}

// The Impress probes use hundredths of a millimeter from the top left of the placeholder.
async function checkPicks(doc: Presentation, points: readonly [number, number, boolean][]) {
  const sheet = first(doc), item = shape(doc), frame = frameOf(item, sheet);
  assert.ok(frame && item.placeholder?.type === 'picture');
  const env = { fonts: fixedFonts(), ...await loadPainters(doc) };
  for (const [x, y, expected] of points) {
    for (const prompts of [false, true]) {
      const hit = hitTest(sheet, frame.x + himetric(x), frame.y + himetric(y), env, { tolerance: 0, prompts });
      assert.equal(hit?.drawing.id === item.id, expected, `Picking at (${x}, ${y}) with prompts ${prompts}`);
    }
  }
}

export const slidePlaceholders: readonly Example<Presentation>[] = [
  {
    file: folder + 'odp/graphic-clip-poly-placeholder.fodp', issue: 'testCool16078_clipPolygonBeforeTheImage', source: imported(2, 1510), office: true,
    title: 'An empty picture placeholder keeps the four corners of the frame and its interior cutout',
    check(doc) {
      const item = shape(doc), { geometry } = item;
      assert.ok(isEmptyPlaceholder(item) && item.placeholder.type === 'picture' && geometry && 'custom' in geometry);
      const [path] = geometry.custom.paths;
      assert.deepEqual(path?.commands.map(([op]) => op), ['moveTo', 'lineTo', 'lineTo', 'lineTo', 'close', 'moveTo', 'lineTo', 'lineTo', 'lineTo', 'close']);
    },
  },
  {
    file: folder + 'odp/picture-placeholder-with-picture-and-text.fodp', issue: 'tdf#166401', source: imported(2, 1691), office: true,
    title: 'The same picture placeholder holds both the embedded PNG and its editable caption',
    check(doc) {
      const item = shape(doc);
      assert.ok(item.placeholder?.type === 'picture' && item.text && item.fill?.type === 'image' && item.fill.media);
      assert.equal(doc.media[item.fill.media]?.type, 'image/png');
      assert.equal(plainText(item.text), 'A caption the author typed onto the picture');
    },
  },
  {
    file: folder + 'pptx/custgeom-overlapping-contours.pptx', issue: 'testCool16078_overlappingContoursLeaveAHole', source: imported(2, 1745),
    title: 'Clicks pass through the overlap between contours wound in the same direction',
    check: (doc) => checkPicks(doc, [[5000, 4000, true], [18000, 11000, true], [11000, 8000, false]]),
  },
  {
    file: folder + 'pptx/custgeom-nofill-path.pptx', issue: 'testCool16078_aPathThatPaintsNothingClipsNothing', source: imported(2, 1712),
    title: 'Only the left path of the picture placeholder has a fill and accepts clicks in its interior',
    check: (doc) => checkPicks(doc, [[4000, 6000, true], [21000, 6000, false]]),
  },
  {
    file: folder + 'pptx/content-placeholder-cases.pptx', issue: 'testCool16083_contentPlaceholderStaysEmpty', source: imported(2, 1941),
    title: 'Missing or empty slide text stays empty and the custom layout prompt stays on the layout',
    check(doc) {
      const items = doc.slides.map((_, i) => shape(doc, 0, i));
      assert.deepEqual(items.map(isEmptyPlaceholder), [true, true, false, true]);
      assert.equal(plainText(items[2]!.text!), 'Real content, typed by the author');
      checkPrompt(doc, 'Custom prompt to insert content', 3);
    },
  },
  {
    file: folder + 'pptx/pic-placeholder-with-text.pptx', issue: 'tdf#166401', source: imported(2, 1526),
    title: 'Text typed directly into a picture placeholder keeps the frame inherited from the layout',
    check(doc) {
      const item = shape(doc), frame = frameOf(item, first(doc));
      assert.ok(item.text && frame && item.placeholder?.type === 'picture');
      assert.equal(plainText(item.text), 'Typed into a picture placeholder');
      assert.deepEqual([fromEmu(frame.width), fromEmu(frame.height)], [6096000, 3429000]);
    },
  },
  {
    file: folder + 'pptx/picture-placeholder-custom-prompt.pptx', issue: 'testGraphicPlaceholderHiddenAsMaster', source: exported(4, 93),
    title: 'The layout’s picture prompt supplies the movable placeholder and stays off the slide background',
    check(doc) {
      checkPrompt(doc, 'Custom prompt to insert an image');
      assert.equal(shape(doc).placeholder?.type, 'picture');
    },
  },
  {
    file: folder + 'pptx/picture-placeholder-one-layout.pptx', issue: 'testPicPlaceholderMovedToLayout', source: exported(4, 987),
    title: 'A single layout keeps the picture placeholder on the layout and slide, off the slide master',
    check(doc) {
      const { slide, layout, master } = first(doc);
      assert.ok(slide && layout && master);
      assert.deepEqual([slide, layout, master].map(({ shapes }) => shapes.filter(({ placeholder }) => placeholder?.type === 'picture').length), [1, 1, 0]);
    },
  },
  {
    file: folder + 'pptx/tdfpictureplaceholder.pptx', issue: 'tdf#140912', source: exported(4, 919),
    title: 'The Insert Image prompt does not fill the picture placeholder',
    check(doc) {
      checkPrompt(doc, 'Insert Image');
      const frame = frameOf(shape(doc), first(doc));
      assert.ok(frame);
      assert.deepEqual([frame.x, frame.width], [437.5, 522.5]);
    },
  },
  {
    file: folder + 'pptx/narrow-placeholder-no-wrap.pptx', issue: 'testPlaceholderInheritsNoWrapFromLayout', source: imported(2, 2029),
    title: 'First contact remains unwrapped in the narrow body placeholder',
    check(doc) {
      const item = shape(doc);
      assert.equal(plainText(item.text!), 'First contact');
      assert.equal(bodyOf(item, first(doc)).wrap, false);
    },
  },
  {
    file: folder + 'pptx/empty-title-placeholder.pptx', issue: 'testEmptyTitlePlaceholderFormatting', source: exported(4, 1076),
    title: 'An empty title inherits the light 22-point style and left indent without saving prompt text',
    check(doc) {
      const item = shape(doc, 2), sheet = first(doc);
      assert.ok(isEmptyPlaceholder(item) && item.placeholder.type === 'title');
      const { paragraph, character } = paragraphOf(item, {}, sheet);
      assert.equal(hundredths(paragraph!.indentStart!), 717480 / 360);
      assert.equal(character?.size, 22);
      assert.ok(!character?.bold);
      assert.deepEqual(character?.color, { theme: 'bg1' });
      assert.equal(sheet.colorMap.bg1, 'lt1');
    },
  },
  {
    file: folder + 'ppt/placeholder-priority.pptx', issue: 'testPlaceholderPriority', source: imported(3, 161),
    title: 'The two custom prompts resolve to different boxes by index',
    check(doc) {
      for (const [i, expected] of [[9100, 3500, 29619, 4038], [9102, 8643, 29619, 12642]].entries()) {
        const frame = frameOf(shape(doc, i), first(doc));
        assert.ok(frame);
        const { x, y, width, height } = frame;
        const bounds = [x, y, x + width, y + height].map(hundredths);
        assert.ok(bounds.every((v, j) => Math.abs(v - expected[j]!) <= 1));
      }
    },
  },
  {
    file: folder + 'odp/placeholder-box-textalignment.odp', issue: 'tdf#142235', source: exported(4, 795), office: true,
    title: 'On slides two and three the text in the second placeholder stays at the top of the box',
    check(doc) {
      for (const i of [1, 2]) {
        const item = shape(doc, 1, i);
        assert.ok(item.placeholder);
        assert.equal(bodyOf(item, sheetOf(doc, doc.slides[i]!)).anchor ?? 'top', 'top');
      }
    },
  },
  {
    file: folder + 'pptx/LostPlaceholder.odp', issue: 'testLostPlaceholders', source: exported(1, 543), office: true,
    title: 'The second shape remains an empty content placeholder through conversion',
    check(doc) {
      const item = shape(doc, 1);
      assert.ok(isEmptyPlaceholder(item) && item.placeholder.type === 'object');
    },
  },
  {
    file: folder + 'pptx/LostPlaceholderFill.odp', issue: 'testPlaceholderFillAndOutlineExport', source: exported(1, 574), office: true,
    title: 'The empty content placeholder keeps its green fill and dashed orange outline',
    check(doc) {
      const item = shape(doc, 1);
      assert.ok(isEmptyPlaceholder(item) && item.placeholder.type === 'object');
      assert.deepEqual(item.fill, { type: 'solid', color: { rgb: 'AFD095' } });
      assert.deepEqual(item.line?.fill, { type: 'solid', color: { rgb: 'FF4000' } });
      assert.ok(item.line?.dash?.length);
    },
  },
  {
    file: folder + 'pptx/master-and-eleven-layouts.pptx', issue: 'testCool16080_masterKeepsItsPlaceholders', source: exported(5, 1206),
    title: 'Eleven layouts share a master with five placeholders and the original body position',
    check(doc) {
      const { master } = first(doc);
      assert.ok(master);
      assert.equal(master.layouts.length, 11);
      assert.deepEqual(master.shapes.flatMap(({ placeholder }) => placeholder?.type ?? []).sort(), ['body', 'date', 'footer', 'slideNumber', 'title']);
      const body = master.shapes.find(({ placeholder }) => placeholder?.type === 'body');
      assert.ok(body?.frame);
      assert.equal(hundredths(body.frame.y), 1825560 / 360);
    },
  },
  {
    file: folder + 'pptx/layout-own-background.pptx', issue: 'testCool16080_layoutShapesStayOnTheirLayout', source: exported(5, 1231),
    title: 'The full-page blue rectangle on the first layout stays off the white slide on another layout',
    async check(doc, _stage, pages) {
      const sheet = first(doc), layout = doc.layouts[sheet.master!.layouts[0]!]!;
      const blue = layout.shapes.find((item) => item.type === 'shape' && item.fill?.type === 'solid' && 'rgb' in item.fill.color && item.fill.color.rgb === '0000FF');
      assert.ok(blue && blue.frame?.width === doc.width && blue.frame.height === doc.height);
      assert.deepEqual(behind(sheet).flatMap(({ shapes }) => shapes), []);
      const background = (await pages())[0]!.scene[0];
      assert.ok(background?.type === 'path' && background.fill?.type === 'solid');
      assert.deepEqual(background.fill.color, [255, 255, 255, 1]);
    },
  },
  {
    file: folder + 'pptx/connector-shape-animations.pptx', issue: 'testConnectorShapeAnimationTarget', source: exported(5, 1027),
    title: 'The connector and the second visibility animation refer to the same table',
    check(doc) {
      const table = doc.slides[0]!.shapes[1], root = doc.slides[0]!.timing?.root;
      assert.ok(table?.type === 'table' && root);
      assert.equal(shape(doc).connector?.start?.shape, table.id);
      const effects = nodes(root).filter((node) => node.type === 'set' && node.attribute?.includes('style.visibility'));
      assert.deepEqual(effects.map(({ target }) => target?.shape), [shape(doc).id, table.id]);
    },
  },
];
