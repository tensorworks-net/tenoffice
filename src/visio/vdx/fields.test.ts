import { expect, it } from 'vitest';
import { embedded, paragraph, richText } from '../../core/text/text.ts';
import { newPage } from '../blank.ts';
import { read, write } from '../files.ts';
import type { Cell, VisioField } from '../model.ts';
import { fieldText } from '../resolve/pages.ts';
import { drawingOf, shapeOf, viewIn } from '../testing.ts';

it('keeps the inherited timeline label for an unsaved field while allowing an explicit empty string', async () => {
  const label: VisioField = { type: 'field', field: '0', text: 'Apr 8' };
  const fields = (value: Cell) => ({ Field: { rows: { 0: { cells: { Value: value } } } } });
  const original = shapeOf('5', {}, { text: richText([paragraph([embedded(label)])]), sections: fields({ value: '2015-04-08T00:00:00', unit: 'DATE' }) });
  const shapes = [{}, { value: '' }, { value: '', unit: 'STR' }].map((value, i) => shapeOf(String(i + 1), {}, { master: '4', sections: fields(value) }));
  const drawing = drawingOf(shapes, { masters: [{ ...newPage('4', 'Milestone'), shapes: [original] }] });
  for (const doc of [drawing, await read(await write(drawing, 'vdx')), await read(await write(drawing, 'vsdx'))]) {
    expect(shapes.map(({ id }) => fieldText(viewIn(doc, id), label))).toEqual(['Apr 8', '', '']);
  }
});
