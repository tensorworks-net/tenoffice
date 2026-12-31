import { expect, test } from 'vitest';
import { plainText, richText } from '../../core/text/text.ts';
import { read, write } from '../files.ts';
import { drawingOf, shapeOf } from '../testing.ts';

test('large VDX fragments retain non-ASCII labels, long shape data and supplementary characters', async () => {
  const text = 'Crème & 東京 𐐀'.repeat(1024), value = '0123456789'.repeat(4000);
  const shapes = Array.from({ length: 6 }, (_, i) => shapeOf(String(i + 1), { Comment: value }, {
    text: richText(text), sections: { Property: { rows: { Notes: { cells: { Value: { value, unit: 'STR' }, Label: { value } } } } } },
  }));
  const source = drawingOf(shapes), bytes = await write(source, 'vdx');
  expect(bytes.length).toBeGreaterThan(524288);
  const again = await read(bytes);
  expect(again.pages[0]!.shapes).toHaveLength(shapes.length);
  for (const shape of again.pages[0]!.shapes) {
    expect(plainText(shape.text!)).toEqual(text);
    expect(shape.cells['Comment']?.value).toBe(value);
    expect(shape.sections['Property']?.rows['Notes']?.cells).toMatchObject({ Label: { value }, Value: { value, unit: 'STR' } });
  }
});
