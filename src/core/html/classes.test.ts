import { expect, test } from 'vitest';
import { isElement, type XmlNode } from '../package/xml.ts';
import { className, withClasses, type Classed, type ClassOptions } from './classes.ts';
import { parseHtml } from './parse.ts';
import { writeHtml } from './write.ts';

const bodyOf = (source: string): readonly XmlNode[] => parseHtml(`<body>${source}</body>`).children.flatMap((node) => (isElement(node) ? node.name === 'body' ? node.children : node.children.filter(isElement).flatMap(({ name, children }) => (name === 'body' ? children : [])) : []));
const classed = (source: string, options?: ClassOptions): { readonly page: string; readonly rules: Classed['rules'] } => {
  const { nodes, rules } = withClasses(bodyOf(source), options);
  return { page: nodes.map(writeHtml).join(''), rules };
};

test('what all elements of a name say is a rule for the name, with the value of most', () => {
  expect(classed('<p style="margin:0">a</p><p style="margin:0">b</p><p style="margin:4pt">c</p>')).toEqual({ page: '<p>a</p><p>b</p><p class="p-1">c</p>', rules: ['p { margin: 0 }', 'p.p-1 { margin: 4pt }'] });
});

test('what only some of them say is a class, one for all that look the same', () => {
  expect(classed('<p>a</p><p style="color:red">b</p><p style="color:red">c</p>')).toEqual({ page: '<p>a</p><p class="p-1">b</p><p class="p-1">c</p>', rules: ['p.p-1 { color: red }'] });
});

test('a class that is there names its kind, and goes if it has nothing to say', () => {
  expect(classed('<p>a</p><p class="quote" style="color:red">b</p><p class="quote" style="color:red;margin:0">c</p><p class="body">d</p>')).toEqual({
    page: '<p>a</p><p class="quote">b</p><p class="quote p-1">c</p><p>d</p>', rules: ['p.quote { color: red }', 'p.p-1 { margin: 0 }'],
  });
});

test('what a name usually looks like is what those without a class do', () => {
  expect(classed('<p style="margin:0">a</p><p class="quote" style="margin:4pt">b</p><p class="quote" style="margin:4pt">c</p>').rules).toEqual(['p { margin: 0 }', 'p.quote { margin: 4pt }']);
});

test('a made class has no name that is there already', () => {
  expect(classed('<p class="p-1" style="color:red">a</p><p style="margin:0">b</p>').rules).toEqual(['p.p-1 { color: red }', 'p.p-2 { margin: 0 }']);
});

test('a side beside all four stays with them, since the later one counts', () => {
  const { rules } = classed('<hr style="border:none;border-top:1pt solid"><hr style="border:none;border-top:2pt solid">');
  expect(rules).toEqual(['hr.hr-1 { border: none; border-top: 1pt solid }', 'hr.hr-2 { border: none; border-top: 2pt solid }']);
});

test('a semicolon in an address does not end what is said', () => {
  expect(classed('<p style="background:url(\'data:image/png;base64,AA\')">a</p>').rules).toEqual(["p { background: url('data:image/png;base64,AA') }"]);
});

test('what is not worth to be said is left out', () => {
  expect(classed('<p style="mso-list:l0;color:red">a</p>', { leaves: (_, property) => property.startsWith('mso-') }).rules).toEqual(['p { color: red }']);
});

test('what does no harm to the others is not a class but for all of a name', () => {
  expect(classed('<p>a</p><p style="white-space:pre-wrap">b  c</p><h1>d</h1>', { spreads: ['white-space', 'pre-wrap'] })).toEqual({ page: '<p>a</p><p>b  c</p><h1>d</h1>', rules: ['p { white-space: pre-wrap }'] });
});

test('the names of styles as those of classes', () => {
  expect(['Intense Quote', 'Überschrift 1', '2 columns', ' (own) '].map(className)).toEqual(['intense-quote', 'überschrift-1', 'n2-columns', 'own']);
});
