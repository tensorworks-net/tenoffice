import { expect, test } from 'vitest';
import { child, elements, type XmlElement } from '../package/xml.ts';
import { parseHtml } from './parse.ts';
import { Styles, type Styled } from './style.ts';
import { cssColor, cssFonts, cssLength, isTransparent, unquote } from './values.ts';

// The style of the element with the id x.
function styleOf(source: string, defaults?: string): Styled {
  const root = parseHtml(source), styles = new Styles(root, defaults);
  const search = (element: XmlElement, parent?: Styled): Styled | undefined => {
    const styled = styles.of(element, parent);
    if (element.attributes.id === 'x') return styled;
    for (const inner of elements(element)) { const found = search(inner, styled); if (found) return found; }
    return undefined;
  };
  return search(root)!;
}

test('what is said last and more exactly wins', () => {
  const { own } = styleOf('<style>#x {color: red} p.a {color: blue; top: 1pt} p {color: green; left: 2pt !important}</style><p id=x class="b a" style="left: 3pt; margin: 1px 2px">');
  expect(own).toEqual({ color: 'red', top: '1pt', left: '2pt', 'margin-top': '1px', 'margin-right': '2px', 'margin-bottom': '1px', 'margin-left': '2px' });
});

test('defaults are weaker than attributes, attributes than style sheets', () => {
  expect(styleOf('<table><td id=x bgcolor=red>', '#x {background-color: blue; color: red}').own).toEqual({ 'background-color': 'red', color: 'red' });
  expect(styleOf('<style>td {background: #fff}</style><table><td id=x bgcolor=red>').own['background-color']).toBe('#fff');
});

test('inherits what CSS passes on', () => {
  const { style, own, size } = styleOf('<div style="color: red; font-size: 20pt; padding: 1px; line-height: 1.5em"><p><b id=x style="font-size: 50%; text-indent: 2em; background: inherit">');
  expect(style).toEqual({ color: 'red', 'font-size': '10pt', 'line-height': '30pt', 'text-indent': '20pt' });
  expect(Object.keys(own)).toEqual(['font-size', 'text-indent']);
  expect(size).toBe(10);
});

test('selectors', () => {
  const matches = (selector: string): boolean => styleOf(`<style>${selector} {top: 0}</style><div class=a><p title=t></p><ul id=l><li>1</li><li id=x data-n="ab cd"><i></i></li></ul></div>`).own.top === '0';
  for (const selector of ['li', '*', 'div li', '.a li', '.a > ul > li', 'li + li', 'li ~ li', 'li:last-child', 'li:nth-child(2n)', 'li:nth-child(even)', ':not(p)', 'li:is(a, li)', '[data-n]', '[data-n~=cd]', '[data-n^="ab"]', 'p, li', 'LI']) {
    expect([selector, matches(selector)]).toEqual([selector, true]);
  }
  for (const selector of ['div > li', 'li:first-child', 'li:hover', 'li::before', '[data-n=cd]', 'p + li', 'li:nth-child(odd)', '.b li', 'li:not(#x)']) {
    expect([selector, matches(selector)]).toEqual([selector, false]);
  }
});

test('at-rules', () => {
  const root = parseHtml('<style><!-- @import url(x;y); @page S1 {size: 8.5in 11in; margin: 1in} @media print {p {top: 1}} @media screen {p {top: 2}} @list l0:level1 {mso-level-text: "%1\\)"} --></style><p>');
  const styles = new Styles(root);
  expect(styles.at).toEqual([
    { name: 'page', prelude: 'S1', declarations: [{ name: 'size', value: '8.5in 11in' }, { name: 'margin', value: '1in' }] },
    { name: 'list', prelude: 'l0:level1', declarations: [{ name: 'mso-level-text', value: '"%1\\)"' }] },
  ]);
  expect(styles.of([...elements([...elements(root)][1])][0]!).own).toEqual({ top: '2' });
});

test('a rule with a mistake in its selector is left out whole', () => {
  expect(styleOf('<style>i{} .a &gt; b;c p {color: red} p {top: 1px} @import url(x); p {left: 2px}</style><p id=x>').own).toEqual({ top: '1px', left: '2px' });
});

test('variables', () => {
  expect(styleOf('<div style="--a: 1px solid red; --b: var(--a)"><p id=x style="border-top: var(--b); color: var(--none); top: var(--none, 3px)">').own).toEqual({
    'border-top-width': '1px', 'border-top-style': 'solid', 'border-top-color': 'red', top: '3px' });
});

test('short forms', () => {
  expect(styleOf('<p id=x style="font: italic bold 12pt/1.5 \'Times New Roman\', serif">').own).toEqual({
    'font-style': 'italic', 'font-weight': 'bold', 'font-variant': 'normal', 'font-size': '12pt', 'line-height': '1.5', 'font-family': "'Times New Roman', serif" });
  expect(styleOf('<p id=x style="text-decoration: underline wavy #f00; list-style: square inside; background: url(a;b.png) rgb(1, 2, 3)">').own).toEqual({
    'text-decoration-line': 'underline', 'text-decoration-style': 'wavy', 'text-decoration-color': '#f00', 'list-style-type': 'square', 'list-style-position': 'inside',
    'background-color': 'rgb(1, 2, 3)', 'background-image': 'url(a;b.png)' });
});

test('a font that is said wrongly is none', () => {
  const said = (font: string): unknown => styleOf(`<p id=x style="font: ${font}">`).own['font-size'];
  expect(['calibri 11pt normal', '11pt', 'bold Arial', 'normal normal 11pt a', 'semi-condensed 700 11pt a'].map(said)).toEqual([undefined, undefined, undefined, '11pt', '11pt']);
});

test('old attributes', () => {
  expect(styleOf('<font id=x size=+1 color=red face=Arial>').own).toEqual({ 'font-size': '13.5pt', color: 'red', 'font-family': 'Arial' });
  expect(styleOf('<table><td id=x width=50% height=10 nowrap valign=top>').own).toEqual({ width: '50%', height: '10px', 'white-space': 'nowrap', 'vertical-align': 'top' });
});

test('values', () => {
  expect(['1in', '4px', '.5cm', '2em', '50%', '-1pt', 'auto'].map((text) => cssLength(text, { em: 10, whole: 30 }))).toEqual([72, 3, 14.1732, 20, 15, -1, undefined]);
  expect(['#abc', '#AABBCC', 'rgb(1, 2, 3)', 'rgba(255,0,0,.5)', 'hsl(120 100% 50%)', 'Navy', 'windowtext', 'transparent', 'rgba(0,0,0,0)'].map(cssColor)).toEqual([
    { rgb: 'AABBCC' }, { rgb: 'AABBCC' }, { rgb: '010203' }, { rgb: 'FF0000', changes: [['alpha', 0.5]] }, { rgb: '00FF00' }, { rgb: '000080' }, { auto: true }, undefined, undefined]);
  expect(cssFonts('"Segoe UI", Arial, sans-serif')).toEqual(['Segoe UI', 'Arial', 'Arial']);
  expect(unquote('"\\#\\,\\#\\#0\\.00\\F0B7"')).toBe('#,##0.00\uf0b7');
});

test('lengths that are to be calculated', () => {
  const all = ['calc(100% - 20px)', 'calc(1in + 2 * (3pt - 1pt) / 4)', 'min(10px, 50%, 1em)', 'clamp(12pt, 5%, 3em)', 'calc(-1 * max(4pt, 8pt))', 'calc(1px -2px)'];
  expect(all.map((text) => cssLength(text, { em: 10, whole: 200 }))).toEqual([185, 73, 7.5, 12, -8, -0.75]);
  expect(['calc(50% + 1pt)', 'calc(1pt', 'calc()', 'calc(1pt) 2', 'clamp(1pt, 2pt)', 'calc(auto)', `${'calc('.repeat(50_000)}1pt`].map((text) => cssLength(text))).toEqual(Array(7).fill(undefined));
});

test('colors of newer style sheets, as Chromium shows them', () => {
  const all = {
    'oklch(0.637 0.237 25.331)': 'FB2C36', 'oklch(62.3% .214 259.815deg)': '2B7FFF', 'oklab(0.5 none none)': '636363', 'lab(50% 40 59.5)': 'BF5700', 'lch(29.2345% 44.2 27)': '7D2329', 'hwb(194 0% 0%)': '00C3FF',
    'color(srgb 1 0.5 0)': 'FF8000', 'color(display-p3 1 0 0)': 'FF0000', 'color(srgb-linear 0.5 0.5 0.5)': 'BCBCBC', 'rgb(255 none 0)': 'FF0000',
  };
  for (const [text, rgb] of Object.entries(all)) expect(cssColor(text), text).toEqual({ rgb });
  expect(cssColor('oklch(1 0 0 / 50%)')).toEqual({ rgb: 'FFFFFF', changes: [['alpha', 0.5]] });
  expect(cssColor('color(srgb 0 0 0 / 0.25)')).toEqual({ rgb: '000000', changes: [['alpha', 0.25]] });
  expect(['oklch(0.5 0.1)', 'color(what 1 1 1)', 'lab(a b c)', 'oklch(0 0 0 / 0)'].map(cssColor)).toEqual(Array(4).fill(undefined));
  for (const name of ['constructor', 'toString', '__proto__', 'valueOf']) {
    expect([`color(${name} 1 1 1)`, `${name}(1 1 1)`, `oklch(1 1 1${name})`, name].map(cssColor), name).toEqual(Array(4).fill(undefined));
    expect([`calc(${name}(1pt))`, `calc(1${name})`, `${name}(1pt)`, `1${name}`].map((text) => cssLength(text)), name).toEqual(Array(4).fill(undefined));
  }
  expect(['oklch(0 0 0 / 0)', 'rgb(0 0 0 / 0%)', 'rgba(0, 0, 0, 0)', 'rgb(255, 0, 0)', 'oklch(0 0 0)'].map(isTransparent)).toEqual([true, true, true, false, false]);
});

test('selectors that look at the elements before do not look at all of them every time', () => {
  const many = 20_000, start = process.cpuUsage().user;
  const root = parseHtml(`<style>h1 ~ p { color: red } p + p { font-style: italic }</style>${'<p>one</p>'.repeat(many)}`), styles = new Styles(root);
  const body = styles.of(child(root, 'body')!);
  for (const element of elements(body.element)) styles.of(element, body);
  expect(process.cpuUsage().user - start).toBeLessThan(2_000_000);
});

test('selectors and variables that ask for all combinations take no more than their time', { timeout: 2000 }, () => {
  const deep = '<div>'.repeat(300);
  expect(styleOf(`<style>${'* '.repeat(8)}ul x {top: 0} ${'div '.repeat(8)}> b {left: 0} div > div > div b {right: 0}</style>${deep}<i><b id=x>`).own).toEqual({ right: '0' });
  const doubled = Array.from({ length: 30 }, (_, i) => `--a${i}: ${`var(--a${i + 1})`.repeat(20)}`).join(';');
  expect(styleOf(`<p id=x style="${doubled}; color: var(--a0); top: 1px">`).own['color']).toBeUndefined();
});

test('elements of which the same is said share a look, all others have their own', () => {
  const root = parseHtml('<style>.a {color: red} td:last-child {top: 0}</style><table><tr class=a><td>1<td>2<td>3<tr class=a><td>4<td>5<td>6<tr><td>7<td bgcolor=red>8<td style="left: 0">9'), styles = new Styles(root);
  const looks = new Map<string, unknown>(), visit = (element: XmlElement, parent?: Styled): void => {
    const styled = styles.of(element, parent);
    if (element.name === 'td') looks.set(String(element.children[0]), styled.look);
    for (const inner of elements(element)) visit(inner, styled);
  };
  visit(root);
  const kinds = [...new Set(looks.values())];
  expect([...looks].map(([text, look]) => `${text}${'abcdefgh'[kinds.indexOf(look)]!}`).join(' ')).toBe('1a 2a 3b 4a 5a 6b 7c 8d 9e');
});
