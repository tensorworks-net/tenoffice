import { expect, test } from 'vitest';
import { xml } from '../package/xml.ts';
import { readTheme } from './theme.ts';

test('a theme says its colors in the words of today and in those of LibreOffice 7.4', () => {
  const theme = (table: string, colors: Readonly<Record<string, string>>) => xml('loext:theme', { 'loext:name': 'T' }, xml(table, null, Object.entries(colors).map(([name, color]) => xml('loext:color', { 'loext:name': name, 'loext:color': color }))));
  const wanted = { name: 'T', colors: { dk2: { rgb: '010203' }, accent1: { rgb: 'FF0000' } } };
  expect(readTheme(theme('loext:theme-colors', { dark2: '#010203', accent1: '#ff0000' }))).toMatchObject(wanted);
  expect(readTheme(theme('loext:color-table', { dk2: '#010203', accent1: '#ff0000', constructor: '#00ff00' }))).toMatchObject(wanted);
});
