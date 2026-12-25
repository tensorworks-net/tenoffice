import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CorpusDocument } from '../corpus/index.ts';
import { cssWeight, fontconfig } from './fonts.ts';
import type { AliasTable } from './fonts.ts';
import { parseBoxes, schedule } from './render.ts';

test('words with their boxes are read page by page', () => {
  const html = `<page width="595.304000" height="841.890000"><word xMin="1.0004" yMin="2" xMax="3" yMax="4">a &amp; b</word></page>
		<page width="100" height="50"></page>`;
  assert.deepEqual(parseBoxes(html).pages, [
    { width: 595.304, height: 841.89, words: [['a & b', 1, 2, 3, 4]] },
    { width: 100, height: 50, words: [] },
  ]);
});

test('formats take turns, then sources, and damaged documents come last', () => {
  const document = (format: string, source: string, sha256: string, flags: string[] = []) =>
    ({ sha256, format, source, flags }) as CorpusDocument;
  const documents = [
    document('docx', 'poi', '1'),
    document('docx', 'poi', '2'),
    document('docx', 'enron', '3'),
    document('rtf', 'poi', '4'),
    document('odt', 'poi', '0', ['corrupt']),
  ];
  assert.deepEqual(
    schedule(documents.toReversed()).map(({ sha256 }) => sha256),
    ['1', '4', '3', '2', '0'],
  );
});

test('fontconfig weights become CSS weights', () => {
  assert.deepEqual([0, 50, 80, 90, 200, 210, 300].map(cssWeight), [100, 300, 400, 450, 700, 900, 950]);
});

test('the fontconfig file escapes names and leaves out aliases to themselves', () => {
  const aliases: AliasTable = {
    metric: { 'A & B': 'C', D: 'D' },
    similar: {},
    symbol: {},
    generic: {},
    language: {},
    default: 'C',
  };
  const xml = fontconfig({ fonts: '/f', cache: '/c', aliases, complete: false });
  assert.ok(xml.includes('<family>A &amp; B</family><accept><family>C</family></accept>'));
  assert.ok(!xml.includes('<family>D</family>'));
});
