import { expect, test } from 'vitest';
import { xml } from '../package/xml.ts';
import type { CharacterProps } from '../text/properties.ts';
import { readCharacter, writeCharacter, type CharacterReader, type CharacterWriter } from './character.ts';

const reader: CharacterReader = { font: (name) => name }, writer: CharacterWriter = { font: (family) => family, rgb: (color) => ('rgb' in color ? `#${color.rgb}` : '#000000') };
const read = (attributes: Record<string, string>): unknown => readCharacter(xml('style:text-properties', attributes), reader);

test('a line that there is not in OpenDocument is no line', () => {
  expect(read({ 'style:text-underline-style': 'heavy' })).toEqual({});
  expect(read({ 'style:text-line-through-style': 'zigzag' })).toEqual({});
  expect(read({ 'style:text-underline-type': 'single' })).toEqual({});
});

test('lines by style, type and width', () => {
  expect(read({ 'style:text-underline-style': 'solid' })).toMatchObject({ underline: 'single' });
  expect(read({ 'style:text-underline-style': 'solid', 'style:text-underline-type': 'double' })).toMatchObject({ underline: 'double' });
  expect(read({ 'style:text-underline-style': 'none' })).toMatchObject({ underline: 'none' });
  expect(read({ 'style:text-line-through-type': 'double' })).toMatchObject({ strike: 'double' });
});

test('of small capitals and capitals only one is written', () => {
  expect(read({ 'fo:font-variant': 'small-caps', 'fo:text-transform': 'uppercase' })).toMatchObject({ caps: 'all' });
  expect(read(writeCharacter({ caps: 'small' }, writer)!.attributes as Record<string, string>)).toMatchObject({ caps: 'small' });
  expect((['all', 'small', 'none'] as const).map((caps) => Object.keys(writeCharacter({ caps }, writer)!.attributes))).toEqual([['fo:text-transform'], ['fo:font-variant'], ['fo:text-transform', 'fo:font-variant']]); // one is enough
});

test('two lines in one within brackets that nobody knows have none', () => {
  expect(writeCharacter({ eastAsianLayout: { combine: 'x' } } as unknown as CharacterProps, writer)!.attributes).toEqual({ 'style:text-combine': 'lines' });
});

test('an underline that nobody knows is a plain one', () => {
  for (const underline of ['wiggly', '__proto__']) expect(writeCharacter({ underline } as unknown as CharacterProps, writer)).toMatchObject({ attributes: { 'style:text-underline-style': 'solid' } });
});

test('a size and a width of nothing, as files of Word have them, are not written', () => {
  expect(writeCharacter({ size: 0, sizeComplex: 0, scale: 0 }, writer)?.attributes ?? {}).toEqual({});
  expect(writeCharacter({ sizeComplex: 9, scale: 0.8 }, writer)!.attributes).toEqual({ 'style:font-size-complex': '9pt', 'style:text-scale': '80%' });
});

test('letters above or below the line, of the usual size for that and of another one', () => {
  expect(read({ 'style:text-position': '33% 58%' })).toEqual({ script: 'super' });
  expect(read({ 'fo:font-size': '10pt', 'style:text-position': '-33% 80%' })).toEqual({ size: 8, raise: -3.3 });
  expect(writeCharacter({ size: 8, raise: -3.3 }, writer)!.attributes).toMatchObject({ 'fo:font-size': '8pt', 'style:text-position': '-41.25% 100%' });
  expect(read({ 'style:text-position': '-33% 80%' })).toEqual({ script: 'sub' });
});

test('letters are hollow only if they look like it, and then in the color of their line', () => {
  const blue = { fill: { type: 'solid', color: { rgb: '0000FF' } } } as const, plain: CharacterWriter = { ...writer, rgb: (color) => ('rgb' in color ? color.rgb : '000000') };
  const written = (props: CharacterProps): unknown[] => ['fo:color', 'style:text-outline'].map((name) => writeCharacter(props, plain)?.attributes[name]);
  expect(written({ outline: blue, color: { rgb: 'FF0000' } })).toEqual(['#FF0000', 'false']);
  expect(written({ outline: { width: 1 }, color: { rgb: 'FFFFFF' } })).toEqual(['#FFFFFF', 'false']); // a line without a fill is none
  expect(written({ outline: blue, color: { rgb: 'FFFFFF' } })).toEqual(['#0000FF', 'true']);
  expect(written({ outline: blue, fill: { type: 'none' } })).toEqual(['#0000FF', 'true']);
  expect(written({ outline: true, color: { rgb: 'FF0000' } })).toEqual(['#FF0000', 'true']);
});
