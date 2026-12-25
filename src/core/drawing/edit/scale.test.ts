import { expect, test } from 'vitest';
import type { Shape } from '../model.ts';
import { paragraph, run } from '../../text/text.ts';
import { table } from './insert.ts';
import { scaleFrame, scaleListStyle, scaleLooks } from './scale.ts';

test('all that has a size gets another, and what is a share of something stays', () => {
  const shape: Shape = {
    type: 'shape', id: '2', line: { width: 2 }, body: { insetLeft: 8, columns: 2, columnGap: 10 }, effects: { glow: { radius: 5, color: { rgb: 'FF0000' } }, outerShadow: { blur: 4, distance: 6, direction: 45, color: { rgb: '000000' } } },
    text: { blocks: [paragraph([run('a', { size: 20, bold: true })], { indentStart: 30, spaceBefore: 10, lineSpacing: { exactly: 12 }, tabs: [{ at: 40 }], level: 1 })] },
  };
  expect(scaleLooks(shape, 0.5)).toMatchObject({
    line: { width: 1 }, body: { insetLeft: 4, columns: 2, columnGap: 5 }, effects: { glow: { radius: 2.5 }, outerShadow: { blur: 2, distance: 3, direction: 45 } },
    text: { blocks: [{ props: { indentStart: 15, spaceBefore: 5, lineSpacing: { exactly: 6 }, tabs: [{ at: 20 }], level: 1 }, content: [{ props: { size: 10, bold: true } }] }] },
  });
  expect(scaleLooks(shape, 1)).toBe(shape);
});

test('tables are scaled with their columns and rows, groups with what is in them', () => {
  const own = { ...table(1, 2, { x: 0, y: 0, width: 200 }), id: '3' }, frame = { x: 0, y: 0, width: 200, height: 50 };
  const { width } = own.table.columns[0]!, { height } = own.table.rows[0]!;
  const scaled = scaleLooks({ type: 'group', id: '4', frame, inner: frame, children: [own, { type: 'shape', id: '5', line: { width: 3 } }] }, 2);
  expect(scaled).toMatchObject({ frame, children: [{ table: { columns: [{ width: width * 2 }, {}], rows: [{ height: height * 2 }] } }, { line: { width: 6 } }] });
});

test('frames are scaled about the corner, styles level by level', () => {
  expect(scaleFrame({ x: 10, y: 20, width: 30, height: 40, rotation: 5 }, 2, 1, 2)).toEqual({ x: 21, y: 42, width: 60, height: 80, rotation: 5 });
  expect(scaleListStyle({ levels: [{ character: { size: 18 } }, undefined, { paragraph: { indentStart: 10 } }] }, 0.5)).toEqual({ levels: [{ character: { size: 9 } }, undefined, { paragraph: { indentStart: 5 } }] });
});
