// Writes Markdown, from the elements that the plain HTML of a document has. What Markdown has no signs for, such as cells
// that span others, stays HTML, which may stand in it.
import type { Media, WriteOptions } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { html, writeHtml } from '../../core/html/write.ts';
import { isElement, textContent, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { plainNodes } from '../html/write.ts';
import type { WordDocument } from '../model.ts';
import { tellLosses } from '../text/losses.ts';

export interface WriteMarkdownOptions extends WriteOptions {
  readonly picture?: (id: string, media: Media) => string; // the address of a picture that is kept in a file of its own. Usually they are in the text
}

export async function write(document: WordDocument, { picture, onWarning }: WriteMarkdownOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  tellLosses(document, onWarning, ['looks', 'shapes', 'objects', 'comments', 'headers', 'sections', 'formatChanges', 'controls', 'fields', 'unknown', 'parts']);
  return new TextEncoder().encode(toMarkdown(await plainNodes(document, { ...(picture && { picture }), ...(onWarning && { onWarning }) })));
}

export function toMarkdown(nodes: readonly XmlNode[]): string {
  const lines = blocks(nodes);
  return lines.length ? `${lines.join('\n')}\n` : '';
}

// ---- blocks: each gives its lines ----

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'pre', 'blockquote', 'table', 'hr', 'section', 'div']);
const isBlock = (node: XmlNode): boolean => isElement(node) && BLOCKS.has(node.name);

// Between two blocks is an empty line, but for tight lists. Text among them is a paragraph.
function blocks(nodes: readonly XmlNode[], isTight = false): string[] {
  const lines: string[] = [];
  let before: XmlNode | undefined, isOther = false; // the other sign, for a list right after a list
  const add = (own: readonly string[]): void => { if (own.length) lines.push(...(lines.length && !isTight ? [''] : []), ...own); };
  for (let i = 0; i < nodes.length;) {
    const node = nodes[i]!;
    if (!isBlock(node)) {
      const from = i;
      while (i < nodes.length && !isBlock(nodes[i]!)) i++;
      add(paragraph(nodes.slice(from, i)));
      before = undefined;
      continue;
    }
    const element = node as XmlElement;
    const isNext: boolean = isElement(before) && before.name === element.name && !isOther, own = block(element, isNext);
    add(own);
    // What has nothing in it does not come between two lists.
    if (own.length) [before, isOther] = [node, isNext];
    i++;
  }
  return lines;
}

function block(element: XmlElement, isOther: boolean): string[] {
  const { name, attributes: { id }, children } = element, anchor: XmlNode[] = id === undefined ? [] : [html('a', { id })];
  switch (name) {
    case 'p': return paragraph([...anchor, ...children]);
    case 'hr': return ['---'];
    case 'pre': return code(textContent(element));
    case 'blockquote': return blocks(children).map((line) => (line ? `> ${line}` : '>'));
    case 'ul': case 'ol': return list(element, isOther);
    case 'table': return table(element);
    case 'section': return children.flatMap((child) => (isElement(child) && child.name === 'ol' ? child.children.filter(isElement).flatMap((note, i) => [...(i ? [''] : []), ...noteOf(note)]) : []));
    case 'div': return blocks(children);
    default: { const text = inline([...anchor, ...children], { isLine: true }); return text ? [`${'#'.repeat(Number(name[1]))} ${text.replace(/(^|\s)(#+)$/, '$1\\$2')}`] : []; }
  }
}

function paragraph(nodes: readonly XmlNode[]): string[] {
  const text = inline(nodes, {});
  return text ? text.split('\n').map(atStart) : [];
}

// What would be more than text at the start of a line.
const atStart = (line: string): string =>
  line.replace(/^[ \t]+/, '').replace(/^(#{1,6}(?=\s|$)|>|[-+*](?=\s|$)|=+\s*$|-+\s*$|_{3,}\s*$|\*{3,}\s*$|~{3,}|`{3,}(?=[^`]*$)|\|)/, '\\$1').replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2').replace(/^\[(?=[^\]]*\]:)/, '\\[');

function code(text: string): string[] {
  const lines = text.replace(/\n$/, '').split('\n'), longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(({ length }) => length)), fence = '`'.repeat(Math.max(3, longest + 1));
  return [fence, ...lines, fence];
}

// The other sign begins another list, which has to be where numbers do not go on.
function list({ name, attributes: { start }, children }: XmlElement, isOther: boolean): string[] {
  const items = children.filter(isElement), isTight = !items.some((item) => item.children.some((child) => isElement(child) && child.name === 'p'));
  let number = Number(start ?? 1) - 1, hasOther = isOther;
  return items.flatMap(({ attributes: { value }, children }, i) => {
    if (i && value !== undefined) hasOther = !hasOther;
    number = value === undefined ? number + 1 : Number(value);
    const mark = name === 'ul' ? (hasOther ? '*' : '-') : `${Math.max(0, Math.min(999_999_999, number))}${hasOther ? ')' : '.'}`, own = blocks(children, isTight), task = /^\\?([☐☒☑])\s/.exec(own[0] ?? '');
    if (task) own[0] = `[${task[1] === '☐' ? ' ' : 'x'}] ${own[0]!.slice(task[0].length)}`;
    return [...(i && (!isTight || value !== undefined) ? [''] : []), `${mark} ${own[0] ?? ''}`.trimEnd(), ...own.slice(1).map((line) => (line ? ' '.repeat(mark.length + 1) + line : ''))];
  });
}

const noteName = (id = ''): string => id.replace(/^footnote/, '').replace(/^endnote/, 'e');
function noteOf({ attributes: { id }, children }: XmlElement): string[] {
  const [first = '', ...rest] = blocks(children.map(withoutBack));
  return [`[^${noteName(id)}]: ${first}`, ...rest.map((line) => (line ? `    ${line}` : ''))];
}
const withoutBack = (node: XmlNode): XmlNode => {
  if (!isElement(node)) return node;
  const at = node.children.findLastIndex((child) => isElement(child) && child.attributes.role === 'doc-backlink');
  return at < 0 ? node : { ...node, children: node.children.slice(0, node.children[at - 1] === ' ' ? at - 1 : at) };
};

// ---- tables ----

function table(element: XmlElement): string[] {
  const rows = element.children.filter(isElement).flatMap((part) => (part.name === 'tr' ? [part] : part.children.filter(isElement).filter(({ name }) => name === 'tr'))), [head] = rows;
  const cells = rows.map((row) => row.children.filter(isElement)), count = Math.max(0, ...cells.map(({ length }) => length));
  const isSimple = cells.flat().every(({ attributes, children }) => !attributes.colspan && !attributes.rowspan && children.every((child) => !isBlock(child) || (child as XmlElement).name === 'p'));
  // An empty line would end the HTML.
  if (!isSimple) return [writeHtml(element).replace(/\n/g, '&#10;')];
  if (!head || !count) return [];
  const text = ({ children }: XmlElement): string => children.map((child) => (isBlock(child) ? inline((child as XmlElement).children, { isLine: true }) : undefined)).some((part) => part !== undefined)
    ? children.map((child) => inline(isBlock(child) ? (child as XmlElement).children : [child], { isLine: true })).join('<br>') : inline(children, { isLine: true });
  const written = cells.map((row) => Array.from({ length: count }, (_, i) => (row[i] ? text(row[i]).replace(/\\?\|/g, '\\|') : ''))), line = (row: readonly string[]): string => `|${row.map((cell) => (cell ? ` ${cell} ` : ' ')).join('|')}|`;
  const rule = Array.from({ length: count }, (_, i) => { const align = cells[Math.min(1, cells.length - 1)]![i]?.attributes.align; return align === 'center' ? ' :-: ' : align === 'right' ? ' --: ' : ' --- '; });
  // A table has a head here. The first row is taken for it, as people do, but not if there is nothing below it.
  if (written.length === 1 && cells[0]!.every(({ name }) => name === 'td')) written.unshift(written[0]!.map(() => ''));
  return [line(written[0]!), `|${rule.join('|')}|`, ...written.slice(1).map(line)];
}

// ---- in the line ----

interface InlineOptions {
  readonly isLine?: boolean;               // headings and cells are one line
  readonly before?: string;                // the letters around it, which decide what a mark is
  readonly after?: string;
}

const MARKS: Readonly<Record<string, string>> = { strong: '**', em: '*', s: '~~', del: '~~' };
const SPACE_BEFORE = /^(?:\s|\\\n|<br>)*/, SPACE_AFTER = /(?:\s|\\\n|<br>)+$/;
const isSpace = (letter: string): boolean => /^$|\s/.test(letter), isSign = (letter: string): boolean => /[\p{P}\p{S}]/u.test(letter);
const firstOf = (text: string): string => [...text.slice(0, 2)][0] ?? '', lastOf = (text: string): string => [...text.slice(-2)].at(-1) ?? '';
const shown = (node: XmlNode | undefined): string => (isElement(node) ? (node.name === 'br' ? '\n' : node.name === 'img' ? '!' : textContent(node)) : typeof node === 'string' ? node : '');

function inline(nodes: readonly XmlNode[], { isLine = false, before = '', after = '' }: InlineOptions): string {
  const text = pieces(nodes, isLine, before, after);
  return before || after ? text : text.replace(SPACE_BEFORE, '').replace(SPACE_AFTER, '');
}

function pieces(nodes: readonly XmlNode[], isLine: boolean, before: string, after: string): string {
  let text = '';
  nodes.forEach((node, i) => {
    const last = lastOf(text) || before;
    let next = '';
    for (let j = i + 1; j < nodes.length && !next; j++) next = firstOf(shown(nodes[j]));
    text += piece(node, isLine, last, next || after, nodes[i + 1]);
  });
  return text;
}

function piece(node: XmlNode, isLine: boolean, before: string, after: string, next: XmlNode | undefined): string {
  if (typeof node === 'string') return escapeText(node, before, after, isElement(next) && next.name === 'a');
  if (!isElement(node)) return '';
  const { name, attributes, children } = node, mark = entryOf(MARKS, name), inner = (from = before, to = after): string => pieces(children, isLine, from, to);
  if (mark) {
    // Marks stand right beside the letters that they are for, with the spaces and breaks outside. Those of one element in another run
    // together, so for both it is the letters around the outer one that count.
    const all = inner(), open = SPACE_BEFORE.exec(all)![0], text = all.slice(open.length).replace(SPACE_AFTER, ''), close = all.slice(open.length + text.length), [first, last] = [firstOf(text.replace(/^[*~]+/, '')), lastOf(text.replace(/[*~]+$/, ''))];
    if (!text) return all;
    const [left, right] = [open ? ' ' : before, close ? ' ' : after], works = (!isSign(first) || isSpace(left) || isSign(left)) && (!isSign(last) || isSpace(right) || isSign(right)) && left !== mark[0] && right !== mark[0] && !text.includes('\n');
    return works ? `${open}${mark}${text}${mark}${close}` : `${open}<${name}>${text}</${name}>${close}`;
  }
  switch (name) {
    case 'br': return isLine ? '<br>' : '\\\n';
    case 'code': return codeSpan(textContent(node));
    case 'span': return inner();
    case 'img': return `![${escapeText(attributes.alt ?? '', '[', ']', false)}](${target(attributes.src ?? '')}${titleOf(attributes.title)})`;
    case 'a': return link(node, inner('[', ']'));
    case 'sup': {
      const [only] = children;
      if (isElement(only) && only.attributes.role === 'doc-noteref') return `[^${noteName(only.attributes.href?.slice(1))}]`;
      return `<sup>${inner('>', '<')}</sup>`;
    }
    case 'u': case 'sub': return `<${name}>${inner('>', '<')}</${name}>`;
    case 'ins': return `<ins${Object.entries(attributes).map(([key, value]) => ` ${key}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('')}>${inner('>', '<')}</ins>`;
    default: return writeHtml(node).replace(/\n/g, '&#10;');
  }
}

function link({ attributes: { href, title, id }, children }: XmlElement, text: string): string {
  if (href === undefined) return `<a id="${(id ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></a>${text}`;
  const written = children.map(textContent).join('');
  if (!title && (written === href || `mailto:${written}` === href) && /^[a-z][a-z\d+.-]+:[^\s<>]+$/i.test(href)) return `<${written}>`;
  return `[${text}](${target(href)}${titleOf(title)})`;
}
// In brackets if there is something in it that would end it.
const target = (url: string): string => (/[\s()<>\\]/.test(url) || !url ? `<${url.replace(/[<>\\]/g, '\\$&').replace(/\s/g, '%20')}>` : url).replace(/&(?=#?\w+;)/g, '\\&');
const titleOf = (title: string | undefined): string => (title ? ` "${title.replace(/[\\"]/g, '\\$&').replace(/&(?=#?\w+;)/g, '\\&').replace(/\s+/g, ' ')}"` : '');

function codeSpan(text: string): string {
  if (!text.trim()) return text;
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(({ length }) => length)), ticks = '`'.repeat(longest === 0 ? 1 : longest === 1 ? 2 : longest + 1), needsSpace = /^`|`$|^ .*[^ ].* $/.test(text);
  return `${ticks}${needsSpace ? ` ${text} ` : text}${ticks}`;
}

// Backslashes before what would be a sign, as few as possible: a text is to be read by people too.
function escapeText(text: string, before: string, after: string, isBeforeLink: boolean): string {
  const at = (i: number): string => (i < 0 ? before : text[i] ?? after), start = text.search(/\S/), end = text.trimEnd().length - 1, isEdge = (i: number): boolean => i === start || i === end; // where a mark may follow
  const escaped = text.replace(/\n/g, ' ').replace(/[\\`*_[\]<&~]/g, (sign, i: number) => {
    const [last, next] = [at(i - 1), at(i + 1)], rest = text.slice(i);
    switch (sign) {
      case '\\': return i === end || /[!-/:-@[-`{-~\n]/.test(next) ? '\\\\' : sign;
      case '*': return isSpace(last) && isSpace(next) && !isEdge(i) ? sign : '\\*';
      case '_': return /[\p{L}\p{N}]/u.test(last) && /[\p{L}\p{N}]/u.test(next) ? sign : isSpace(last) && isSpace(next) ? sign : '\\_';
      case '~': return isEdge(i) || last === '~' || next === '~' || (!isSpace(last) !== !isSpace(next)) ? '\\~' : sign;
      case '[': return /^\[(?:[^\]]*\][([:]|\^|[ xX]\]\s)/.test(rest) || !rest.includes(']') ? '\\[' : sign;
      case ']': return before === '[' || !text.slice(0, i).includes('[') ? '\\]' : sign;
      case '<': return /^<[a-zA-Z/!?]/.test(rest) || rest === '<' ? '\\<' : sign;
      case '&': return /^&(?:#[xX]?[\da-fA-F]+|[a-zA-Z][a-zA-Z\d]*);/.test(rest) ? '\\&' : sign;
      default: return '\\`';
    }
  });
  return isBeforeLink ? escaped.replace(/!$/, '\\!') : escaped;
}
