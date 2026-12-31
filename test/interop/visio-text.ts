// Visio's own breaks and character widths, read again after both XML saves.
import assert from 'node:assert/strict';
import { paintText } from '../../src/core/drawing/paint/text.ts';
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { pathBounds, transformRect } from '../../src/core/paint/bounds.ts';
import { IDENTITY, multiply, transformPoint, type Matrix, type Scene } from '../../src/core/paint/scene.ts';
import { read, write } from '../../src/visio/files.ts';
import { placeOf } from '../../src/visio/formula/parse.ts';
import { environmentFor } from '../../src/visio/layout/environment.ts';
import { measuring } from '../../src/visio/layout/measure.ts';
import { shapeText } from '../../src/visio/layout/paint.ts';
import { sizeOf } from '../../src/visio/resolve/pages.ts';
import { pageSheets, type SheetView } from '../../src/visio/resolve/sheets.ts';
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
      checkSize(name, pageSheets(original, original.pages[index]!).shapes[0]!, view, size.scale);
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
  console.log({ labels: original.pages.length, positions, measurements: original.pages.length * 6 });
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
      const width = fonts.width(letter, font, item) * scale + spacing + (letter === ' ' || letter === '\u00a0' ? wordSpacing : 0);
      if (rtl) left -= width;
      if (letter.trim()) result.push([letter, ...transformPoint(matrix, left, item.y)]);
      if (!rtl) left += width;
    }
  }
  return result;
}

// These controls include the results of TEXTWIDTH and TEXTHEIGHT saved
// by Visio. Calculate afresh and compare with the original XML each time.
const measures = [placeOf('Value', 'User', 'W'), placeOf('Value', 'User', 'H')];
function checkSize(name: string, source: SheetView, view: SheetView, scale: number): void {
  for (const cell of measures) {
    const wanted = Number(source.find(cell)!.cell.value), actual = view.number(cell);
    assert.ok(Math.abs(actual - wanted) * scale < 0.01, `${name} ${cell.key} ${actual} vs ${wanted}`);
  }
}

type Span = [from: number, middle: number, length: number, thickness?: number];

// PDF can split or join adjacent spans in the same place. A double
// underline may also repeat an overline at exactly the same coordinates.
function combined(spans: Span[]): Span[] {
  const unique = new Map(spans.map((s) => [s.join(), s])), result: Span[] = [];
  for (const [start, middle, length, weight] of [...unique.values()].sort(([a], [b]) => a - b)) {
    const adjacent = result.find(([x, y, width, height]) => Math.abs(x + width - start) < 0.04 && Math.abs(y - middle) < 0.011
      && Math.abs((weight ?? 0) - (height ?? 0)) < 0.011);
    if (adjacent) adjacent[2] += length;
    else result.push(weight === undefined ? [start, middle, length] : [start, middle, length, weight]);
  }
  return result;
}

function checkRules(scene: Scene, name: string, expected: Span[], vertical: boolean): number {
  const paths: Span[] = [];
  function visit(items: Scene, matrix: Matrix): void {
    for (const item of items) {
      if (item.type === 'group') visit(item.items, item.transform ? multiply(matrix, item.transform) : matrix);
      if (item.type !== 'path' || !item.fill) continue;
      const { x, y, width, height } = transformRect(matrix, pathBounds(item.path));
      paths.push(vertical ? [y, x + width / 2, height, width] : [x, y + height / 2, width, height]);
    }
  }
  visit(scene, IDENTITY);
  const wanted = combined(expected), actual = combined(paths);
  for (const span of wanted) {
    const at = actual.findIndex((a) => span.every((value, i) => Math.abs(a[i]! - value!) < 0.08));
    assert.ok(at >= 0, `${name} lacks ${span}, remaining: ${JSON.stringify(actual)}`);
    actual.splice(at, 1);
  }
  assert.deepEqual(actual, [], name);
  return wanted.length;
}

type Rules = Record<string, [number, number, number, number][]>;
export async function checkDecorations(data: Uint8Array, expected: Rules, centers: boolean): Promise<void> {
  const original = await read(data), environment = { fonts: officeFonts() }, controls = Object.entries(expected);
  const measure = measuring(environment);
  let decorations = 0;
  for (const drawing of [original, await read(await write(original)), await read(await write(original, 'vdx'))]) {
    assert.equal(drawing.pages.length, controls.length);
    const paint = environmentFor(drawing, environment);
    for (const [index, page] of drawing.pages.entries()) {
      const [name, rules] = controls[index]!, view = pageSheets(drawing, page, measure).shapes[0]!, body = textBody(view);
      const size = sizeOf(drawing, page);
      checkSize(name, pageSheets(original, original.pages[index]!).shapes[0]!, view, size.scale);
      const layout = shapeText(view, size, paint, undefined, [false, false])!;
      const vertical = body.direction === 'eastAsian';
      const wanted = rules.map(([x, y, length, weight]): Span => vertical ? [y, x, length, weight]
        : [x, centers ? y : y + weight / 2, length, weight]);
      decorations += checkRules(paintText(layout, body, paint), name, wanted, vertical);
    }
  }
  assert.equal(decorations, (centers ? 33 : 127) * 3);
  console.log({ decorations, measurements: controls.length * 6 });
}

type Columns = Record<string, { letters: Position[]; lines?: [number, number, number][] }>;
export async function checkVertical(data: Uint8Array, expected: Columns): Promise<void> {
  const original = await read(data), environment = { fonts: officeFonts() }, controls = Object.entries(expected);
  // These signs are turned or shifted in their squares to simulate a
  // vertical variant. The PDF uses a different glyph with its own origin.
  const simple = ([letter]: Position) => !'、。「」ー，（）：〜…ァッ→'.includes(letter);
  const measure = measuring(environment);
  let vertical = 0, rules = 0;
  for (const drawing of [original, await read(await write(original)), await read(await write(original, 'vdx'))]) {
    assert.equal(drawing.pages.length, controls.length);
    const paint = environmentFor(drawing, environment);
    for (const [index, page] of drawing.pages.entries()) {
      const [name, { letters, lines }] = controls[index]!;
      const size = sizeOf(drawing, page), view = pageSheets(drawing, page, measure).shapes[0]!;
      checkSize(name, pageSheets(original, original.pages[index]!).shapes[0]!, view, size.scale);
      if (!letters.length) continue; // outlines only
      const layout = shapeText(view, size, paint, undefined, [false, false])!;
      const scene = paintText(layout, textBody(view), paint), placed = origins(scene, environment.fonts);
      if (lines?.length) rules += checkRules(scene, name, lines.map(([x, y, length]) => [y, x, length]), true);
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
  assert.equal(rules, 29 * 3);
  console.log({ vertical, rules, measurements: controls.length * 6 });
}

type Mixed = { pages: Record<string, [word: string, x: number][][]> };
export async function checkMixed(data: Uint8Array, { pages }: Mixed): Promise<void> {
  const original = await read(data), environment = { fonts: officeFonts() }, measure = measuring(environment);
  const controls = Object.entries(pages);
  let mixed = 0;
  for (const drawing of [original, await read(await write(original)), await read(await write(original, 'vdx'))]) {
    assert.equal(drawing.pages.length, controls.length);
    const paint = environmentFor(drawing, environment);
    for (const [index, page] of drawing.pages.entries()) {
      const [name, lines] = controls[index]!, size = sizeOf(drawing, page);
      const source = pageSheets(original, original.pages[index]!).shapes[0]!, view = pageSheets(drawing, page, measure).shapes[0]!;
      checkSize(name, source, view, size.scale);
      const layout = shapeText(view, size, paint)!;
      const placed = origins(paintText(layout, textBody(view), paint), environment.fonts);
      let at = 0, last = -Infinity;
      for (const line of lines) {
        const top = placed[at]![2];
        assert.ok(top > last, name);
        for (const [word, x] of line) {
          const letters = placed.slice(at, at + word.length);
          assert.equal(letters.map(([c]) => c).join(''), word, name);
          assert.ok(letters.every(([, , y]) => y === top), name);
          const left = Math.min(...letters.map(([, x]) => x));
          assert.ok(Math.abs(left - x) < 0.35, `${name} ${word} at ${left} vs ${x}`);
          at += word.length;
          mixed++;
        }
        last = top;
      }
      assert.equal(placed.length, at, name);
    }
  }
  assert.equal(mixed, 212 * 3);
  console.log({ mixed, measurements: controls.length * 6 });
}
