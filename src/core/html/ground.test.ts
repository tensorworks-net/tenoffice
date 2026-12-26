import { expect, test } from 'vitest';
import { elements, textContent, type XmlElement } from '../package/xml.ts';
import { withoutGround, type GroundOptions } from './ground.ts';
import { parseHtml } from './parse.ts';
import { Styles, type Styled } from './style.ts';
import { cssColor } from './values.ts';

// The colors that text and what is behind it have then: 'words: color on ground'.
function colors(source: string, options?: GroundOptions): string[] {
  const root = withoutGround(parseHtml(source), options), styles = new Styles(root), found: string[] = [];
  const rgb = (text: string | undefined): string | undefined => { const color = cssColor(text); return color && 'rgb' in color ? color.rgb : undefined; };
  const visit = (element: XmlElement, around: Styled | undefined, behind: string | undefined): void => {
    const styled = styles.of(element, around), ground = rgb(styled.own['background-color']) ?? behind;
    if (![...elements(element)].length && textContent(element).trim()) found.push(`${textContent(element).trim()}: ${rgb(styled.style.color) ?? 'none'} on ${ground ?? 'none'}`);
    for (const child of elements(element)) visit(child, styled, ground);
  };
  visit(root, undefined, undefined);
  return found;
}
const on = (style: string, words: string): string => `<span style="${style}">${words}</span>`;

test('a dark page leaves its ground and its light text behind', () => {
  expect(colors(on('color:#ececf1;background-color:#343541', 'one') + on('color:#ececf1;background-color:#343541', 'two'))).toEqual(['one: none on none', 'two: none on none']);
});

test('nearly black on white is no color either, but what stands out is', () => {
  const plain = 'color:rgb(32,33,34);background-color:rgb(255,255,255)';
  expect(colors(on(plain, 'most of the text') + on(`${plain};color:#c00`, 'red') + on(`${plain};color:#6b7280`, 'remark'))).toEqual(['most of the text: none on none', 'red: CC0000 on none', 'remark: 6B7280 on none']);
});

test('a heading that is clearer than the text has no color either', () => {
  expect(colors('<div style="background:#fff;color:#202122"><h2 style="color:#101418">Title</h2><p>much more text</p></div>')).toEqual(['Title: none on none', 'much more text: none on none']);
});

test('the caption of a table stands outside of its ground', () => {
  const table = '<table style="background:#f8f9fa;color:#202122"><caption>Sizes</caption><tr><td>A5</td></tr></table>';
  expect(colors(`<div style="background:#fff;color:#202122"><p>much text around it</p>${table}</div>`)).toEqual(['much text around it: none on none', 'Sizes: none on F8F9FA', 'A5: 202122 on F8F9FA']);
  expect(colors(`<p style="background:#fff;color:#202122">much text before it</p>${table}`)).toEqual(['much text before it: none on none', 'Sizes: none on F8F9FA', 'A5: 202122 on F8F9FA']);
});

test('what has a ground of its own keeps it with the color that is read there', () => {
  expect(colors(`<div style="background:#111;color:#eee"><p>much text that is light</p><p style="background:#fde68a;color:#111">note</p></div>`)).toEqual(['much text that is light: none on none', 'note: 111111 on FDE68A']);
});

test('a link that could not be read on paper has the color of links', () => {
  expect(colors(`<div style="background:#111;color:#eee"><p>much text that is light</p><a href="#a" style="color:#cfe8ff">link</a></div>`)).toEqual(['much text that is light: none on none', 'link: 0563C1 on none']);
});

test('code in its colors stays on its ground where that is wanted', () => {
  const code = `<div style="background:#1e1e1e;color:#d4d4d4;font-family:Menlo,monospace">let ${on('color:#9cdcfe', 'width')}</div>`;
  expect(colors(code, { keepsCode: true })).toEqual(['width: 9CDCFE on 1E1E1E']);
  expect(colors(code)).toEqual(['width: none on none']);
});

test('in an office gray is a choice, black is not', () => {
  expect(colors('<p style="color:#262626">a</p>', { isOffice: true })).toEqual(['a: 262626 on none']);
  expect(colors('<p style="color:black">a</p>', { isOffice: true })).toEqual(['a: none on none']);
});
