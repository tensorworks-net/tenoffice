import { expect, test } from 'vitest';
import { applyAll } from '../../core/document/op.ts';
import { setCell, settled } from '../edit/index.ts';
import { read, write } from '../files.ts';
import { drawingOf, shapeOf, viewIn } from '../testing.ts';
import { placeOf } from './parse.ts';
import { cellValue } from './value.ts';

function result(formula: string): number | string {
  const view = viewIn(drawingOf([shapeOf('1', { Cost: ['fallback', formula] })]), '1', true);
  return cellValue(view.value('Cost')!);
}

test('currency IDs, currency literals, and amounts larger than the precision of a double', () => {
  expect(result('CY(12.25,11)')).toBe('12.2500USD');
  expect(result('CY(2,56)')).toBe('2.0000ARS');
  expect(result('CY(2,204)')).toBe('2.0000CSD');
  expect(result('CY("922337203685477.5807","EUR")')).toBe('922337203685477.5807EUR');
  expect(result('CY("-922337203685477.5808","EUR")')).toBe('-922337203685477.5808EUR');
  for (const invalid of ['CY("922337203685477.5808")', 'CY("abc")', 'CY(1,"ABC")', 'CY(1,52)', 'CY(1,205)']) {
    expect(result(`ISERRVALUE(${invalid})`)).toBe(1);
  }
});

test('currency arithmetic respects codes and rounds once at four decimal places', () => {
  expect(result('-(1.23GBP + CY(0.56,"GBP"))*3')).toBe('-5.3700GBP');
  expect(result('CY(100000,10)*0.00001')).toBe('1.0000EUR');
  expect(result('CY(1,1)+2.5CAD')).toBe('3.5000CAD');
  expect(result('CY(1,11)/3')).toBe('0.3333USD');
  expect(result('ISERRVALUE(1USD+1EUR)')).toBe(1);
  expect(result('ISERROR(1USD/0)')).toBe(1);
});

test('a currency picture takes its symbol from the value and its separators from the language', () => {
  expect(result('FORMATEX(CY(1234.5,"USD"),"#,##0.00 UUU",,,1031)')).toBe('1.234,50 USD');
  expect(result('FORMAT(CY(2,10),"U 0.00")')).toBe('€ 2.00');
  expect(result('FORMAT(CY(2,"XXX"),"0.00 U")')).toBe('2.00');
  expect(result('FORMAT(CY(2),"0.00 UUU")')).toBe('2.00 USD');
});

test('recalculation and both XML formats keep the currency of a cached cost', async () => {
  const path = ['pages', 0, 'shapes', 0], formula = 'User.Cost*2';
  const start = drawingOf([shapeOf('1', {}, { sections: { User: { rows: { Cost: { cells: { Value: { value: '12.3400EUR', unit: 'CY' } } } } } } })]);
  const made = applyAll(start, settled(start, setCell(start, undefined, path, 'User.Total', { formula })).ops);
  expect(viewIn(made, '1').number(placeOf('Value', 'User', 'Total'))).toBeCloseTo(24.68);
  for (const format of ['vsdx', 'vdx'] as const) {
    const drawing = await read(await write(made, format));
    expect(drawing.pages[0]!.shapes[0]!.sections['User']!.rows['Total']!.cells['Value']).toMatchObject({ value: '24.6800EUR', unit: 'CY', formula });
    expect(viewIn(drawing, '1', true).string(placeOf('Value', 'User', 'Total'))).toBe('24.6800EUR');
  }
});
