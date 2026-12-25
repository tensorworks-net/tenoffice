import { expect, test } from 'vitest';
import { overlay } from './styles.ts';

test('what a style says takes the place of the same said otherwise below it', () => {
  expect(overlay([{ 'style:use-window-font-color': 'true', 'fo:padding-left': '1cm' }, { 'fo:color': '#ffffff', 'fo:padding': '0cm' }])).toEqual({ 'fo:color': '#ffffff', 'fo:padding': '0cm' });
});

test('one layer may say a thing for all sides and for one', () => {
  expect(overlay([{}, { 'fo:padding-left': '1cm', 'fo:padding': '0cm' }])).toEqual({ 'fo:padding-left': '1cm', 'fo:padding': '0cm' });
});
