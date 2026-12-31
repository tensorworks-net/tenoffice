// CITATION and BIBLIOGRAPHY (§17.16.5.7, .8): what they say of the document's sources, in the four styles that are asked for
// most. In a document of another style they stay as they are.
import { entryOf } from '../../../core/entries.ts';
import { insertion, newMark, newParagraph, type Insertion } from '../../../core/text/edit/pieces.ts';
import type { ParagraphProps } from '../../../core/text/properties.ts';
import { paragraph, run, type RichText } from '../../../core/text/text.ts';
import type { Bibliography, Source, Table, TableRow } from '../../model.ts';
import { columnWidth, styleFor } from '../entries.ts';
import type { Here } from '../context.ts';
import { parseInstruction, type Instruction } from '../instruction.ts';
import type { Survey } from '../survey.ts';
import { apa } from './apa.ts';
import { chicago } from './chicago.ts';
import { ieee } from './ieee.ts';
import { mla } from './mla.ts';
import { toInsertions } from './parts.ts';
import type { Cited, CitationStyle } from './style.ts';

const STYLES: Readonly<Record<string, CitationStyle>> = { APA: apa, MLA: mla, Chicago: chicago, IEEE: ieee };
const styleOf = (bibliography: Bibliography | undefined): CitationStyle | undefined => {
  const name = typeof bibliography?.style === 'object' ? bibliography.style.name : bibliography?.style ?? '';
  return entryOf(STYLES, name);
};

// What a source is called where one is chosen: 'Kramer & Chen, 2006'.
export const sourceName = (source: Source): string => apa.cite({ source, number: 0, without: new Set() });

// ---- citations ----

export interface Wanted {                  // of one source, by its tag
  readonly tag: string;
  prefix: string;
  suffix: string;
  pages?: string;
  volume?: string;
  readonly without: Set<'author' | 'year' | 'title'>;
}
const WITHOUT: Readonly<Record<string, 'author' | 'year' | 'title'>> = { n: 'author', y: 'year', t: 'title' };

// Switches are about the source before them, of which \m begins another one.
export function wantedBy({ arguments: [tag], inOrder }: Instruction): Wanted[] {
  if (!tag) return [];
  const all: Wanted[] = [{ tag, prefix: '', suffix: '', without: new Set() }];
  for (const [letter, argument] of inOrder) {
    const last = all.at(-1)!;
    if (letter === 'm') all.push({ tag: argument, prefix: '', suffix: '', without: new Set() });
    else if (letter === 'f') last.prefix = argument;
    else if (letter === 's') last.suffix = argument;
    else if (letter === 'p') last.pages = argument;
    else if (letter === 'v') last.volume = argument;
    else if (entryOf(WITHOUT, letter)) last.without.add(entryOf(WITHOUT, letter)!);
  }
  return all;
}

type Known = Pick<Cited, 'source' | 'number' | 'title'>;
const known = new WeakMap<Survey, ReadonlyMap<string, Known>>();

// The sources by their tags, in the order in which the text cites them. Those it does not come after them.
function sourcesOf({ document, survey }: Here, style: CitationStyle): ReadonlyMap<string, Known> {
  let found = known.get(survey);
  if (!found) {
    const byTag = new Map((document.bibliography?.sources ?? []).map((source) => [source.tag.toLowerCase(), source])), order = new Map<string, Source>();
    for (const { field: { instruction } } of survey.fields) {
      if (!/^\s*CITATION\b/i.test(instruction)) continue;
      for (const { tag } of wantedBy(parseInstruction(instruction))) {
        const source = byTag.get(tag.toLowerCase());
        if (source) order.set(tag.toLowerCase(), source);
      }
    }
    for (const [tag, source] of byTag) if (!order.has(tag)) order.set(tag, source);
    // Word names the title as soon as somebody has written two of them, be it in different years.
    const looks = Map.groupBy(order.values(), (source) => style.cite({ source, number: 0, without: new Set(['year']) }));
    const alike = new Set([...looks.values()].filter((sources) => sources.length > 1).flat());
    known.set(survey, (found = new Map([...order].map(([tag, source], i) => [tag, { source, number: i + 1, title: alike.has(source) }]))));
  }
  return found;
}

export function citationOf(field: Instruction, here: Here): string | undefined {
  const style = styleOf(here.document.bibliography), wanted = wantedBy(field);
  if (!style) return undefined;
  if (!wanted.length) return 'No source specified.';
  const sources = sourcesOf(here, style), parts = wanted.map(({ tag, prefix, suffix, ...how }) => {
    const source = sources.get(tag.toLowerCase());
    return source && `${prefix && /\S$/.test(prefix) ? `${prefix} ` : prefix}${style.cite({ ...source, ...how })}${suffix && /^[^\s,.;:]/.test(suffix) ? `, ${suffix}` : suffix}`;
  });
  const [before, between, after] = style.brackets;
  return parts.includes(undefined) ? 'Invalid source specified.' : `${before}${parts.join(between)}${after}`;
}

// ---- the list ----

const HANGING: ParagraphProps = { indentStart: 36, indentFirst: -36 };

// All sources of the document, or those of \m, or those in the language of \f.
export function bibliographyOf({ inOrder, switches }: Instruction, here: Here): string | Insertion[] | undefined {
  const style = styleOf(here.document.bibliography);
  if (!style) return undefined;
  const tags = inOrder.flatMap(([letter, tag]) => (letter === 'm' ? [tag.toLowerCase()] : [])), language = switches.get('f')?.toLowerCase();
  const chosen = [...sourcesOf(here, style)].filter(([tag, { source }]) => (!tags.length || tags.includes(tag)) && (!language || source.language?.toLowerCase() === language)).map(([, source]) => source);
  if (!chosen.length) return 'There are no sources in the current document.';

  const look: ParagraphProps = { style: styleFor(here, 'Bibliography', 'Bibliography') };
  if (style.numbered) {
    const table = numbered(chosen.map(({ source, number }) => [`[${number}] `, toInsertions(style.entry(source, style.who(source)))]), look, columnWidth(here.document, here.place.at.section));
    return [newMark(newParagraph(here.place.at.paragraph.props), here.place.at.paragraph.mark), insertion(table, {})];
  }
  const { compare } = new Intl.Collator(here.locale.language || 'en');
  const entries = chosen.map(({ source }) => ({ source, who: style.who(source) }))
    .sort((a, b) => compare(a.who || a.source.title || '', b.who || b.source.title || '') || compare(a.source.year || 'n.d.', b.source.year || 'n.d.') || compare(a.source.title ?? '', b.source.title ?? ''));
  return entries.flatMap(({ source, who }, i) => [
    ...toInsertions(style.entry(source, who && who === entries[i - 1]?.who ? style.sameAuthor ?? who : who)), { insert: '\n', paragraph: { ...look, ...HANGING } },
  ]);
}

// Word puts the numbers into a column of a table without lines.
function numbered(entries: readonly (readonly [number: string, text: readonly Insertion[]])[], look: ParagraphProps, width: number): Table {
  const margins = { top: 0.75, end: 0.75, bottom: 0.75, start: 0.75 }, column = 6 * Math.max(...entries.map(([number]) => number.length));
  const text = (items: readonly Insertion[]): RichText => ({ blocks: [paragraph(items.map(({ insert, props }) => run(insert as string, props)), look)] });
  return {
    type: 'table', block: true, columns: [column, width - column], props: { width: { percent: 1 }, cellSpacing: 0.75, cellMargins: margins },
    rows: entries.map(([number, entry]): TableRow => ({
      props: { cellSpacing: 0.75 },
      cells: [{ props: { width: { percent: 0.01 } }, content: text([insertion(number, {})]) }, { props: { width: 'auto' }, content: text(entry) }],
    })),
  };
}
