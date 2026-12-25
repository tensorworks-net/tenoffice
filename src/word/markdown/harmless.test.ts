// What we write goes into pages and onto clipboards, whatever the document says. Every text, name and address of a document that has
// something of everything is replaced by one that means harm, and the page is read as a browser does. Markdown is also read by
// programs that leave no tags out, so its page is looked at without that filter too.
import { expect, test } from 'vitest';
import { parseHtml } from '../../core/html/parse.ts';
import { markdownToHtml } from '../../core/markdown/html.ts';
import { isElement, type XmlNode } from '../../core/package/xml.ts';
import { createDocument } from '../create.ts';
import { write as writeHtml, writeFragment } from '../html/write.ts';
import type { WordDocument } from '../model.ts';
import { write as writeMarkdown } from './write.ts';

const SCRIPT = '<script>ran(1)</script>', IMAGE = '<img src=x onerror=ran(1)>';
const TEXTS = [
  `"><script>ran(1)</script>`, `\n\n${SCRIPT}\n\n`, `\r\r${SCRIPT}`, `x\n\n${IMAGE}\n\n`, `x\r\n\r\n${IMAGE}\r\n`, `" onload="ran(1)`, '](javascript:ran(1))', 'x](javascript:ran(1)) [y', `\`\n\n${SCRIPT}`,
  `\`\`\`\n${SCRIPT}`, `-->${SCRIPT}`, `</a></title></style>${SCRIPT}`, `|${SCRIPT}|`, `\\${SCRIPT}`, `\\\\${SCRIPT}`, '<javascript:ran(1)>', `&#10;&#10;${SCRIPT}`, `\v\v${SCRIPT}`, `\f${SCRIPT}`, '[x]: javascript:ran(1)', 'javascript:ran(1)', 'java\\script:ran(1) "x"',
  `';background:url(//elsewhere.test/a);x:'`, `;background:url(//elsewhere.test/a)`,
];
const LINKS = [
  'javascript:ran(1)', ' java\nscript:ran(1)', '\x01javascript:ran(1)', '&#106;avascript:ran(1)', 'javascript\\:ran(1)', `data:text/html,${SCRIPT}`, 'vbscript:x', 'file:///etc/passwd', '\\\\server\\x',
  'https://a.example/)(javascript:ran(1)', `https://a.example/>${SCRIPT}`, `https://a.example/\n\n${SCRIPT}`, 'https://a.example/" onclick="ran(1)',
];

const text = (text: string, props: object = {}): object => ({ text, props }), embed = (embed: object): object => ({ embed, props: {} }), paragraph = (content: object[], props: object = {}): object => ({ type: 'paragraph', props, content });
const picture = (image: object): object => embed({ type: 'drawing', drawing: { type: 'picture', id: '1', name: 'TEXT', description: 'TEXT', title: 'TEXT', frame: { x: 0, y: 0, width: 10, height: 10 }, image: { type: 'image', ...image } } });
const cell = (...blocks: object[]): object => ({ props: {}, content: { blocks } }), table = (...cells: object[]): object => ({ type: 'table', block: true, props: { title: 'TEXT' }, columns: [50, 50], rows: [{ props: {}, cells }, { props: {}, cells }] });
const change = { author: 'TEXT', date: 'TEXT' }, item = { list: { id: '1', level: 0 } };
const BODY = [
  paragraph([text('TEXT')], { style: 'Heading' }), paragraph([embed({ type: 'bookmarkStart', id: '1', name: 'TEXT' }), text('TEXT', { language: 'TEXT', font: { latin: 'TEXT' }, color: { rgb: 'TEXT' }, underline: 'TEXT' })]),
  paragraph([text('go', { link: { anchor: 'TEXT' } }), text('TEXT', { link: { url: 'LINK', tooltip: 'TEXT', target: 'TEXT' } }), text('LINK', { link: { url: 'LINK' } })]),
  paragraph([text('TEXT', { inserted: change }), text('TEXT', { deleted: change }), text('TEXT', { style: 'Code' }), text('TEXT', { bold: true, italic: true })]), paragraph([text('TEXT')], { style: 'Pre' }), paragraph([picture({ url: 'LINK' }), picture({ media: 'TEXT' })]),
  table(cell(paragraph([text('TEXT')])), cell(paragraph([text('TEXT')]))), table({ ...cell(paragraph([text('TEXT')]), paragraph([text('TEXT')], item)), props: { span: 2 } }), paragraph([text('TEXT')], item), paragraph([text('TEXT')], { ...item, style: 'Pre' }),
  paragraph([text('TEXT'), embed({ type: 'footnote', mark: 'TEXT', content: { blocks: [paragraph([text('TEXT')])] } })]), paragraph([embed({ type: 'fieldStart', instruction: 'HYPERLINK "LINK" \\o "TEXT"' }), text('TEXT'), embed({ type: 'fieldEnd' })]),
  paragraph([embed({ type: 'ruby', base: { blocks: [paragraph([text('TEXT')])] }, text: { blocks: [paragraph([text('TEXT')])] } })]),
];
const document = createDocument(BODY as never, {
  styles: { Heading: { type: 'paragraph', name: 'heading 1' }, Code: { type: 'character', name: 'HTML Code' }, Pre: { type: 'paragraph', name: 'HTML Preformatted' } }, media: { TEXT: { type: 'image/png', data: new Uint8Array(2) } },
  lists: { 1: { definition: 'd' } }, listDefinitions: { d: { levels: [{ start: 1, format: 'bullet', text: 'TEXT', character: { font: { latin: 'TEXT' } } }] } }, properties: { title: 'TEXT', author: 'TEXT', description: 'TEXT', keywords: 'TEXT' },
} as never);

function harmed<T>(value: T, text: string, link: string): T {
  const inside = (value: unknown): unknown => {
    if (typeof value === 'string') return value.replaceAll('TEXT', () => text).replaceAll('LINK"', () => `${link}"`).replace(/^LINK$/, () => link);
    if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
    return Array.isArray(value) ? value.map(inside) : Object.fromEntries(Object.entries(value).map(([key, item]) => [key === 'TEXT' ? text : key, inside(item)]));
  };
  return inside(value) as T;
}

const schemeOf = (url: string): string => /^([a-z][a-z\d+.-]*):/i.exec(url.replace(/[\0-\x20]/g, ''))?.[1]?.toLowerCase() ?? '';
function harmIn(node: XmlNode): string[] {
  if (!isElement(node)) return [];
  const { name, attributes, children } = node, found = /^(?:script|iframe|object|embed|base|link|form)$/.test(name) ? [name] : [];
  for (const [key, value] of Object.entries(attributes)) {
    if (/^on/i.test(key)) found.push(`${name} ${key}`);
    if (/^(?:href|src)$/i.test(key) && !/^(?:|https?|mailto|data)$/.test(schemeOf(value))) found.push(`${name} ${value}`);
    if (/^data:(?!image\/)/i.test(value.trim())) found.push(`${name} ${value}`);
    if (key === 'style' && /url\(/i.test(value.replace(/'(?:[^'\\]|\\.)*'/g, ''))) found.push(`${name} ${value}`);
  }
  return [...found, ...children.flatMap(harmIn)];
}

const decode = (data: Uint8Array): string => new TextDecoder().decode(data);
const WAYS: Readonly<Record<string, (document: WordDocument) => Promise<string> | string>> = {
  'a page': async (document) => decode(await writeHtml(document)), 'a plain page': async (document) => decode(await writeHtml(document, { plain: true })), 'a piece for the clipboard': (document) => writeFragment(document),
  'Markdown on GitHub': async (document) => markdownToHtml(decode(await writeMarkdown(document))), 'Markdown elsewhere': async (document) => markdownToHtml(decode(await writeMarkdown(document)), { github: false }),
};

test.each(Object.entries(WAYS))('nothing of a document runs in %s', async (_, way) => {
  const count = Math.max(TEXTS.length, LINKS.length), found = new Set<string>();
  for (let i = 0; i < count; i++) {
    const [text, link] = [TEXTS[i % TEXTS.length]!, LINKS[i % LINKS.length]!];
    for (const harm of harmIn(parseHtml(await way(harmed(document, text, link))))) found.add(`${harm} by ${JSON.stringify([text, link])}`);
  }
  expect([...found]).toEqual([]);
});
