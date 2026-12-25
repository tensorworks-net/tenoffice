// Tables of contents and of figures (§17.16.5.68): paragraphs made from headings, captions and the entries that stand in the
// text.
import type { CharacterProps } from '../../core/text/properties.ts';
import { insertion, type Insertion } from '../../core/text/edit/pieces.ts';
import type { FieldEnd, FieldStart } from '../model.ts';
import { resolveParagraph } from '../resolve/paragraph.ts';
import { isSequence, pageNumber, styleNamed, type Here } from './context.ts';
import { chapter, columnWidth, entryFields, isInside, propsOfStyle, styleFor, tabs } from './entries.ts';
import type { Instruction } from './instruction.ts';
import { copyOf, type ParagraphPlace } from './survey.ts';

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
      here.memory.marks.push({ name, at, from: at.start, to: at.end });
    }
    return name;
  };

  return chosen.flatMap((entry): Insertion[] => {
    const { level, number } = entry, style = caption ? styleFor(here, 'table of figures', 'TableofFigures') : styleFor(here, `toc ${level}`, `TOC${level}`);
    const paged = !!pagination && !entry.pageless && !(silent && within(level, silent)), mark = paged || switches.has('h') ? markOf(entry) : '';
    const look: CharacterProps = switches.has('h') ? { link: { anchor: mark } } : {};
    const line = [
      ...(number ? [insertion(`${number}\t`, look)] : []),
      ...entry.text.map(({ insert, props }) => insertion(typeof insert === 'string' ? tidy(insert, switches) : insert, { ...pick(props), ...look })),
      ...(paged ? [
        insertion(separator + chapter(entry.at, entry.offset, switches, here), look), insertion({ type: 'fieldStart', instruction: `PAGEREF ${mark} \\h` } as FieldStart, look),
        insertion(pageNumber(field, pagination.pageOf(entry.at.path, entry.offset), here) ?? '', look), insertion({ type: 'fieldEnd' } as FieldEnd, look),
      ] : []),
    ].filter(({ insert }) => insert !== '');
    return [...line, { insert: '\n', paragraph: { style, ...tabs(document, style, width, !!number, level, paged && separator === '\t') } }];
  });
}

const tidy = (text: string, switches: ReadonlyMap<string, string>): string =>
  text.replace(switches.has('w') ? /[\f\x0e\u00ad]/g : /[\f\x0e\u00ad\t]+/g, (found) => (found.includes('\t') ? ' ' : '')).replace(/\v/g, switches.has('x') ? '\v' : ' ');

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
    const ofStyle = (propsOfStyle(document, style).outlineLevel ?? 9) + 1, direct = (props.outlineLevel ?? 9) + 1;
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

// The text of a paragraph from some offset on, if there is anything to see.
function entryText(at: ParagraphPlace, from: number): Insertion[] {
  const text = copyOf(at.text, from, at.end).filter(({ insert }) => typeof insert === 'string' || insert.type === 'math');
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
