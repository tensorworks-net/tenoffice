import { expect, it } from 'vitest';
import { newPage } from '../blank.ts';
import { read, write } from '../files.ts';
import type { VisioDocument, VisioShape } from '../model.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { drawingOf, shapeOf } from '../testing.ts';

const group = (id: string, shapes: readonly VisioShape[], props: Partial<VisioShape> = {}, width = 9) =>
  shapeOf(id, { Width: width }, { type: 'group', shapes, ...props });
const timeline = { ...newPage('2', 'Timeline'), shapes: [group('5', [shapeOf('6'), shapeOf('7')])] };
const tick = { ...newPage('4', 'Interim'), shapes: [group('5', [shapeOf('6', { Width: [1, 'Sheet.5!Width'] })], {}, 0.5)] };
const nested = (id: string, name?: string) => group(id, [shapeOf(String(Number(id) + 1), {}, { masterShape: '6' })], {
  masterShape: '5', cells: {}, ...(name && { name }),
});
const drawing = (groups: readonly VisioShape[], masters: VisioDocument['masters'] = [timeline, tick]) =>
  drawingOf([group('1', [shapeOf('2', {}, { masterShape: '6' }), shapeOf('3', {}, { masterShape: '7' }), ...groups], { master: '2' })], { masters });

it('recovers the hidden tick master in a timeline whose ticks refer to the enclosing root', async () => {
  const doc = drawing([nested('10', 'Interim'), nested('12'), nested('14', 'Interim.14')]);
  const warnings: string[] = [], fixed = await read(await write(doc), { onWarning: ({ message }) => warnings.push(message) });
  expect(warnings.filter((message) => message.includes('nested group'))).toHaveLength(3);
  for (const one of [fixed, await read(await write(fixed)), await read(await write(fixed, 'vdx'))]) {
    const sheet = pageSheets(one, one.pages[0]!, true);
    expect([...sheet.all()]).toHaveLength(9);
    for (const id of ['10', '12', '14']) {
      const view = sheet.get(id)!;
      expect(view.shape?.master).toBe('4');
      expect(view.shape?.masterShape).toBeUndefined();
      expect(view.number('Width')).toBe(0.5);
      expect(view.shapes[0]!.number('Width')).toBe(0.5);
    }
  }
});

it('leaves ambiguous, unmatched, differently shaped and valid instances alone', async () => {
  const examples = [
    drawing([nested('10')]), drawing([nested('10', 'Other')]),
    drawing([nested('10', 'Interim')], [timeline, tick, { ...tick, id: '8' }]),
    drawing([nested('10', 'Interim')], [timeline, { ...tick, shapes: [group('5', [shapeOf('9')])] }]),
    drawing([{ ...nested('10', 'Interim'), masterShape: '7' }]),
  ];
  for (const doc of examples) {
    const back = await read(await write(doc)), tick = back.pages[0]!.shapes[0]!.shapes![2]!;
    expect(tick.master).toBeUndefined();
    expect(tick.masterShape).toBe(doc.pages[0]!.shapes[0]!.shapes![2]!.masterShape);
  }
});
