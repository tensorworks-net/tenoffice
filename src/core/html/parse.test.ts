import { expect, test } from 'vitest';
import { child, serialize } from '../package/xml.ts';
import { parseHtml } from './parse.ts';

// What is in the body, as text.
const body = (source: string): string => {
  const element = child(parseHtml(source), 'body')!;
  return element.children.map(serialize).join('');
};

test('tags that are left out are put in', () => {
  expect(body('<p>a<p>b<ul><li>c<li>d</ul>')).toBe('<p>a</p><p>b</p><ul><li>c</li><li>d</li></ul>');
  expect(body('<dl><dt>a<dd>b<dt>c</dl>')).toBe('<dl><dt>a</dt><dd>b</dd><dt>c</dt></dl>');
  expect(body('<table><td>a<td>b<tr><th>c</table>d')).toBe('<table><tbody><tr><td>a</td><td>b</td></tr><tr><th>c</th></tr></tbody></table>d');
  expect(body('<h1>a<h2>b')).toBe('<h1>a</h1><h2>b</h2>');
});

test('the head takes what belongs there', () => {
  expect(serialize(parseHtml('<title>a &amp; <b></title><style>p > a {}</style><p>x'))).toBe(
    '<html><head><title>a &amp; &lt;b&gt;</title><style>p &gt; a {}</style></head><body><p>x</p></body></html>');
});

test('overlapping formatting goes on in the next paragraph', () => {
  expect(body('<b>1<p>2</b>3</p>')).toBe('<b>1</b><p><b>2</b>3</p>');
  expect(body('<b><i>a</b>b</i>')).toBe('<b><i>a</i></b><i>b</i>');
  expect(body('<p><b>a<p>b')).toBe('<p><b>a</b></p><p><b>b</b></p>');
  expect(body('<a href=1>a<a href=2>b</a>')).toBe('<a href="1">a</a><a href="2">b</a>');
});

test('Office XML in an HTML page can close its own tags', () => {
  const group = '<v:group><o:lock/><v:shape><v:imagedata/><x:clientdata/></v:shape></v:group>';
  expect(body(group)).toBe(group);
  expect(body('<span/>word')).toBe('<span>word</span>');
});

test('formatting ends with its cell', () => {
  expect(body('<table><tr><td><b>a<td>b</table>c')).toBe('<table><tbody><tr><td><b>a</b></td><td>b</td></tr></tbody></table>c');
});

test('what does not belong in a table goes before it', () => {
  expect(body('<table>x<tr>y<td>z</table>')).toBe('xy<table><tbody><tr><td>z</td></tr></tbody></table>');
  expect(body('<table><tr><b>y<td>z</table>')).toBe('<b>y</b><table><tbody><tr><td>z</td></tr></tbody></table>');
});

test('nested tables', () => {
  expect(body('<table><tr><td>a<table><tr><td>b</table>c</table>d')).toBe(
    '<table><tbody><tr><td>a<table><tbody><tr><td>b</td></tr></tbody></table>c</td></tr></tbody></table>d');
});

test('a table ends a paragraph only where there is a doctype', () => {
  expect(body('<p>a<table></table>')).toBe('<p>a<table/></p>');
  expect(body('<!doctype html><p>a<table></table>')).toBe('<p>a</p><table/>');
});

test('attributes in any form', () => {
  expect(body('<img SRC=a.png alt="1 &lt; 2" title=\'x\' hidden alt=no>')).toBe('<img src="a.png" alt="1 &lt; 2" title="x" hidden=""/>');
  expect(body('<a href="?a=1&copy=2&amp;b=3&lt">x</a>')).toBe('<a href="?a=1&amp;copy=2&amp;b=3&lt;">x</a>');
});

test('entities by name and number', () => {
  expect(body('&eacute;&eacute &notit; &hellip;&#8364;&#x20AC;&#128;&nosuch; &')).toBe('éé ¬it; …€€€&amp;nosuch; &amp;');
});

test('comments, conditional or not, are nothing', () => {
  expect(body('a<!-- <b> --><![if !supportLists]>b<![endif]><!--[if gte mso 9]><xml/><![endif]-->c<!-->d')).toBe('abcd');
});

test('Office\'s elements keep their prefix', () => {
  expect(body('<p>a<o:p>&nbsp;</o:p></p>')).toBe('<p>a<o:p>\u00a0</o:p></p>');
});

test('SVG keeps the case of its names and closes its own tags', () => {
  expect(body('<p><svg viewBox="0 0 1 1"><linearGradient/><path d="M0"/></svg>a')).toBe('<p><svg viewBox="0 0 1 1"><linearGradient/><path d="M0"/></svg>a</p>');
  expect(body('<svg><g><p>a')).toBe('<svg><g/></svg><p>a</p>');
});

test('ends that begin nothing', () => {
  expect(body('</b></div>a</p>b</br>c</table></td>')).toBe('a<p/>b<br/>c');
  expect(body('1 < 2 </3 >x')).toBe('1 &lt; 2 x');
});

test('a line break after pre does not count', () => {
  expect(body('<pre>\n a\n b</pre>')).toBe('<pre> a\n b</pre>');
});

test('deep and damaged input takes no more than its time', () => {
  const start = process.threadCpuUsage(); // not the time that passes, for others may be at work
  parseHtml('<div><b>'.repeat(10_000));
  parseHtml('<table><tr><td>'.repeat(5_000));
  parseHtml('<p><font size=1><font size=2>x'.repeat(5_000));
  parseHtml('<a "'.repeat(5_000));
  expect(process.threadCpuUsage(start).user / 1000).toBeLessThan(4000);
});
