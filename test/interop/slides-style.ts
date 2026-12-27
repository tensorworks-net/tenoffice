// What remains of the theme, transparency and text formatting after a save or an edit.
import assert from 'node:assert/strict';
import { resolveColor, toHex, type Color } from '../../src/core/color.ts';
import { applyAll, get } from '../../src/core/document/op.ts';
import { setLook } from '../../src/core/drawing/edit/look.ts';
import type { Fill, Shape } from '../../src/core/drawing/model.ts';
import { themeFonts } from '../../src/core/drawing/paint/paragraphs.ts';
import { fixedFonts } from '../../src/core/fonts/fixed-fonts.ts';
import { paintScene, type Context } from '../../src/core/paint/canvas.ts';
import { caret, typeText } from '../../src/core/text/edit/index.ts';
import { isRichText, plainText } from '../../src/core/text/text.ts';
import { formattingOf } from '../../src/slides/edit/text.ts';
import { loadPainters, paintShapes, tableEdges } from '../../src/slides/layout/index.ts';
import type { Presentation } from '../../src/slides/model.ts';
import { pptx } from '../../src/slides/pptx/index.ts';
import { sheetOf } from '../../src/slides/resolve/index.ts';
import type { Example } from './example.ts';
import { exported, folder, imported, paragraphs, qa, shape } from './slides-qa.ts';

const odp = folder + 'odp/', xml = folder + 'pptx/', first = ['slides', 0, 'shapes', 0];
const sheet = (doc: Presentation) => sheetOf(doc, doc.slides[0]!);
const reopen = async (doc: Presentation) => pptx.read!(await pptx.write!(doc));

function gradient(fill: Fill | undefined) {
  assert.ok(fill?.type === 'gradient' && fill.stops.length >= 2);
  const stops = fill.stops.map(({ at, color }) => {
    const rgba = resolveColor(color);
    return [at, toHex(rgba), rgba[3]] as const;
  });
  return { ...fill, stops };
}

// A solid fill can be explicit or inherited from the shape style.
function colorOf(item: Shape): Color {
  if (item.fill?.type === 'solid') return item.fill.color;
  assert.ok(!item.fill && item.style?.fill?.color);
  return item.style.fill.color;
}

const changedTransparency = (suffix: string, line: number, kind: string): Example<Presentation> => ({
  file: xml + 'tdf125360' + suffix + '.pptx', issue: 'tdf#125360', source: exported(4, line),
  title: 'Setting 23% transparency keeps the ' + kind + ' color through another PPTX save',
  async check(doc) {
    const color = colorOf(shape(doc));
    assert.ok('theme' in color);
    assert.equal(resolveColor(color)[3], suffix === '_2' ? 0.18 : 1);
    const changed: Color = { ...color, changes: [['alpha', 0.77]] };
    const edit = setLook(doc, { drawings: [{ path: first }] }, { fill: { type: 'solid', color: changed } });
    const saved = colorOf(shape(await reopen(applyAll(doc, edit.ops))));
    assert.ok('theme' in saved && saved.theme === color.theme);
    assert.equal(resolveColor(saved)[3], 0.77);
  },
});

export const slideStyle: readonly Example<Presentation>[] = [
  {
    file: odp + 'tdf105998.odp', issue: 'tdf#105998', source: qa + 'PNGExportTests.cxx#L47', office: true,
    title: 'The selected square has an unbroken red hairline around the black fill at 96 dpi',
    async check(doc) {
      process.env.DISABLE_SYSTEM_FONTS_LOAD = '1';
      const { createCanvas } = await import('@napi-rs/canvas');
      const item = shape(doc), { x, y, width, height } = item.frame!, scale = 96 / 72;
      // Center the hairline on the first and last pixel, including both in the export.
      const w = Math.round(width * scale) + 1, h = Math.round(height * scale) + 1;
      assert.deepEqual([w, h], [193, 193]);
      const scene = paintShapes(doc, doc.slides[0]!, [item.id], { fonts: fixedFonts(), ...await loadPainters(doc) });
      const context = createCanvas(w, h).getContext('2d');
      context.setTransform(scale, 0, 0, scale, 0.5 - x * scale, 0.5 - y * scale);
      paintScene(context as unknown as Context, scene);
      const { data } = context.getImageData(0, 0, w, h);
      const red = (x: number, y: number) => {
        const at = (y * w + x) * 4;
        assert.ok(data[at]! >= 250 && data[at + 1]! <= 5 && data[at + 2]! <= 5 && data[at + 3] === 255, `Expected a red border at ${x},${y}`);
      };
      for (let i = 1; i < w - 1; i++) { red(i, 0); red(i, h - 1); red(0, i); red(w - 1, i); }
    },
  },
  {
    file: odp + 'tdf127372.odp', issue: 'tdf#127372', source: exported(4, 453), office: true,
    title: 'The blue gradient stays fully opaque at both ends',
    check(doc) {
      const { stops } = gradient(shape(doc).fill);
      assert.deepEqual(stops.map(([at, , opacity]) => [at, opacity]), [[0, 1], [1, 1]]);
    },
  },
  {
    file: odp + 'tdf127379.odp', issue: 'tdf#127379', source: exported(4, 472), office: true,
    title: 'The slide background keeps its red and blue stops in order',
    check(doc) {
      assert.equal(doc.slides.length, 1);
      const { background } = doc.slides[0]!;
      assert.ok(background && 'fill' in background);
      const { stops } = gradient(background.fill);
      assert.deepEqual(stops.map(([at, color]) => [at, color]), [[0, 'FF0000'], [1, '2A6099']]);
    },
  },
  {
    file: odp + 'tdf128345_FullTransparentGradient.odp', issue: 'tdf#128345', source: exported(1, 1481), office: true,
    title: 'A fully transparent red gradient adds no visible fill',
    check(doc) {
      const { fill } = shape(doc);
      if (fill?.type !== 'none') assert.ok(gradient(fill).stops.every(([, , opacity]) => opacity === 0));
    },
  },
  {
    file: odp + 'tdf128345_GradientAxial.odp', issue: 'tdf#128345', source: exported(1, 1529), office: true,
    title: 'An axial fill is opaque in the middle and transparent on both sides',
    check(doc) {
      const { stops } = gradient(shape(doc).fill);
      assert.deepEqual(stops.map(([at, , opacity]) => [at, opacity]), [[0, 0], [0.5, 1], [1, 0]]);
    },
  },
  {
    file: odp + 'tdf128345_GradientLinear.odp', issue: 'tdf#128345', source: exported(1, 1491), office: true,
    title: 'Linear transparency starts after the quarter-width border at 60 degrees',
    check(doc, stage) {
      const { angle, stops } = gradient(shape(doc).fill);
      assert.equal(angle, 60);
      // ODP can express the initial border with a repeated first color.
      if (stage === 'saved' && stops[0]![0] === 0) assert.deepEqual(stops.shift(), [0, 'FF0000', 0.2]);
      assert.deepEqual(stops, [[0.25, 'FF0000', 0.2], [1, 'FF0000', 0.8]]);
    },
  },
  {
    file: odp + 'tdf128345_GradientRadial.odp', issue: 'tdf#128345', source: exported(1, 1511), office: true,
    title: 'The radial gradient keeps a red center and a transparent white edge',
    check(doc) {
      const { path, stops } = gradient(shape(doc).fill);
      assert.equal(path, 'circle');
      assert.deepEqual(stops, [[0, 'FF0000', 1], [1, 'FFFFFF', 0]]);
    },
  },
  {
    file: odp + 'tdf134969_TransparencyOnColorGradient.odp', issue: 'tdf#134969', source: exported(1, 1552), office: true,
    title: 'Both color stops have 60% opacity',
    check(doc) {
      const { stops } = gradient(shape(doc).fill);
      assert.deepEqual(stops.map(([, , opacity]) => opacity), [0.6, 0.6]);
    },
  },
  {
    file: xml + 'tdf125554.pptx', issue: 'tdf#125554', source: exported(1, 1311),
    title: 'A single color with changing opacity stays a gradient',
    check(doc) {
      const { stops } = gradient(shape(doc).fill);
      assert.equal(stops[0]![1], stops.at(-1)![1]);
      assert.ok(stops[0]![2] > stops.at(-1)![2]);
    },
  },
  changedTransparency('', 317, 'style'),
  changedTransparency('_1', 337, 'theme'),
  changedTransparency('_2', 357, 'previously translucent theme'),
  {
    file: xml + 'tdf111789.pptx', issue: 'tdf#111789', source: exported(3, 592),
    title: 'Only the first text shape casts the red shadow with 7% transparency',
    check(doc) {
      const shadow = shape(doc).effects?.outerShadow;
      assert.ok(shadow);
      assert.deepEqual(resolveColor(shadow.color), [255, 0, 0, 0.93]);
      assert.equal(shadow.direction, 45);
      assert.equal(shadow.distance, 11);
      assert.equal(shape(doc, 1).effects?.outerShadow, undefined);
    },
  },
  {
    file: xml + 'tdf130058.pptx', issue: 'tdf#130058', source: exported(3, 562),
    title: 'The small black shadow keeps its downward offset and one-percent scale on both axes',
    check(doc) {
      const item = doc.slides[0]!.shapes[0];
      assert.ok(item?.type === 'picture');
      const shadow = item.effects?.outerShadow;
      assert.ok(shadow);
      const color = resolveColor(shadow.color);
      assert.equal(toHex(color), '000000');
      assert.equal(Math.round(100 * (1 - color[3])), 57);
      assert.deepEqual([shadow.direction, shadow.distance, shadow.scaleX, shadow.scaleY], [90, 4, 0.01, 0.01]);
    },
  },
  {
    file: xml + 'tdf144092-emptyShapeTextProps.pptx', issue: 'tdf#144092', source: exported(4, 1183),
    title: 'Typing in an empty shape and empty cells uses the saved paragraph marks and table style',
    async check(doc) {
      const box = ['slides', 0, 'shapes', 1, 'text'], cell = (row: number) => [...first, 'table', 'rows', row, 'cells', 0, 'text'];
      let typed = doc;
      for (const path of [box, cell(0), cell(1)]) typed = applyAll(typed, typeText(typed, caret(path, 0), 'X').ops);
      const saved = await reopen(typed), { theme, colorMap } = sheet(saved);
      for (const path of [box, cell(0), cell(1)]) {
        const text = get(saved, path);
        assert.ok(isRichText(text) && plainText(text) === 'X');
      }
      const style = (path: typeof box) => formattingOf(saved, caret(path, 1)).character.props;
      const rgb = (path: typeof box) => toHex(resolveColor(style(path).color!, { theme: theme.colors, map: colorMap }));
      assert.equal(themeFonts(style(box).font!, theme)?.latin, 'Calibri');
      assert.deepEqual([style(box).size, rgb(box)], [196, '70AD47']);
      assert.equal(rgb(cell(0)), 'FFFFFF');
      assert.deepEqual([style(cell(1)).size, rgb(cell(1))], [96, '70AD47']);
    },
  },
  {
    file: xml + 'tdf144092-tableHeight.pptx', issue: 'tdf#144092', source: imported(4, 738),
    title: 'A row expands past its stored height to fit 96-point text',
    async check(doc) {
      const { rows } = tableEdges(sheet(doc), first, { fonts: fixedFonts(), ...await loadPainters(doc) })!;
      const height = Math.round((rows.at(-1)! - rows[0]!) * 2540 / 72);
      assert.ok(Math.abs(height - 7885) <= 1, `Expected 78.85 mm, got ${height / 100} mm`);
    },
  },
  {
    file: xml + 'tdf149961-autofitIndentation.pptx', issue: 'tdf#149961', source: imported(4, 806),
    title: 'Fitting text to a quarter of its size preserves the hanging indent',
    check(doc) {
      const fit = shape(doc, 1).body?.fit;
      assert.ok(fit?.type === 'text' && fit.scale === 0.25);
      for (const index of [0, 1]) {
        const { indentStart, indentFirst } = paragraphs(shape(doc, index))[0]!.props;
        assert.deepEqual([indentStart, indentFirst], [90, -90]);
      }
    },
  },
];
