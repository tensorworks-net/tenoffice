// SmartArt outlines, saved shapes and layouts exercised by the Impress import tests.
import assert from 'node:assert/strict';
import { shownIn } from '../../src/core/drawing/diagram/showing.ts';
import type { Shape, TextMath } from '../../src/core/drawing/model.ts';
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
import { embeds, plainText } from '../../src/core/text/text.ts';
import { fitting, loadPainters } from '../../src/slides/layout/index.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { sheetOf } from '../../src/slides/resolve/index.ts';
import type { Example } from './example.ts';
import { folder, paragraphs, qa } from './slides-qa.ts';

const files = folder + 'pptx/', source = (line: number) => qa + 'import-tests-smartart.cxx#L' + line;

function diagram(doc: Presentation) {
  const item = doc.slides[0]!.shapes[0];
  assert.ok(item?.type === 'diagram' && item.content, 'The first drawing must be an editable diagram');
  return item;
}

const points = (doc: Presentation) => diagram(doc).content!.points;
const labels = (doc: Presentation) => points(doc).map(({ text }) => plainText(text));

async function boxes(doc: Presentation) {
  const fit = fitting({ fonts: fixedFonts(), ...await loadPainters(doc) });
  const shapes = fit.diagram!(diagram(doc), sheetOf(doc, doc.slides[0]!));
  return shapes.filter((shape): shape is Shape => shape.type === 'shape' && !!shape.text);
}

export const slideSmartArt: readonly Example<Presentation>[] = [
  {
    file: files + 'Segmented_Cycle_oneColor.pptx', issue: 'testNodeTakesTheShapeThatHoldsTextWhenSeveralAreDrawn', source: source(2619),
    title: 'Each cycle node has its own paragraph from the label shared by its segment',
    check(doc) {
      assert.deepEqual(labels(doc), ['One', 'Eleven', 'Twelve', 'Thirteen', 'Two', 'Twenty-one', 'Twenty-two',
        'Three', 'Four', 'Forty-one', 'Forty-two', 'Five']);
      const cycle = diagram(doc), shown = shownIn(cycle, doc.media);
      const captions = cycle.shapes!.filter((item) => item.type === 'shape' && item.text && plainText(item.text));
      assert.deepEqual(captions.map(({ id }) => shown.get(id)), [[0, 1, 2, 3], [4, 5, 6], [7], [8, 9, 10], [11]]);
    },
  },
  {
    file: files + 'tdf131553.pptx', issue: 'tdf#131553', source: source(1435),
    title: 'The circle area formula remains an equation in the editable point and its drawing',
    async check(doc) {
      // Impress uses an embedded formula object. DrawingML stores the equation as Office Math.
      const shown = await boxes(doc);
      for (const texts of [points(doc).map(({ text }) => text), shown.map(({ text }) => text!)]) {
        const math = texts.flatMap((text) => [...embeds(text)]).filter(({ embed }) => embed.type === 'math');
        assert.equal(math.length, 1);
        const { omml } = math[0]!.embed as TextMath;
        assert.ok(omml.includes('<m:sSup>') && omml.includes('<m:t>𝜋</m:t>') && omml.includes('<m:t>2</m:t>'));
      }
    },
  },
  {
    file: files + 'smartart-shared-shape-paragraphs.pptx', issue: 'testNodeKeepsItsParagraphsInASharedShape', source: source(2386),
    title: 'A child with two paragraphs shares a box with its siblings without moving their labels',
    check(doc) {
      const first = 'Eleven and twelve and thirteen and fourteen and fifteen and sixteen and seventeen';
      assert.deepEqual(points(doc).slice(0, 5).map(({ level }) => level), [0, 1, 1, 1, 0]);
      assert.deepEqual(labels(doc).slice(1, 4), [first + '\n' + first, 'Twelve', 'Thirteen']);
    },
  },
  {
    file: files + 'Horizontal_Organization_Chart.pptx', issue: 'testNodeReadsItsTextWhenMoreThanOneShapeIsNamedForIt', source: source(2563),
    title: 'Employee and assistant labels stay with their own nodes when lines and labels share a node',
    check(doc) {
      assert.deepEqual(labels(doc), ['One', 'Eleven', 'Twelve', 'Two', 'Assistent', 'Sekretärin']);
      assert.deepEqual(points(doc).filter(({ assistant }) => assistant).map(({ text }) => plainText(text)), ['Assistent', 'Sekretärin']);
    },
  },
  {
    file: files + 'Bullet_Timeline_one_Event.pptx', issue: 'testEachNodeReadsBackTheTextItHolds', source: source(2360),
    title: 'The timeline event and its description belong to separate levels of the outline',
    check(doc) {
      assert.deepEqual(points(doc).map(({ level, text }) => [level, plainText(text)]), [[0, 'Birth'], [1, 'coming to family']]);
    },
  },
  {
    file: files + 'smartart-relids-main-namespace.pptx', issue: 'testDiagramReferenceInMainNamespace', source: source(2699),
    title: 'A diagram referenced with a:relIds resolves all three points',
    check(doc) { assert.deepEqual(labels(doc), ['One', 'Two', 'Three']); },
  },
  {
    file: files + 'smartart-children.pptx', issue: 'testChildren', source: source(207),
    title: 'Two parents each keep their two children in order',
    check(doc) {
      assert.deepEqual(points(doc).map(({ level, text }) => [level, plainText(text)]), [[0, 'a'], [1, 'b'], [1, 'c'], [0, 'x'], [1, 'y'], [1, 'z']]);
    },
  },
  {
    file: files + 'smartart-maxdepth.pptx', issue: 'testMaxDepth', source: source(318),
    title: 'The two visible nodes are on the same row at the depth limit',
    async check(doc) {
      const drawn = await boxes(doc);
      assert.deepEqual(drawn.map(({ text }) => plainText(text!)), ['first', 'second']);
      assert.equal(drawn[0]!.frame!.y, drawn[1]!.frame!.y);
    },
  },
  {
    file: files + 'smartart-rotation.pptx', issue: 'testRotation', source: source(335),
    title: 'The three boxes turn a third of a circle each',
    async check(doc) {
      // Impress reports counterclockwise rotations. DrawingML measures clockwise.
      assert.deepEqual((await boxes(doc)).map(({ frame }) => frame!.rotation ?? 0), [0, 120, 240]);
    },
  },
  {
    file: files + 'smartart-snake-rows.pptx', issue: 'testSnakeRows', source: source(1634),
    title: 'The snake layout puts six children in two rows of three',
    async check(doc) {
      const children = (await boxes(doc)).filter(({ text }) => plainText(text!).startsWith('Child '));
      const rows = Map.groupBy(children, ({ frame }) => frame!.y);
      assert.deepEqual([...rows.values()].map((row) => new Set(row.map(({ frame }) => frame!.x)).size), [3, 3]);
      assert.equal(children.length, 6);
    },
  },
  {
    file: files + 'smartart-increasing-arrows-margins.pptx', issue: 'testArrowMarginsAndTheFontOfTheTextsBelow', source: source(2673),
    title: 'Arrow margin units distinguish fixed points from a fraction of the height in millimeters',
    async check(doc) {
      const drawn = await boxes(doc), find = (label: string) => drawn.find(({ text }) => plainText(text!) === label)!;
      const arrow = find('One'), below = find('Eleven\nTwelve\nThirteen');
      assert.equal(arrow.body!.insetRight, 20);
      assert.ok(Math.abs(arrow.body!.insetBottom! - 0.45 * arrow.frame!.height * 25.4 / 72) < 0.06);
      const size = (shape: Shape) => paragraphs(shape)[0]!.content[0]!.props.size!;
      assert.ok(size(below) <= size(arrow));
    },
  },
];
