// Writes Markdown, from the elements that the plain HTML of a document has. What Markdown has no signs for, such as cells
// that span others, stays HTML, which may stand in it.
import type { Media, WriteOptions } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { html, writeHtml } from '../../core/html/write.ts';
import { safeLink, safeSource } from '../../core/links.ts';
import { append, maxOf } from '../../core/lists.ts';
import { isElement, textContent, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { writeFrontMatter } from '../../core/markdown/front-matter.ts';
import { plainNodes } from '../html/write.ts';
import type { WordDocument } from '../model.ts';
import { tellLosses } from '../text/losses.ts';

export interface WriteMarkdownOptions extends WriteOptions {
  readonly picture?: (id: string, media: Media) => string; // the address of a picture that is kept in a file of its own. Usually they are in the text
  readonly frontMatter?: boolean;          // with lines before the text that say its title, author and so on
}

export async function write(document: WordDocument, { picture, frontMatter = false, onWarning }: WriteMarkdownOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  tellLosses(document, onWarning, ['looks', 'shapes', 'objects', 'hidden', 'comments', 'headers', 'sections', 'formatChanges', 'controls', 'fields', 'unknown', 'parts']);
  const nodes = await plainNodes(document, { linked: true, formulas: 'latex', ...(picture && { picture }), ...(onWarning && { onWarning }) });
  return new TextEncoder().encode((frontMatter ? writeFrontMatter(document.properties) : '') + toMarkdown(nodes));
}

export function toMarkdown(nodes: readonly XmlNode[]): string {
  const lines = blocks(nodes.map(inLines));
  return lines.length ? `${lines.join('\n')}\n` : '';
}

// An empty line ends a tag, wherever it is in it, and what comes next would be markup of its own. So there are no line breaks in names,
// addresses and other attributes, and only one kind of them in the text.
function inLines(node: XmlNode): XmlNode {
  if (typeof node === 'string') return node.replace(/\r\n?/g, '\n');
  if (!isElement(node)) return node;
  return { ...node, attributes: Object.fromEntries(Object.entries(node.attributes).map(([name, value]) => [name, value.replace(/[\r\n]+/g, ' ')])), children: node.children.map(inLines) };
}
const tag = (name: string, attributes: XmlElement['attributes']): string => writeHtml({ ...html(name), attributes }).slice(0, -`</${name}>`.length);

// ---- blocks: each gives its lines ----

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'pre', 'blockquote', 'table', 'hr', 'section', 'div']);
const isBlock = (node: XmlNode): boolean => isElement(node) && BLOCKS.has(node.name);

// Between two blocks is an empty line, but for tight lists. Text among them is a paragraph.
function blocks(nodes: readonly XmlNode[], isTight = false): string[] {
  const lines: string[] = [];
  let before: XmlNode | undefined, isOther = false; // the other sign, for a list right after a list
  const add = (own: readonly string[]): void => { if (own.length) { if (lines.length && !isTight) lines.push(''); append(lines, own); } };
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
  line.replace(/^[ \t]+/, '').replace(/^(#{1,6}(?=\s|$)|>|[-+*](?=\s|$)|=+\s*$|-+\s*$|_{3,}\s*$|\*{3,}\s*$|~{3,}|`{3,}(?=[^`]*$)|\|)/, '\\$1').replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2').replace(/^\[(?=(?:[^\]\\]|\\.)*\]:)/, '\\[');

function code(text: string): string[] {
  const lines = text.replace(/\n$/, '').split('\n'), longest = maxOf((text.match(/`+/g) ?? []).map(({ length }) => length), 0), fence = '`'.repeat(Math.max(3, longest + 1));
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
  // Where there are no notes this says where the link `[^1]` leads, if it is a single word.
  const isTarget = safeLink(/^\S*/.exec(first)![0].replace(/\\/g, '')) === undefined;
  return [`[^${noteName(id)}]: ${isTarget ? `<span>${first}</span>` : first}`, ...rest.map((line) => (line ? `    ${line}` : ''))];
}
const withoutBack = (node: XmlNode): XmlNode => {
  if (!isElement(node)) return node;
  const at = node.children.findLastIndex((child) => isElement(child) && child.attributes.role === 'doc-backlink');
  return at < 0 ? node : { ...node, children: node.children.slice(0, node.children[at - 1] === ' ' ? at - 1 : at) };
};

// ---- tables ----

function table(element: XmlElement): string[] {
  const rows = element.children.filter(isElement).flatMap((part) => (part.name === 'tr' ? [part] : part.children.filter(isElement).filter(({ name }) => name === 'tr'))), [head] = rows;
  const cells = rows.map((row) => row.children.filter(isElement)), count = maxOf(cells.map(({ length }) => length), 0);
  const isSimple = cells.flat().every(({ attributes, children }) => !attributes.colspan && !attributes.rowspan && children.every((child) => !isBlock(child) || (child as XmlElement).name === 'p'));
  if (!isSimple) return htmlTable(element);
  if (!head || !count) return [];
  const text = ({ children }: XmlElement): string => children.map((child) => (isBlock(child) ? inline((child as XmlElement).children, { isLine: true }) : undefined)).some((part) => part !== undefined)
    ? children.map((child) => inline(isBlock(child) ? (child as XmlElement).children : [child], { isLine: true })).join('<br>') : inline(children, { isLine: true });
  const written = cells.map((row) => Array.from({ length: count }, (_, i) => (row[i] ? text(row[i]).replace(/\\?\|/g, '\\|') : ''))), line = (row: readonly string[]): string => `|${row.map((cell) => (cell ? ` ${cell} ` : ' ')).join('|')}|`;
  const rule = Array.from({ length: count }, (_, i) => { const align = cells[Math.min(1, cells.length - 1)]![i]?.attributes.align; return align === 'center' ? ' :-: ' : align === 'right' ? ' --: ' : ' --- '; });
  // A table has a head here. The first row is taken for it, as people do, but not if there is nothing below it.
  if (written.length === 1 && cells[0]!.every(({ name }) => name === 'td')) written.unshift(written[0]!.map(() => ''));
  return [line(written[0]!), `|${rule.join('|')}|`, ...written.slice(1).map(line)];
}

// Between tags nothing is Markdown up to the next empty line. So a cell with a note or a formula has empty lines around what is in it.
function htmlTable(element: XmlElement): string[] {
  const isMarkdown = holdersOf(element), lines = [''];
  const add = (text: string): void => { lines[lines.length - 1] += text; };
  const write = (node: XmlNode): void => {
    if (!isElement(node) || !isMarkdown.has(node)) { add(writeHtml(node).replace(/\n/g, '&#10;')); return; }
    const { name, attributes, children } = node;
    add(tag(name, attributes));
    if (/^(?:t[dh]|caption)$/.test(name)) append(lines, ['', ...blocks(children), '', '']);
    else children.forEach(write);
    add(`</${name}>`);
  };
  write(element);
  return lines;
}

// The elements that have a note or a formula in them.
function holdersOf(element: XmlElement, found = new Set<XmlNode>()): ReadonlySet<XmlNode> {
  for (const child of element.children) {
    if (!isElement(child)) continue;
    holdersOf(child, found);
    if (found.has(child) || child.attributes.role === 'doc-noteref' || child.attributes.class?.startsWith('math ')) found.add(element);
  }
  return found;
}

// ---- in the line ----

interface InlineOptions {
  readonly isLine?: boolean;               // headings and cells are one line
  readonly before?: string;                // the letters around it, which decide what a mark is
  readonly after?: string;
  readonly follower?: XmlNode | undefined; // what comes right after it
  readonly isLinked?: boolean;             // it is the text of a link
}

const MARKS: Readonly<Record<string, string>> = { strong: '**', em: '*', s: '~~', del: '~~' };
const SPACE_BEFORE = /^(?:\s|\\\n|<br>)*/, SPACE_AFTER = /(?<!\s|<br>)(?<!\\(?=\n))(?:\s|\\\n|<br>)+$/;
const isSpace = (letter: string): boolean => /^$|\s/.test(letter), isSign = (letter: string): boolean => /[\p{P}\p{S}]/u.test(letter);
const firstOf = (text: string): string => [...text.slice(0, 2)][0] ?? '', lastOf = (text: string): string => [...text.slice(-2)].at(-1) ?? '';
const shown = (node: XmlNode | undefined): string => (isElement(node) ? (node.name === 'br' ? '\n' : node.name === 'img' ? '!' : textContent(node)) : typeof node === 'string' ? node : '');

const inline = (nodes: readonly XmlNode[], options: InlineOptions): string => pieces(nodes, options).replace(SPACE_BEFORE, '').replace(SPACE_AFTER, '');

function pieces(nodes: readonly XmlNode[], options: InlineOptions): string {
  const { before = '', after = '' } = options, next = new Array<string>(nodes.length), all: string[] = [];
  for (let i = nodes.length - 1, letter = after; i >= 0; i--) {
    next[i] = letter;
    letter = firstOf(shown(nodes[i])) || letter;
  }
  let last = before;
  nodes.forEach((node, i) => {
    const text = piece(node, { ...options, before: last, after: next[i]!, follower: nodes[i + 1] ?? options.follower });
    last = lastOf(text) || last;
    all.push(text);
  });
  return all.join('');
}

function piece(node: XmlNode, options: InlineOptions): string {
  const { isLine, before = '', after = '' } = options;
  if (typeof node === 'string') return escapeText(node, options);
  if (!isElement(node)) return '';
  const { name, attributes, children } = node, mark = entryOf(MARKS, name), inner = (from = before, to = after): string => pieces(children, { ...options, before: from, after: to, ...(name === 'a' && { isLinked: true }) });
  if (mark) {
    // Marks stand right beside the letters that they are for, with the spaces and breaks outside. Those of one element in another run
    // together, so for both it is the letters around the outer one that count.
    const all = inner(), open = SPACE_BEFORE.exec(all)![0], text = all.slice(open.length).replace(SPACE_AFTER, ''), close = all.slice(open.length + text.length), [first, last] = [firstOf(text.replace(/^[*~]+/, '')), lastOf(text.replace(/(?<![*~])[*~]+$/, ''))];
    if (!text) return all;
    const [left, right] = [open ? ' ' : before, close ? ' ' : after], works = (!isSign(first) || isSpace(left) || isSign(left)) && (!isSign(last) || isSpace(right) || isSign(right)) && left !== mark[0] && right !== mark[0] && !text.includes('\n');
    return works ? `${open}${mark}${text}${mark}${close}` : `${open}<${name}>${text}</${name}>${close}`;
  }
  switch (name) {
    case 'br': return isLine ? '<br>' : '\\\n';
    case 'code': return codeSpan(textContent(node));
    case 'span': return attributes.class?.startsWith('math ') ? formula(textContent(node), before, after) : inner();
    case 'img': {
      const source = safeSource(attributes.src ?? '');
      return source ? `![${escapeText(attributes.alt ?? '', { before: '[', after: ']', isLinked: true })}](${target(source)}${titleOf(attributes.title)})` : escapeText(attributes.alt ?? '', options);
    }
    case 'a': return link(node, inner('[', ']'));
    case 'sup': {
      const [only] = children;
      if (isElement(only) && only.attributes.role === 'doc-noteref') return `[^${noteName(only.attributes.href?.slice(1))}]`;
      return `<sup>${inner('>', '<')}</sup>`;
    }
    case 'u': case 'sub': return `<${name}>${inner('>', '<')}</${name}>`;
    case 'ins': return `${tag(name, attributes)}${inner('>', '<')}</ins>`;
    // Between the tags is Markdown as well.
    default: return children.length ? `${tag(name, attributes)}${inner('>', '<')}</${name}>` : writeHtml(node);
  }
}

// '$x$' is no formula beside a letter or number, where it could be a price. GitHub has a second way to write it.
function formula(text: string, before: string, after: string): string {
  const latex = text.slice(2, -2).replace(/\s+/g, ' ').replaceAll('\\|', '\\Vert ').trim(); // a bar with a backslash is one alone in a table
  if (text.startsWith('\\[')) return `$$${latex}$$`;
  return /[\p{L}\p{N}$]/u.test(before) || /[\p{L}\p{N}$]/u.test(after) ? `$\`${latex}\`$` : `$${latex}$`;
}

function link({ attributes: { href, title, id }, children }: XmlElement, text: string): string {
  if (href === undefined) return `${tag('a', { id: id ?? '' })}</a>${text}`;
  const written = children.map(textContent).join('');
  if (!title && (written === href || `mailto:${written}` === href) && /^[a-z][a-z\d+.-]+:[^\s<>]+$/i.test(href)) return `<${written}>`;
  return `[${text}](${target(href)}${titleOf(title)})`;
}
// In brackets if there is something in it that would end it.
const target = (url: string): string => (/[\s()<>\\]/.test(url) || !url ? `<${url.replace(/[<>\\]/g, '\\$&').replace(/\s/g, '%20')}>` : url).replace(/&(?=#?\w+;)/g, '\\&');
const titleOf = (title: string | undefined): string => (title ? ` "${title.replace(/[\\"]/g, '\\$&').replace(/&(?=#?\w+;)/g, '\\&').replace(/\s+/g, ' ')}"` : '');

function codeSpan(content: string): string {
  const text = content.replace(/\n/g, ' ');
  if (!text.trim()) return text;
  const longest = maxOf((text.match(/`+/g) ?? []).map(({ length }) => length), 0), ticks = '`'.repeat(longest === 0 ? 1 : longest === 1 ? 2 : longest + 1), needsSpace = /^`|`$|^ +[^ ].* $/.test(text);
  return `${ticks}${needsSpace ? ` ${text} ` : text}${ticks}`;
}

// Backslashes before what would be a sign, as few as possible: a text is to be read by people too.
function escapeText(text: string, { before = '', after = '', follower, isLinked = false }: InlineOptions): string {
  const at = (i: number): string => (i < 0 ? before : text[i] ?? after), start = text.search(/\S/), end = text.trimEnd().length - 1, isEdge = (i: number): boolean => i === start || i === end; // where a mark may follow
  const brackets = isLinked ? undefined : harmfulBrackets(text, isElement(follower) ? '[' : after), isEnd = /^[^\S\n]*$/.test(after) && !isElement(follower), closing = lastClosing(text), isAddress = addressReader(text, isEnd);
  const escaped = text.replace(/\n/g, ' ').replace(/[\\`*_[\]<&~$]|(?<=https?|ftp):(?=\/\/)|(?<=www)\./gi, (sign, i: number) => {
    const [last, next] = [at(i - 1), at(i + 1)], rest = text.slice(i);
    switch (sign) {
      case '\\': return i === end || /[!-/:-@[-`{-~\n]/.test(next) ? '\\\\' : sign;
      case '*': case '~': return isSpace(last) && isSpace(next) && !isEdge(i) ? sign : `\\${sign}`;
      case '_': return /[\p{L}\p{N}]/u.test(last) && /[\p{L}\p{N}]/u.test(next) ? sign : isSpace(last) && isSpace(next) ? sign : '\\_';
      case '[': case ']': return !brackets || brackets.has(i) ? `\\${sign}` : sign;
      // An address that stands alone may stay as it is and is a link on GitHub. But all up to the next space is taken for a part of it,
      // marks and backslashes too.
      case ':': case '.': return isLinked || isAddress(i) ? sign : `\\${sign}`;
      case '<': return /^<[a-zA-Z/!?]/.test(rest) || rest === '<' ? '\\<' : sign;
      case '$': return (next === '$' || !isSpace(next)) && !/[\p{L}\p{N}]/u.test(last) && (follower !== undefined || closing > i) ? '\\$' : sign;
      case '&': return /^&(?:#[xX]?[\da-fA-F]+|[a-zA-Z][a-zA-Z\d]*);/.test(rest) ? '\\&' : sign;
      default: return '\\`';
    }
  });
  return isElement(follower) && follower.name === 'a' ? escaped.replace(/!$/, '\\!') : escaped;
}
// The last '$' that could end a formula: right behind something, and not before a letter or number.
function lastClosing(text: string): number {
  for (let i = text.lastIndexOf('$'); i > 0; i = text.lastIndexOf('$', i - 1)) if (!isSpace(text[i - 1]!) && !/^[\p{L}\p{N}]/u.test(text.slice(i + 1, i + 3))) return i;
  return -1;
}
// Whether all from a place on to the next space can be part of an address. Asked for one place after another.
function addressReader(text: string, isEnd: boolean): (from: number) => boolean {
  const stops = /\s|[\\`*[\]<~]|_(?![\p{L}\p{N}])|&(?=\w+;)/gu;
  let known = -1, isSpaceThere = false;
  return (from) => {
    if (known < from) {
      stops.lastIndex = from;
      const stop = stops.exec(text);
      [known, isSpaceThere] = stop ? [stop.index, /\s/.test(stop[0])] : [Infinity, isEnd];
    }
    return isSpaceThere;
  };
}

// Those that would be a link, a note or a box to tick, and those without the other one, which may be in the text that follows.
function harmfulBrackets(text: string, after: string): ReadonlySet<number> {
  const found = new Set<number>(), open: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '[') open.push(i);
    if (text[i] !== ']') continue;
    const start = open.pop(), next = text[i + 1] ?? after;
    if (start === undefined) found.add(i);
    else if (/^[([:]/.test(next) || text[start + 1] === '^' || (/^\[[ xX]\]$/.test(text.slice(start, i + 1)) && isSpace(next))) {
      found.add(start);
      if (open.length) found.add(i);       // it would close the one around it
    }
  }
  for (const start of open) found.add(start);
  return found;
}
