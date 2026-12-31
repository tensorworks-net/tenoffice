import { expect, it } from 'vitest';
import { readZip } from '../../core/package/zip.ts';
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

it('keeps the dimensions and display units of tdf#126292 and tdf#163170 fields across conversions', async () => {
  const field: VisioField = { type: 'field', field: '0', text: 'old' };
  const shapes = [{ unit: 'FT^2', value: 14400 }, { unit: 'CM^2', value: (1 / 2.54) ** 2 }, { unit: 'IN^3', value: 0.125 }, { unit: 'M^2', value: (100 / 2.54) ** 2 }]
    .map((Value, i) => shapeOf(String(i + 1), {}, { text: richText([paragraph([embedded(field)])]), sections: {
      Field: { rows: { 0: { cells: { Value, Format: { value: 'esc(1)', formula: 'FIELDPICTURE(1)' } } } } },
    } }));
  const original = drawingOf(shapes);
  for (const format of ['vsdx', 'vdx'] as const) {
    const bytes = await write(original, format), from = format === 'vdx' ? bytes : readZip(bytes).get('visio/pages/page1.xml')!.read();
    const source = new TextDecoder().decode(from);
    expect(source).toContain('MULTIDIM');
    for (const value of ['100FT^2', '1CM^2', '0.125IN^3', '1M^2']) expect(source).toContain(value);
    const back = await read(bytes);
    expect(shapes.map(({ id }) => fieldText(viewIn(back, id), field, undefined, true))).toEqual(['100 ft.^2', '1 cm^2', '0.125 in.^3', '1 m^2']);
  }
});
