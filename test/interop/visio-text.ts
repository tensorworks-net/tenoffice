// Visio's own breaks and character widths, read again after both XML saves.
import assert from 'node:assert/strict';
import { paintText } from '../../src/core/drawing/paint/text.ts';
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { IDENTITY, multiply, transformPoint, type Matrix, type Scene } from '../../src/core/paint/scene.ts';
import { read, write } from '../../src/visio/files.ts';
import { environmentFor } from '../../src/visio/layout/environment.ts';
import { measuring } from '../../src/visio/layout/measure.ts';
import { shapeText } from '../../src/visio/layout/paint.ts';
import { sizeOf } from '../../src/visio/resolve/pages.ts';
import { pageSheets } from '../../src/visio/resolve/sheets.ts';
import { textBody } from '../../src/visio/resolve/text.ts';
import { officeFonts } from '../../tools/lab-fonts.ts';

type Scales = Record<string, { scale: number; lines: string[] }>;
export async function checkScales(data: Uint8Array, expected: Scales): Promise<void> {
  const original = await read(data), environment = { fonts: officeFonts() };
  let scales = 0;
  for (const drawing of [original, await read(await write(original)), await read(await write(original, 'vdx'))]) {
    const page = drawing.pages[0]!, sheets = pageSheets(drawing, page), size = sizeOf(drawing, page);
    for (const [name, { scale, lines }] of Object.entries(expected)) {
      const view = sheets.shapes.find(({ shape }) => shape?.name === name)!;
      const layout = shapeText(view, size, environmentFor(drawing, environment))!;
      const actual = layout.block.parts.flatMap((part) => part.lines.map((line) => {
        let text = '';
        for (const fragment of line.fragments) {
          if (fragment.kind !== 'text' && fragment.kind !== 'label') continue;
          assert.equal(fragment.style.scale ?? 1, scale, name);
          if (fragment.kind === 'text') text += fragment.text;
        }
        return text.trimEnd();
      }));
      assert.deepEqual(actual, lines, name);
      scales++;
    }
  }
  assert.equal(scales, 21);
  console.log({ scales });
}

// One measured text on each page. PDF runs can join adjacent spans in
// the same face, so compare their letters at the measured size and baseline.
type Position = readonly [text: string, leftOrSize: number, baseline: number];
type Positions = Record<string, { height: number } & ({ lines: Position[] } | { parts: Position[] })>;
const joined = (positions: readonly Position[]): Position[] => positions.flatMap(([text, size, y]) =>
  Array.from(text.replace(/\s/g, ''), (letter): Position => [letter, size, y]));
export async function checkPositions(data: Uint8Array, expected: Positions, count: number): Promise<void> {
  const original = await read(data), environment = { fonts: officeFonts() }, measure = measuring(environment);
  let positions = 0;
  for (const drawing of [original, await read(await write(original)), await read(await write(original, 'vdx'))]) {
    const controls = Object.entries(expected);
    assert.equal(drawing.pages.length, controls.length);
    for (const [index, page] of drawing.pages.entries()) {
      const [name, sample] = controls[index]!, size = sizeOf(drawing, page);
      const view = pageSheets(drawing, page, measure).shapes[0]!;
      const { block, matrix } = shapeText(view, size, environmentFor(drawing, environment))!;
      const height = measure(view, view.number('TxtWidth', view.number('Width'))).height * size.scale;
      assert.ok(Math.abs(height - sample.height) < 0.02, `${name} height ${height} vs ${sample.height}`);
      const placed: Position[] = [];
      for (const part of block.parts) for (const line of part.lines) {
        const fragments = line.fragments.filter((fragment) => fragment.kind === 'text' && fragment.text?.trim());
        const top = matrix[5] + part.y + line.top;
        if ('lines' in sample) {
          if (!fragments.length) continue;
          const text = fragments.map(({ text }) => text).join('').replace(/\s/g, '');
          placed.push([text, matrix[4] + part.x + fragments[0]!.x, top + line.baseline]);
        } else for (const fragment of fragments) placed.push([fragment.text!, fragment.font!.size, top + fragment.baseline]);
      }
      const actual = 'lines' in sample ? placed : joined(placed), wanted = 'lines' in sample ? sample.lines : joined(sample.parts);
      assert.equal(actual.length, wanted.length, name);
      for (const [i, [text, x, y]] of wanted.entries()) {
        const [shown, left, baseline] = actual[i]!;
        assert.equal(shown, text, name);
        assert.ok(Math.abs(left - x) < 0.12 && Math.abs(baseline - y) < 0.12, `${name} ${text} ${left},${baseline} vs ${x},${y}`);
      }
      positions += actual.length;
    }
  }
  assert.equal(positions, count * 3);
  console.log({ labels: original.pages.length, positions });
}

// Compare the origins in the painted scene, down to the quarter turns
// within the text block. The PDF stores some groups in logical order.
function origins(scene: Scene, fonts: Fonts, matrix: Matrix = IDENTITY): Position[] {
  const result: Position[] = [];
  for (const item of scene) {
    if (item.type === 'group') result.push(...origins(item.items, fonts, item.transform ? multiply(matrix, item.transform) : matrix));
    if (item.type !== 'text') continue;
    const { font, spacing = 0, wordSpacing = 0, scale = 1, rtl } = item;
    let left = item.x + (rtl ? item.width : 0);
    for (const letter of item.text) {
      const width = fonts.width(letter, font, item) * scale + spacing + (letter === ' ' ? wordSpacing : 0);
      if (rtl) left -= width;
      if (letter.trim()) result.push([letter, ...transformPoint(matrix, left, item.y)]);
      if (!rtl) left += width;
    }
  }
  return result;
}

type Columns = Record<string, { letters: Position[] }>;
export async function checkVertical(data: Uint8Array, expected: Columns): Promise<void> {
  const original = await read(data), environment = { fonts: officeFonts() }, controls = Object.entries(expected);
  // These signs are turned or shifted in their squares to simulate a
  // vertical variant. The PDF uses a different glyph with its own origin.
  const simple = ([letter]: Position) => !'、。「」ー，（）：〜…ァッ→'.includes(letter);
  let vertical = 0;
  for (const drawing of [original, await read(await write(original)), await read(await write(original, 'vdx'))]) {
    assert.equal(drawing.pages.length, controls.length);
    const paint = environmentFor(drawing, environment);
    for (const [index, page] of drawing.pages.entries()) {
      const [name, { letters }] = controls[index]!;
      if (!letters.length) continue; // outlines only
      const view = pageSheets(drawing, page).shapes[0]!;
      const layout = shapeText(view, sizeOf(drawing, page), paint, undefined, [false, false])!;
      const placed = origins(paintText(layout, textBody(view), paint), environment.fonts);
      assert.deepEqual(placed.map(([c]) => c).sort(), letters.map(([c]) => c).sort(), name);
      for (const [c, x, y] of letters.filter(simple)) {
        const at = placed.findIndex(([shown, left, top]) => shown === c && Math.abs(left - x) < 0.35 && Math.abs(top - y) < 0.35);
        assert.ok(at >= 0, `${name} lacks ${c} at ${x},${y}`);
        placed.splice(at, 1);
        vertical++;
      }
    }
  }
  assert.equal(vertical, 255 * 3);
  console.log({ vertical });
}
