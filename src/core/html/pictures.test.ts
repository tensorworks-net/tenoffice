import { expect, test } from 'vitest';
import { isOnlyPicture, withPictures } from './pictures.ts';

test('what "Copy image" puts beside the picture shows nothing else', () => {
  expect(isOnlyPicture('<meta charset="utf-8"><img src="https://x.org/a.png" alt="A boat">')).toBe(true);
  expect(isOnlyPicture('<a href="https://x.org/"><img src="a.png"></a>\n')).toBe(true);
});

test('text, a table or a second picture are more than a picture', () => {
  for (const more of ['a word', '<img src="b.png">', '<table><tr><td></table>']) expect(isOnlyPicture(`<img src="a.png">${more}`)).toBe(false);
  expect(isOnlyPicture('<p>none</p>')).toBe(false);
});

const png = (): Promise<Blob> => Promise.resolve(new Blob([Uint8Array.of(1, 2)], { type: 'image/png' }));

test('pictures come into the page, each fetched once', async () => {
  const asked: string[] = [], load = (url: string): Promise<Blob> => { asked.push(url); return png(); };
  expect(await withPictures('<img alt="a > b" src="https://x.org/a?b=1&amp;c=2"><IMG SRC=\'https://x.org/a?b=1&amp;c=2\'>', load)).toBe('<img alt="a > b" src="data:image/png;base64,AQI="><IMG SRC="data:image/png;base64,AQI=">');
  expect(asked).toEqual(['https://x.org/a?b=1&c=2']);
});

test('what cannot be had, is no picture or is none of the web stays as it is', async () => {
  const page = '<img src="https://x.org/gone"><img src="data:image/gif;base64,AA"><p title=\'src="https://x.org/a"\'>src="https://x.org/a"</p>';
  expect(await withPictures(page, () => Promise.reject(new Error('404')))).toBe(page);
  expect(await withPictures(page, () => Promise.resolve(new Blob(['<html>'], { type: 'text/html' })))).toBe(page);
});
