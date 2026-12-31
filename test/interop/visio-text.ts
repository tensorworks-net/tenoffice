// Visio's own breaks and character widths, read again after both XML saves.
import assert from 'node:assert/strict';
import { read, write } from '../../src/visio/files.ts';
import { environmentFor } from '../../src/visio/layout/environment.ts';
import { measuring } from '../../src/visio/layout/measure.ts';
import { shapeText } from '../../src/visio/layout/paint.ts';
import { sizeOf } from '../../src/visio/resolve/pages.ts';
import { pageSheets } from '../../src/visio/resolve/sheets.ts';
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
