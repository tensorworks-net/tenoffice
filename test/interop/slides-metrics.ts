import assert from 'node:assert/strict';
import { frameInParent } from '../../src/core/drawing/geometry/transform.ts';
import type { Drawing } from '../../src/core/drawing/model.ts';
import type { Scene } from '../../src/core/paint/scene.ts';
import { plainText } from '../../src/core/text/text.ts';
import { emu, fromEmu, himetric } from '../../src/core/units.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { odp } from '../../src/slides/odp/index.ts';
import { ancestorsOf, bodyOf, frameOf, paragraphOf, resolveDrawing, sheetOf } from '../../src/slides/resolve/index.ts';
import type { Example } from './example.ts';
import { exported, folder, imported, painted, paragraphs, shape } from './slides-qa.ts';

// Impress measures the box in hundredths of a millimeter. Allow rounding of both edges.
function distance(points: number, hundredths: number) {
  assert.ok(Math.abs(points - himetric(hundredths)) < 0.05, `Expected ${hundredths / 100} mm, got ${points} pt`);
}

function bullets(doc: Presentation, scene: Scene, expected: readonly [number, number][]) {
  const first = shape(doc), sheet = sheetOf(doc, doc.slides[0]!);
  const origin = frameOf(first, sheet)!.x + (bodyOf(first, sheet).insetLeft ?? 7.2);
  const text = painted(scene), labels = text.filter((line) => line.text === '•');
  assert.equal(labels.length, expected.length);
  for (const [i, [start, hanging]] of expected.entries()) {
    const label = labels[i]!, word = text[text.indexOf(label) + 1]!;
    distance(word.x - origin, start);
    distance(label.x - word.x, hanging);
  }
}

export const slideMetrics: readonly Example<Presentation>[] = [
  {
    file: folder + 'ppt/hanging-indent.ppt', issue: 'testPptHangingIndentMetroBlob', source: imported(2, 1258), office: true,
    title: 'Two MetroBlob hanging indents place the bullets flush with the text box margin',
    async check(doc, _stage, pages) {
      bullets(doc, (await pages())[0]!.scene, [[1500, -1500], [952, -952]]);
    },
  },
  {
    file: folder + 'ppt/ppt-indentation-bullets.ppt', issue: 'testPptIndentationBullets', source: imported(2, 1274), office: true,
    title: 'Three PPT paragraphs keep separate bullet and first word positions',
    async check(doc, _stage, pages) {
      bullets(doc, (await pages())[0]!.scene, [[2500, -1500], [3000, -1500], [3000, -1000]]);
    },
  },
  {
    file: folder + 'odp/tdf150316.odp', issue: 'tdf#150316', source: exported(1, 1652), office: true,
    title: 'The first line cancels the margin even after turning off bullets',
    check(doc) {
      const item = shape(doc), sheet = sheetOf(doc, doc.slides[0]!);
      const { paragraph } = paragraphOf(item, paragraphs(item)[0]!.props, sheet);
      assert.equal(paragraph?.bullet?.type, 'none');
      assert.equal(fromEmu(paragraph!.indentFirst!), -343080);
      assert.equal(fromEmu(paragraph!.indentStart!), 343080);
    },
  },
  {
    file: folder + 'odp/tdf169524.odp', issue: 'tdf#169524', source: exported(3, 1375), office: true,
    title: 'The second master shape does not introduce a first-level left margin',
    check(doc) {
      const sheet = sheetOf(doc, doc.slides[0]!), master = sheet.master?.shapes[1];
      assert.ok(master?.type === 'shape');
      assert.equal(master.listStyle?.levels[0]?.paragraph?.indentStart, undefined);
      const item = shape(doc);
      assert.equal(paragraphOf(item, paragraphs(item)[0]!.props, sheet).paragraph?.indentStart, 0);
    },
  },
  {
    file: folder + 'pptx/tdf169524.pptx', issue: 'tdf#169524', source: exported(5, 999),
    title: 'The master keeps 17.01 points after its first-level paragraphs',
    check(doc) {
      const master = sheetOf(doc, doc.slides[0]!).master?.shapes[1];
      assert.ok(master?.type === 'shape');
      assert.equal(master.listStyle?.levels[0]?.paragraph?.spaceAfter, 17.01);
    },
  },
  {
    file: folder + 'pptx/tdf163239.pptx', issue: 'tdf#163239', source: exported(5, 573),
    title: 'Title, subtitle and body placeholders each inherit their own custom editing prompt',
    check(doc) {
      function prompt(index: number, slide: number) {
        const [pattern] = ancestorsOf(shape(doc, index, slide), sheetOf(doc, doc.slides[slide]!));
        assert.ok(pattern?.type === 'shape' && pattern.placeholder?.customPrompt && pattern.text);
        return plainText(pattern.text);
      }
      assert.equal(prompt(0, 0), 'Click to edit customized Master Subtitle style');
      assert.equal(prompt(1, 0), 'Custom Title 1');
      assert.equal(prompt(0, 1), 'Text placeholder');
    },
  },
  {
    file: folder + 'pptx/tdf163239_v2.pptx', issue: 'tdf#163239', source: exported(5, 629),
    title: 'The centered and left-aligned Marianne title styles have distinct sizes',
    check(doc) {
      for (const [i, size, align] of [[0, 60, 'center'], [1, 44, 'left']] as const) {
        const item = shape(doc, 0, i), sheet = sheetOf(doc, doc.slides[i]!);
        const { paragraph, character } = paragraphOf(item, paragraphs(item)[0]!.props, sheet);
        assert.equal(character?.size, size);
        assert.equal(character?.font?.latin, 'Marianne');
        assert.equal(paragraph?.align, align);
      }
    },
  },
  {
    file: folder + 'pptx/tdf165321.pptx', issue: 'tdf#165321', source: imported(2, 139),
    title: 'Sub-point frames scale into full-sized shapes inside the group',
    check(doc) {
      const group = doc.slides[0]!.shapes[0];
      assert.ok(group?.type === 'group');
      for (const [i, width] of [6592, 6402].entries()) {
        const child: Drawing = group.children[i]!, frame = frameInParent(child.frame!, group);
        assert.ok(child.type === 'shape');
        assert.equal(child.effects?.outerShadow?.preset, 13);
        assert.equal(child.effects.outerShadow.direction, 225);
        distance(frame.width, width);
        distance(frame.height, 3597);
      }
    },
  },
  {
    file: folder + 'pptx/tdf157285.pptx', issue: 'tdf#157285', source: imported(2, 177),
    title: 'The first slide resolves separate heights for its two placeholders',
    check(doc) {
      const sheet = sheetOf(doc, doc.slides[0]!);
      distance(frameOf(shape(doc), sheet)!.height, 2565);
      distance(frameOf(shape(doc, 1), sheet)!.height, 1180);
    },
  },
  {
    file: folder + 'pptx/tdf160490.pptx', issue: 'tdf#160490', source: imported(2, 116),
    title: 'Different slide layouts keep their own first placeholder heights',
    check(doc) {
      for (const [i, height] of [3726, 3365].entries()) {
        distance(frameOf(shape(doc, 0, i), sheetOf(doc, doc.slides[i]!))!.height, height);
      }
    },
  },
  {
    file: folder + 'odp/tdf170102_layout_type.odp', issue: 'tdf#170102', source: exported(5, 904), office: true,
    title: 'Empty placeholders on layouts and masters do not turn into pictures',
    check(doc) {
      const patterns = [...Object.values(doc.masters), ...Object.values(doc.layouts)].flatMap((page) => page.shapes);
      assert.ok(patterns.some((item) => item.placeholder));
      assert.ok(patterns.every((item) => item.type !== 'picture'));
    },
  },
  {
    file: folder + 'odp/tdf153105.odp', issue: 'tdf#153105', source: exported(3, 128), office: true,
    title: 'A centered slide background picture fills the middle 60% by 40%',
    check(doc) {
      const bg = doc.slides[0]!.background;
      assert.ok(bg && 'fill' in bg && bg.fill.type === 'image' && bg.fill.media);
      assert.deepEqual(bg.fill.stretch, { left: 0.2, top: 0.3, right: 0.2, bottom: 0.3 });
    },
  },
  {
    file: folder + 'odp/tdf153107.odp', issue: 'tdf#153107', source: exported(2, 110), office: true,
    title: 'Tiles on the placeholder, custom shape, polygon and textbox keep their origins and sizes',
    check(doc) {
      const tiles = [
        [1879200, 83628, 264773, 91428, 'ctr'], [198000, 324000, 69743, 78709, 'tl'],
        [2073600, 221760, 182602, 86580, 'ctr'], [662400, 760320, 202891, 129870, 'tl'],
      ] as const;
      for (const [i, [x, y, sx, sy, align]] of tiles.entries()) {
        const fill = shape(doc, i).fill;
        assert.ok(fill?.type === 'image' && fill.tile);
        assert.equal(fill.tile.align, align);
        // The tile size is rounded to thousandths of the original picture size.
        assert.ok(Math.abs(fill.tile.x! - emu(x)) < 0.03 && Math.abs(fill.tile.y! - emu(y)) < 0.03);
        assert.ok(Math.abs(fill.tile.scaleX! - sx / 100000) < 0.002 && Math.abs(fill.tile.scaleY! - sy / 100000) < 0.002);
      }
    },
  },
  {
    file: folder + 'odp/tdf151492.odp', issue: 'tdf#151492', source: exported(2, 196), office: true,
    title: 'Connection site zero at the beginning of the connector survives conversion',
    check(doc) {
      assert.deepEqual(shape(doc, 1).connector?.start, { shape: shape(doc).id, site: 0 });
    },
  },
  {
    file: folder + 'pptx/tdf105739.pptx', issue: 'tdf#105739', source: exported(2, 1025),
    title: 'Saving to ODP keeps the two slide background gradient stops in order',
    async check(doc) {
      const copy = await odp.read!(await odp.write!(doc));
      const bg = copy.slides[0]!.background;
      assert.ok(bg && 'fill' in bg && bg.fill.type === 'gradient');
      assert.deepEqual(bg.fill.stops, [{ at: 0, color: { rgb: 'FF0000' } }, { at: 1, color: { rgb: '00B050' } }]);
    },
  },
  {
    file: folder + 'pptx/tdf157529.pptx', issue: 'tdf#157529', source: imported(2, 91),
    title: 'The first two shapes stay transparent even with a theme on the slide',
    check(doc) {
      const sheet = sheetOf(doc, doc.slides[0]!);
      for (const i of [0, 1]) assert.equal(resolveDrawing(shape(doc, i), sheet).fill?.type, 'none');
    },
  },
  {
    file: folder + 'pptx/tdf152186.pptx', issue: 'tdf#152186', source: imported(2, 200),
    title: 'None of the three shapes picks up a shadow on export',
    check(doc) {
      const sheet = sheetOf(doc, doc.slides[0]!);
      assert.equal(doc.slides[0]!.shapes.length, 3);
      for (const i of [0, 1, 2]) {
        const effects = resolveDrawing(shape(doc, i), sheet).effects;
        assert.ok(!effects?.outerShadow && !effects?.innerShadow);
      }
    },
  },
];
