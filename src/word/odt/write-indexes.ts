// Tables of contents and other indexes (§8). In Word they are fields that go over whole paragraphs; there each is an
// element that says what goes into it, with a title and the paragraphs.
import { entryOf } from '../../core/entries.ts';
import { restoreElement } from '../../core/odf/kept.ts';
import { integer } from '../../core/odf/values.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import { isParagraph, type Block, type Inline, type Paragraph } from '../../core/text/text.ts';
import type { FieldStart } from '../model.ts';
import { parseInstruction, type Instruction } from '../fields/instruction.ts';
import type { OdtTarget } from './write-context.ts';

export interface FoundIndex {
  readonly field: FieldStart;
  readonly end: number;                    // the block that it ends in
  // Its paragraphs without the marks, and what is behind its end.
  readonly cut: (blocks: readonly Block[]) => { readonly body: readonly Block[]; readonly after?: Paragraph };
}

const INDEXES: ReadonlySet<string> = new Set(['TOC', 'INDEX', 'BIBLIOGRAPHY']);
const isIndex = ({ instruction, extra }: FieldStart): boolean => (extra ? /^<text:(table-of-content|bibliography|[a-z]+-index)[ />]/.test(extra) : INDEXES.has(/^\s*(\w+)/.exec(instruction)?.[1]?.toUpperCase() ?? ''));

// The index that begins with this paragraph, if one does.
export function findIndex(blocks: readonly Block[], at: number): FoundIndex | undefined {
  const block = blocks[at] as Paragraph, begin = block.content.findIndex(({ text, embed }) => text !== undefined || !/^(bookmark|comment)/.test(embed!.type)), field = block.content[begin]?.embed as FieldStart | undefined;
  if (field?.type !== 'fieldStart' || !isIndex(field)) return undefined;
  let depth = 0;
  for (let end = at; end < blocks.length; end++) {
    const other = blocks[end]!;
    if (!isParagraph(other)) continue;
    for (let i = end === at ? begin : 0; i < other.content.length; i++) {
      const type = other.content[i]!.embed?.type;
      if (type === 'fieldStart') depth++;
      else if (type === 'fieldEnd' && --depth === 0) return { field, end, cut: (all) => cut(all, at, begin, end, i, Boolean(field.extra)) };
    }
  }
  return undefined;
}

function cut(blocks: readonly Block[], at: number, begin: number, end: number, last: number, exact: boolean): ReturnType<FoundIndex['cut']> {
  const body = blocks.slice(at, end + 1).map((block, i): Block => {
    if (!isParagraph(block)) return block;
    const content = block.content.filter((_, j) => !(i === 0 && j === begin) && !(i === end - at && j >= last));
    return { ...block, content: exact ? content : withoutPages(content) };
  });
  const final = body.at(-1) as Paragraph, rest = (blocks[end] as Paragraph).content.slice(last + 1);
  if (exact && body.length === 1 && final.mark?.hidden && !final.content.length && !rest.length) return { body: [] };
  // The paragraph that Word's field ends in is the one after the index.
  if (!exact && body.length > 1 && !final.content.some(({ text }) => text)) return { body: body.slice(0, -1), after: { ...final, content: [...final.content, ...rest] } };
  return { body: [...body.slice(0, -1), { ...final, content: [...final.content, ...rest] }] };
}

// The page numbers are text there.
function withoutPages(content: readonly Inline[]): readonly Inline[] {
  const open: boolean[] = [];
  return content.filter(({ embed }) => {
    if (embed?.type === 'fieldStart') open.push(/^\s*PAGEREF\b/i.test((embed as FieldStart).instruction));
    else if (embed?.type === 'fieldEnd') return !open.pop();
    else return true;
    return !open.at(-1);
  });
}

export function writeIndex(field: FieldStart, { book, shared }: OdtTarget, alias: string | undefined, title: readonly XmlElement[], content: readonly XmlElement[]): XmlElement {
  const instruction = parseInstruction(field.instruction), kept = field.extra ? restoreElement(field.extra, book) : undefined, [name, usual, source] = kept ? [kept.name, 'Index', undefined] : sourceOf(instruction, shared);
  const own = shared.uniqueName('section', alias ?? kept?.attributes['text:name'] ?? `${usual}1`);
  return xml(name, { ...(kept ? kept.attributes : { 'text:protected': 'true' }), 'text:name': own }, kept?.children ?? source,
    xml('text:index-body', null, title.length > 0 && xml('text:index-title', { 'text:name': shared.uniqueName('section', `${own}_Head`) }, title), content));
}

// What goes into it, as the switches of the field say.
function sourceOf({ name, switches }: Instruction, { document, names }: OdtTarget['shared']): readonly [name: string, usual: string, source: XmlElement] {
  const styleFor = (word: string, odf: string): string => names.of('paragraph', Object.keys(document.styles).find((id) => entryOf(document.styles, id)!.name.toLowerCase() === word)) ?? odf;
  const heading = (word: string, usual: string): XmlElement => xml('text:index-title-template', { 'text:style-name': styleFor(word, usual) });
  const tab = xml('text:index-entry-tab-stop', { 'style:type': 'right', 'style:leader-char': '.' }), page = xml('text:index-entry-page-number'), text = xml('text:index-entry-text');
  const linked = (children: readonly XmlElement[]): readonly XmlElement[] => (switches.has('h') ? [xml('text:index-entry-link-start'), ...children, xml('text:index-entry-link-end')] : children);
  if (name === 'BIBLIOGRAPHY') return ['text:bibliography', 'Bibliography', xml('text:bibliography-source')];
  if (name === 'INDEX') {
    return ['text:alphabetical-index', 'Alphabetical_Index', xml('text:alphabetical-index-source', { 'text:alphabetical-separators': switches.has('h') ? 'true' : 'false', 'text:combine-entries': 'true', 'text:ignore-case': 'true' }, [1, 2, 3].map((level) =>
      xml('text:alphabetical-index-entry-template', { 'text:outline-level': level, 'text:style-name': styleFor(`index ${level}`, `Index_20_${level}`) }, text, tab, page)))];
  }
  const caption = switches.get('c') ?? switches.get('a');
  if (caption) {
    return ['text:illustration-index', 'Illustration_Index', xml('text:illustration-index-source', { 'text:caption-sequence-name': caption, 'text:caption-sequence-format': switches.has('a') ? 'caption' : 'text' },
      xml('text:illustration-index-entry-template', { 'text:style-name': styleFor('table of figures', 'Figure_20_Index_20_1') }, linked([text, tab, page])))];
  }
  const range = /^\s*(\d)\s*(?:-\s*(\d))?/.exec(switches.get('o') ?? ''), depth = Math.min(Math.max(integer(range?.[2] ?? range?.[1]) ?? 9, 1), 9), styles = stylesIn(switches.get('t'));
  const levels = Array.from({ length: Math.max(depth, ...styles.map(({ level }) => level)) }, (_, i) => i + 1);
  return ['text:table-of-content', 'Table_of_Contents', xml('text:table-of-content-source', {
    'text:outline-level': depth, 'text:use-outline-level': switches.has('o') || switches.has('u') || !styles.length ? undefined : 'false', 'text:use-index-marks': switches.has('f') ? undefined : 'false', 'text:use-index-source-styles': styles.length ? 'true' : undefined,
  }, heading('toc heading', 'Contents_20_Heading'), levels.map((level) =>
    xml('text:table-of-content-entry-template', { 'text:outline-level': level, 'text:style-name': styleFor(`toc ${level}`, `Contents_20_${level}`) }, linked([xml('text:index-entry-chapter'), text, ...(switches.has('n') ? [] : [tab, page])]))),
  levels.flatMap((level) => {
    const own = styles.filter((style) => style.level === level).map(({ name: style }) => xml('text:index-source-style', { 'text:style-name': styleFor(style.toLowerCase(), style) }));
    return own.length ? [xml('text:index-source-styles', { 'text:outline-level': level }, own)] : [];
  }))];
}

// \t "Style,1,Other,2", or with semicolons where the comma is for decimals
const stylesIn = (text = ''): { readonly name: string; readonly level: number }[] =>
  [...text.matchAll(/(?<![^,;])([^,;]+)[,;]\s*(\d)\s*(?:[,;]|$)/g)].map(([, name = '', level = '1']) => ({ name: name.trim(), level: Math.max(1, Number(level)) }));
