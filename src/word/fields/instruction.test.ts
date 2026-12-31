import { expect, test } from 'vitest';
import { linkOf, parseInstruction } from './instruction.ts';

test('arguments and switches', () => {
  const { name, arguments: own, switches, formats } = parseInstruction(' toc \\o "1-3" \\h \\t "My Style,1" \\* MERGEFORMAT ');
  expect({ name, own, switches: Object.fromEntries(switches), formats }).toEqual({ name: 'TOC', own: [], switches: { o: '1-3', h: '', t: 'My Style,1' }, formats: ['MERGEFORMAT'] });
  expect(parseInstruction('DATE \\@"d. M."').switches.get('@')).toBe('d. M.');
  expect(parseInstruction('PAGE').name).toBe('PAGE');
  expect(parseInstruction('  ').name).toBe('');
});

test('quotes and backslashes', () => {
  expect(parseInstruction('QUOTE "a \\"b\\" c:\\\\d"').arguments).toEqual(['a "b" c:\\d']);
  expect(parseInstruction('INCLUDETEXT C:\\\\dir\\\\file.txt').arguments).toEqual(['C:\\dir\\file.txt']);
  expect(parseInstruction('REF \u201cmy name\u201d').arguments).toEqual(['my name']);
  expect(parseInstruction('REF "open').arguments).toEqual(['open']);
  expect(parseInstruction('DOCPROPERTY Label"  \\* MERGEFORMAT ').arguments[0]).toBe('Label');
});

test('fields within are one argument, whatever they say', () => {
  const text = 'IF \x13 MERGEFIELD A \x14x y\x15 = "" "none" "\x13 REF B \x14old\x15!"';
  expect(parseInstruction(text)).toMatchObject({ comparison: { left: { text: 'x y' }, operator: '=', right: { text: '' } }, arguments: ['none', 'old!'] });
  expect(parseInstruction(text, (instruction) => `<${instruction.trim()}>`).arguments[1]).toBe('<REF B>!');
});

test('comparisons', () => {
  expect(parseInstruction('IF 5=5 yes no').comparison).toBeUndefined(); // Word wants spaces between words
  expect(parseInstruction('IF a<>"b c" yes no')).toMatchObject({ comparison: { left: { text: 'a' }, operator: '<>', right: { text: 'b c', quoted: true } }, arguments: ['yes', 'no'] });
  expect(parseInstruction('IF 1 >= 2 "a = b"')).toMatchObject({ comparison: { operator: '>=' }, arguments: ['a = b'] });
});

test('formulas', () => {
  expect(parseInstruction('=SUM(ABOVE) \\# "0.00"')).toMatchObject({ name: '=', formula: 'SUM(ABOVE) ' });
  expect(parseInstruction('= \x13 REF A \x144\x15*2')).toMatchObject({ formula: ' 4*2' });
});

test('where links lead', () => {
  expect(linkOf('HYPERLINK "https://example.com/a" \\l "b" \\o "Tip"')).toEqual({ url: 'https://example.com/a', anchor: 'b', tooltip: 'Tip' });
  expect(linkOf('HYPERLINK \\l "_Toc1"')).toEqual({ anchor: '_Toc1' });
  expect(linkOf('HYPERLINK "" \\l "here"')).toEqual({ anchor: 'here' });
  expect(linkOf('PAGE')).toBeUndefined();
});
