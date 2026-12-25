import { expect, test } from 'vitest';
import { readKept } from './kept.ts';
import { parseXml, serialize } from './xml.ts';

test('what has been serialized is read as it was', () => {
  const xml = '<w:a w:x="1 &amp; 2" y="&#9;&lt;"><b/>text &amp; &#x41;\n<c>é</c></w:a>', { children } = parseXml(`<kept>${xml}<d/></kept>`);
  expect(readKept(children.map(serialize).join(''))).toEqual(children);
  expect(readKept('')).toEqual([]);
});

test('and nothing else', () => {
  for (const bad of ['<a>', '</a>', '<a></b>', 'text', '<a x=1/>', '<a>&</a>', '<a>\u0000</a>', '<a', '<a x="<"/>', '<!-- -->', '<?a?>', '<a>'.repeat(1000) + '</a>'.repeat(1000)]) expect(readKept(bad), bad).toBeUndefined();
});

test('names that every object knows are names like others', () => {
  const [element] = readKept('<a __proto__="1" constructor="2"/>')!;
  expect(Object.entries(element!.attributes)).toEqual([['__proto__', '1'], ['constructor', '2']]);
});

test('a very long one that is broken is soon known for it', () => {
  const start = performance.now();
  for (const long of [`<a${' '.repeat(1e5)}`, `<a${' b="1"'.repeat(3e4)}`, '<a b="'.repeat(3e4), 'a'.repeat(1e5) + '<', '&a'.repeat(1e5)]) expect(readKept(long)).toBeUndefined();
  expect(performance.now() - start).toBeLessThan(1000);
});
