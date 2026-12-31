// Visio's own breaks and character widths, read again after both XML saves.
import assert from 'node:assert/strict';
import { read, write } from '../../src/visio/files.ts';
import { environmentFor } from '../../src/visio/layout/environment.ts';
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
