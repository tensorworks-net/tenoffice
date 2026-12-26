import { expect, test } from 'vitest';
import { pathOf, urlOf } from './addresses.ts';

test('paths become the addresses that Office makes of them, and paths again', () => {
  for (const [path, url] of [
    ['C:\\My files\\100% C#.avi', 'file:///C:\\My%20files\\100%25%20C%23.avi'], ['\\\\server\\share\\a b.doc', 'file:///\\\\server\\share\\a%20b.doc'],
    ['https://example.org/a%20b?c#d', 'https://example.org/a%20b?c#d'], ['mailto:someone@example.org', 'mailto:someone@example.org'], ['Meetings%20in%20May.html', 'Meetings%20in%20May.html'],
  ] as const) expect([urlOf(path), pathOf(url)]).toEqual([url, path]);
});

test('spaces are nowhere in an address, and folders above are divided by slashes', () => {
  expect(urlOf('http://example.org/power cut.gif')).toBe('http://example.org/power%20cut.gif');
  expect(urlOf('..\\..\\Current Project\\e0025.mov')).toBe('../../Current%20Project/e0025.mov');
});
