// Tables of contents and of figures (§17.16.5.68), and the index (§17.16.5.29): paragraphs made from headings, captions and
// the entries that stand in the text.
import type { ParagraphProps, CharacterProps } from '../../core/text/properties.ts';
import { insertion, type Insertion } from '../../core/text/edit/pieces.ts';
import { isParagraph } from '../../core/text/text.ts';
import { sectionOf, type FieldEnd, type FieldStart, type SectionProps, type WordDocument } from '../model.ts';
import { resolveParagraph } from '../resolve/index.ts';
import { isSequence, pageNumber, styleNamed, type Here, type PageOfField } from './context.ts';
import { columnsOf, inColumns } from './index-columns.ts';
import { parseInstruction, type Instruction } from './instruction.ts';
import { copyOf, isBefore, length, textBetween, type FieldPlace, type ParagraphPlace } from './survey.ts';

interface Entry {
  readonly level: number;                  // counted from 1
  readonly text: readonly Insertion[];
  readonly number?: string;
  readonly at: ParagraphPlace;
  readonly offset: number;                 // of what the page is asked for
  readonly pageless?: boolean;
}

// What the entry of a heading keeps of its look.
const LOOKS: readonly (keyof CharacterProps)[] = ['font', 'bold', 'boldComplex', 'italic', 'italicComplex', 'script', 'strike', 'caps', 'language', 'languageEastAsian', 'languageComplex', 'rtl', 'complex'];
const pick = (props: CharacterProps = {}): CharacterProps => Object.fromEntries(LOOKS.flatMap((key) => (props[key] === undefined ? [] : [[key, props[key]]])));

const levels = (range: string | undefined): [number, number] => {
  const [, from = '1', to = from] = /(\d)\s*(?:-\s*(\d))?/.exec(range ?? '') ?? [];
  return range ? [Number(from), Number(to)] : [1, 9];
};
const within = (level: number, [from, to]: [number, number]): boolean => level >= from && level <= to;

// Without pages an old table stays as it is, but a new one lists at least what there is, and is marked for Word to do the rest.
export function contentsOf(field: Instruction, here: Here): string | Insertion[] | undefined {
  const { switches } = field, { document, pagination } = here;
  if (!pagination && !here.place.field.dirty) return undefined;
  const caption = switches.get('c') ?? switches.get('a'), entries = caption ? captions(caption, !switches.has('c'), here) : headings(field, here);
  const chosen = entries.filter(({ at, offset }) => isInside(switches.get('b'), at, offset, here));
  if (!chosen.length) return `No table of ${caption ? 'figures' : 'contents'} entries found.`;

  const silent = switches.has('n') ? levels(switches.get('n')) : undefined, separator = switches.get('p')?.slice(0, 1) || '\t', width = columnWidth(document, here.place.at.section);
  const marks = new Map([...here.survey.bookmarks.values()].filter(({ name }) => name.startsWith('_Toc')).map((mark) => [mark.at.order, mark.name]));
  let next = Math.max(100_000_000, ...[...marks.values()].map((name) => Number(name.slice(4)) || 0));
  const markOf = ({ at }: Entry): string => {
    let name = marks.get(at.order);
    if (name === undefined) {
      marks.set(at.order, (name = `_Toc${++next}`));
      here.memory.marks.push({ name, at, from: at.start, to: at.start + length(at) });
    }
    return name;
  };

  return chosen.flatMap((entry): Insertion[] => {
    const { level, number } = entry, style = caption ? styleFor(here, 'table of figures', 'TableofFigures') : styleFor(here, `toc ${level}`, `TOC${level}`);
    const paged = !entry.pageless && !(silent && within(level, silent)), mark = paged || switches.has('h') ? markOf(entry) : '';
    const look: CharacterProps = switches.has('h') ? { link: { anchor: mark } } : {};
    const line = [
      ...(number ? [insertion(`${number}\t`, look)] : []),
      ...entry.text.map(({ insert, props }) => insertion(typeof insert === 'string' ? tidy(insert, switches) : insert, { ...pick(props), ...look })),
      ...(paged ? [
        insertion(separator + chapter(entry, switches, here), look), insertion({ type: 'fieldStart', instruction: `PAGEREF ${mark} \\h` } as FieldStart, look),
        insertion(pageNumber(field, pagination?.pageOf(entry.at.path, entry.offset), here) ?? '', look), insertion({ type: 'fieldEnd' } as FieldEnd, look),
      ] : []),
    ].filter(({ insert }) => insert !== '');
    return [...line, { insert: '\n', paragraph: { style, ...tabs(document, style, width, !!number, level, paged && separator === '\t') } }];
  });
}

const tidy = (text: string, switches: ReadonlyMap<string, string>): string =>
  text.replace(switches.has('w') ? /[\f\x0e\u00ad]/g : /[\f\x0e\u00ad\t]+/g, (found) => (found.includes('\t') ? ' ' : '')).replace(/\v/g, switches.has('x') ? '\v' : ' ');

// The number of the chapter before that of the page, for \s.
function chapter({ at, offset }: Pick<Entry, 'at' | 'offset'>, switches: ReadonlyMap<string, string>, here: Here): string {
  const name = switches.get('s');
  if (!name) return '';
  const last = here.survey.fields.findLast((other) => other.at.part === 'body' && isSequence(other.field, name) && isBefore(other, other.start, { at }, offset + 1));
  return last ? `${textBetween(last.at.text, last.start + 1, last.end)}${switches.get('d') || '-'}` : '';
}

// ---- entries ----

function headings({ switches }: Instruction, here: Here): Entry[] {
  const { document, survey, place } = here, byStyle = new Map<string, number>(), separator = document.settings.listSeparator || ',';
  const own = (switches.get('t') ?? '').split(separator);
  for (let i = 0; i + 1 < own.length; i += 2) {
    const id = styleNamed(document, own[i]!), level = Number(own[i + 1]);
    if (id !== undefined && level >= 1 && level <= 9) byStyle.set(id, level);
  }
  const all = !['o', 't', 'u', 'f', 'l'].some((letter) => switches.has(letter)), range = switches.has('o') || all ? levels(switches.get('o')) : undefined, outline = switches.has('u') ? range ?? [1, 9] : undefined;
  const marked = switches.has('f') || switches.has('l') ? entryFields('TC', here) : [], wanted = switches.has('l') ? levels(switches.get('l')) : [1, 9] as [number, number];

  const found = survey.paragraphs.flatMap((at): Entry[] => {
    if (at.part !== 'body' || (at.text === place.at.text && at.start >= place.at.start && at.start <= place.end)) return [];
    const { props, style } = resolveParagraph(document, at.paragraph.props), named = style === undefined ? undefined : byStyle.get(style);
    const ofStyle = (resolveParagraph(document, style === undefined ? NONE : styleProps(style)).props.outlineLevel ?? 9) + 1, direct = (props.outlineLevel ?? 9) + 1;
    const level = named ?? (range && within(ofStyle, range) ? ofStyle : outline && within(direct, outline as [number, number]) ? direct : undefined);
    const text = level === undefined ? [] : entryText(at, at.start);
    if (level === undefined || !text.length) return [];
    const number = at.label && at.label.level.format !== 'bullet' ? at.label.text.trim() : '';
    return [{ level, text, at, offset: at.start, ...(number && { number }) }];
  });
  for (const { field: { arguments: [text = ''], switches: its }, at, start } of marked) {
    const level = Number(its.get('l')) || 1;
    if ((switches.get('f') ?? '').toLowerCase() !== (its.get('f') ?? '').toLowerCase() || !within(level, wanted)) continue;
    found.push({ level, text: [insertion(text, {})], at, offset: start, ...(its.has('n') && { pageless: true }) });
  }
  return found.sort((a, b) => a.at.order - b.at.order || a.offset - b.offset);
}

const NONE: ParagraphProps = Object.freeze({});
const bare = new Map<string, ParagraphProps>();
// The same object for the same style, for `resolveParagraph` remembers by it.
function styleProps(style: string): ParagraphProps {
  let props = bare.get(style);
  if (!props) bare.set(style, (props = { style }));
  return props;
}

// The text of a paragraph from some offset on, if there is anything to see.
function entryText(at: ParagraphPlace, from: number): Insertion[] {
  const text = copyOf(at.text, from, at.start + length(at)).filter(({ insert }) => typeof insert === 'string' || insert.type === 'math');
  return text.some(({ insert }) => typeof insert !== 'string' || insert.trim()) ? text : [];
}

function captions(name: string, withoutNumber: boolean, { survey }: Here): Entry[] {
  const seen = new Set<number>();
  return survey.fields.flatMap(({ field, at, end }): Entry[] => {
    if (at.part !== 'body' || seen.has(at.order) || !isSequence(field, name)) return [];
    seen.add(at.order);
    const text = entryText(at, withoutNumber ? end + 1 : at.start), [first, ...rest] = text;
    if (!first) return [];
    return [{ level: 1, at, offset: at.start, text: withoutNumber && typeof first.insert === 'string' ? [{ ...first, insert: first.insert.replace(/^[\s:.\u2013\u2014-]+/, '') }, ...rest] : text }];
  });
}

export function entryFields(name: string, { survey }: Here): (FieldPlace & { readonly field: Instruction })[] {
  return survey.fields.flatMap((place) => {
    const field = parseInstruction(place.field.instruction);
    return place.at.part !== 'header' && field.name === name ? [{ ...place, field } as unknown as FieldPlace & { readonly field: Instruction }] : [];
  });
}

export function isInside(bookmark: string | undefined, at: ParagraphPlace, offset: number, { survey }: Here): boolean {
  if (!bookmark) return true;
  const mark = survey.bookmarks.get(bookmark.toLowerCase());
  if (!mark) return false;
  // A text within the bookmark's own is where the object is that has it.
  const own = at.path.length > mark.at.path.length && mark.at.path.every((step, i) => at.path[i] === step) ? (at.path[mark.at.path.length] as number) : at.text === mark.at.text ? offset : -1;
  return own >= mark.at.start && own >= mark.from - 1 && own < Math.max(mark.to, mark.from + 1);
}

// ---- paragraphs ----

// The style's id. One that the document does not have is asked for.
export function styleFor({ document, memory }: Here, name: string, id: string): string {
  const own = styleNamed(document, name);
  if (own === undefined) memory.styles.add(id);
  return own ?? id;
}

// Tabs, if the style does not have them: one at the right margin, and one behind the number.
export function tabs(document: WordDocument, style: string, width: number, numbered: boolean, level: number, paged: boolean): Pick<ParagraphProps, 'tabs'> {
  const own = resolveParagraph(document, styleProps(style)).props.tabs ?? [], right = own.some(({ align }) => align === 'end');
  if (right || !(numbered || paged)) return {};
  return { tabs: [...(numbered ? [{ at: 22 * Math.min(level + (level > 1 ? 1 : 0), 6) }] : []), ...(paged ? [{ at: width, align: 'end', leader: 'dot' } as const] : [])] };
}

export function columnWidth({ body, section }: WordDocument, number: number): number {
  const sections = [...body.blocks.flatMap((block) => (isParagraph(block) ? sectionOf(block.props) ?? [] : [])), section], own = sections[number - 1] ?? section;
  return widthIn(own);
}
function widthIn({ width, marginLeft, marginRight, gutter = 0, columns }: SectionProps): number {
  const room = width - marginLeft - marginRight - gutter;
  return columns && columns.count > 1 ? columns.widths?.[0]?.width ?? (room - columns.gap * (columns.count - 1)) / columns.count : room;
}

// ---- pages that entries refer to ----

export interface Reference {
  readonly first: PageOfField;
  readonly last?: PageOfField | undefined; // of the pages of a bookmark, if there is more than one
  readonly before: string;                 // the number of its chapter
  readonly look: CharacterProps;
}

// Where the field of an entry is, or the bookmark it names. `table`: the field of the index or table that it is for.
export function referenceOf({ switches }: Instruction, { at, start }: FieldPlace, table: Instruction, here: Here): Reference | undefined {
  const { survey, pagination } = here;
  const range = survey.bookmarks.get((switches.get('r') ?? '').toLowerCase());
  const first = range ? pagination?.pageOf(range.at.path, range.from) : pagination?.pageOf(at.path, start), last = range && pagination?.pageOf(range.at.path, range.to);
  return first && { before: chapter({ at, offset: start }, table.switches, here), first, last: last && last.index > first.index ? last : undefined, look: { ...(switches.has('b') && { bold: true }), ...(switches.has('i') && { italic: true }) } };
}

// The pages in their order, each once.
export function pagesOf(references: readonly Reference[], { formats, switches }: Instruction, here: Here): Insertion[] {
  const pages = new Map<string, Insertion>();
  for (const { first, last, before, look } of references.toSorted((a, b) => a.first.index - b.first.index)) {
    const text = before + pageNumber({ formats }, first, here)! + (last ? `${switches.get('g') || '\u2013'}${pageNumber({ formats }, last, here)!}` : '');
    if (!pages.has(text)) pages.set(text, insertion(text, look));
  }
  return [...pages.values()];
}

// ---- the index ----

interface Term {
  readonly name: string;
  readonly key: string;                    // what it is sorted by
  readonly pages: Reference[];
  readonly others: string[];               // 'See …'
  readonly terms: Map<string, Term>;
}

const NO_ENTRIES = 'No index entries found.';
export function indexOf(index: Instruction, here: Here): string | Insertion[] | undefined {
  const { switches } = index, { document } = here;
  if (!here.pagination) return undefined;
  const root = new Map<string, Term>(), letters = levelsOfLetters(switches.get('p')), type = (switches.get('f') ?? '').toLowerCase();
  for (const entry of entryFields('XE', here)) {
    const { field, at, start } = entry;
    const [whole = ''] = field.arguments, names = whole.split(/(?<!\\):/).map((name) => name.replaceAll('\\:', ':').trim()).filter(Boolean);
    if (!names.length || (field.switches.get('f') ?? '').toLowerCase() !== type || !letters(names[0]!) || !isInside(switches.get('b'), at, start, here)) continue;
    let terms = root, term: Term | undefined;
    for (const [i, name] of names.entries()) {
      const key = (i === names.length - 1 && field.switches.get('y')) || name;
      term = terms.get(name);
      if (!term) terms.set(name, (term = { name, key, pages: [], others: [], terms: new Map() }));
      ({ terms } = term);
    }
    const other = field.switches.get('t'), reference = referenceOf(field, entry, index, here);
    if (other) term!.others.push(other);
    else if (reference) term!.pages.push(reference);
  }
  const columns = columnsOf(index, here);
  if (!root.size) return columns ? inColumns([insertion(NO_ENTRIES, {}), { insert: '\n' }], columns) : NO_ENTRIES;

  const { compare } = new Intl.Collator(here.locale.language || 'en'), out: Insertion[] = [], runIn = switches.has('r'), between = switches.get('e') || ', ';
  const write = (terms: ReadonlyMap<string, Term>, level: number, before = ''): void => {
    let letter = '';
    for (const [index, term] of [...terms.values()].sort((a, b) => compare(a.key, b.key)).entries()) {
      const own = term.key.normalize('NFD')[0]!.toUpperCase(), pattern = switches.get('h');
      if (level === 1 && pattern !== undefined && own !== letter) {
        const heading = pattern.replace(/a/i, own).trim();
        out.push(...(heading ? [insertion(heading, {})] : []), { insert: '\n', paragraph: { style: styleFor(here, 'index heading', 'IndexHeading') } });
      }
      letter = own;
      out.push(insertion((!runIn || level === 1 ? '' : index ? '; ' : before) + term.name, {}), ...places(term));
      if (!runIn) end(level);
      write(term.terms, level + 1, term.pages.length ? '; ' : ': ');
      if (runIn && level === 1) end(1);
    }
  };
  const end = (level: number): void => {
    const style = styleFor(here, `index ${Math.min(level, 9)}`, `Index${Math.min(level, 9)}`), width = columns ? widthIn(columns.section) : columnWidth(document, here.place.at.section);
    out.push({ insert: '\n', paragraph: { style, ...(between.includes('\t') && tabs(document, style, width, false, level, true)) } });
  };
  // The pages, each once, and what else to look at.
  const places = ({ pages, others }: Term): Insertion[] => {
    const list = pagesOf(pages, index, here).flatMap((page, i) => [insertion(i ? switches.get('l') || ', ' : between, {}), page]);
    for (const other of others) list.push(insertion((switches.get('k') || (list.length ? switches.get('l') || ', ' : switches.get('e') || '. ')) + other, {}));
    return list;
  };
  write(root, 1);
  return columns ? inColumns(out, columns) : out;
}

// 'a-m': only entries that begin with these. '!' is for those that do not begin with a letter.
function levelsOfLetters(range: string | undefined): (name: string) => boolean {
  const [, from, to] = /^\s*(.)\s*-\s*(.)/u.exec(range?.toLowerCase() ?? '') ?? [];
  if (!from || !to) return () => true;
  return (name) => {
    const first = name[0]!.normalize('NFD')[0]!.toLowerCase();
    return /\p{L}/u.test(first) ? first >= (from === '!' ? 'a' : from) && first <= to : from === '!';
  };
}
