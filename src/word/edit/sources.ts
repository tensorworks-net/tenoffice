// The sources that a document cites, the citations of them, and the list of them all. What these say is worked out by
// word/fields in the style of the document, and is put right wherever it stands whenever a source or the style is another.
import { chain, get, type Op, type Path } from '../../core/document/op.ts';
import { thereIs } from '../../core/error.ts';
import type { TextEdit, TextSelection } from '../../core/text/edit/index.ts';
import { bibliography, citation, citationCode, type Cited } from '../content.ts';
import { wantedBy } from '../fields/bibliography/index.ts';
import { leadOf } from '../fields/bibliography/parts.ts';
import { parseInstruction } from '../fields/instruction.ts';
import { surveyOf } from '../fields/survey.ts';
import type { UpdateOptions } from '../fields/update.ts';
import type { Bibliography, FieldStart, Person, Source, WordDocument } from '../model.ts';
import { builtInStyle } from './context.ts';
import { citationFieldAt } from './field-at.ts';
import { refreshFields, setInstruction } from './fields.ts';
import { putInLine } from './put.ts';
import { insertFragment } from './whole.ts';

export type { Cited } from '../content.ts';
export { sourceName } from '../fields/bibliography/index.ts';

const USUAL = 'APA', LIST = ['bibliography', 'sources'] as const;
const sourcesOf = ({ bibliography }: WordDocument): readonly Source[] => bibliography?.sources ?? [];
const indexOf = (document: WordDocument, tag: string): number => sourcesOf(document).findIndex((source) => source.tag.toLowerCase() === tag.toLowerCase());
// All citations and lists: those of numbers count, and another by the same people changes what is said of the first.
const SAYS_SOURCES = /^\s*(?:CITATION|BIBLIOGRAPHY)\b/i;
const refreshed = (facts?: UpdateOptions) => (document: WordDocument, selection: TextSelection): TextEdit =>
  refreshFields(document, selection, { ...facts, which: ({ field }) => SAYS_SOURCES.test(field.instruction) && !field.locked }, 'document');

const changed = (document: WordDocument, selection: TextSelection, ops: readonly Op[], facts?: UpdateOptions): TextEdit => chain(document, selection, () => ({ ops, selection }), refreshed(facts));

// ---- the sources ----

export const addSource = (document: WordDocument, selection: TextSelection, source: Source, facts?: UpdateOptions): TextEdit =>
  changed(document, selection, added(document, source), facts);
const added = (document: WordDocument, source: Source): Op[] =>
  (document.bibliography ? [{ path: LIST, at: sourcesOf(document).length, remove: 0, insert: [source] }] : [{ path: ['bibliography'], set: { style: USUAL, sources: [source] } satisfies Bibliography }]);

// It keeps its tag, by which it is cited.
export function changeSource(document: WordDocument, selection: TextSelection, tag: string, source: Omit<Source, 'tag'>, facts?: UpdateOptions): TextEdit {
  const at = indexOf(document, tag), old = thereIs(sourcesOf(document)[at], `source ${tag}`);
  return changed(document, selection, [{ path: LIST, at, remove: 1, insert: [{ ...source, tag: old.tag }] }], facts);
}

// Citations of it stay, and say that there is no such source: `citedIn` tells whether there are any.
export function removeSource(document: WordDocument, selection: TextSelection, tag: string, facts?: UpdateOptions): TextEdit {
  const at = indexOf(document, tag);
  thereIs(sourcesOf(document)[at], `source ${tag}`);
  return changed(document, selection, [{ path: LIST, at, remove: 1, insert: [] }], facts);
}

export const setCitationStyle = (document: WordDocument, selection: TextSelection, style: Bibliography['style'], facts?: UpdateOptions): TextEdit =>
  changed(document, selection, [document.bibliography ? { path: ['bibliography', 'style'], set: style } : { path: ['bibliography'], set: { style, sources: [] } satisfies Bibliography }], facts);

// The tags, in small letters, of all that the text cites.
export const citedIn = (document: WordDocument): ReadonlySet<string> =>
  new Set(surveyOf(document).fields.flatMap(({ field: { instruction } }) => (/^\s*CITATION\b/i.test(instruction) ? wantedBy(parseInstruction(instruction)).map(({ tag }) => tag.toLowerCase()) : [])));

// What Word would call a source: 'Kra06', and 'Kra061' if there is one of that name.
export function tagFor(document: WordDocument, source: Omit<Source, 'tag'>): string {
  const { people } = leadOf({ ...source, tag: '' }), first = typeof people === 'string' ? people : people?.[0]?.last || people?.[0]?.first;
  const letters = (first || source.title || source.internetSiteTitle || 'Source').replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 3) || 'Src', name = letters + (/\d\d(?!\d)/.exec(source.year ?? '')?.[0] ?? '');
  for (let number = 0; ; number++) if (indexOf(document, number ? `${name}${number}` : name) < 0) return number ? `${name}${number}` : name;
}

// ---- people, as they are written into a field ----

// 'Kramer, James D; Jackey Chen', or one on each line.
export const peopleIn = (text: string): Person[] => text.split(/[;\n]/).flatMap((name) => {
  const [last = '', given] = name.split(/,(.*)/s).map((part) => part.trim()), words = (given ?? last).split(/\s+/).filter(Boolean);
  if (!words.length && !last) return [];
  const family = given === undefined ? words.pop() : last, [first, ...middle] = words;
  return [{ ...(family && { last: family }), ...(first && { first }), ...(middle.length && { middle: middle.join(' ') }) }];
});
export const peopleText = (people: readonly Person[] | string | undefined): string =>
  (typeof people === 'string' ? people : (people ?? []).map(({ last, first, middle }) => [last, [first, middle].filter(Boolean).join(' ')].filter(Boolean).join(', ')).join('; '));

// ---- citations ----

export interface CitationAt {
  readonly path: Path;                     // of the start of the field
  readonly sources: readonly Cited[];
}

// The citation that a selection is in, and what it says of each source.
export function citationAt(document: WordDocument, selection: TextSelection): CitationAt | undefined {
  const at = citationFieldAt(document, selection);
  return at && {
    path: at.path,
    sources: wantedBy(parseInstruction(at.field.instruction)).map(({ tag, prefix, suffix, pages, volume, without }) => ({
      tag, ...(pages !== undefined && { pages }), ...(volume !== undefined && { volume }), ...(prefix && { before: prefix }), ...(suffix && { after: suffix }), ...(without.size && { without: [...without] }),
    })),
  };
}

// Cites sources that the document has, by their tags. In a citation they are added to the ones there.
export function insertCitation(document: WordDocument, selection: TextSelection, sources: readonly (string | Cited)[], facts?: UpdateOptions): TextEdit {
  const at = citationAt(document, selection), all = sources.map((source) => (typeof source === 'string' ? { tag: source } : source));
  for (const { tag } of all) thereIs(sourcesOf(document)[indexOf(document, tag)], `source ${tag}`);
  if (!all.length) return { ops: [], selection };
  if (at) return setCitation(document, selection, at.path, [...at.sources, ...all], facts);
  return chain(document, selection,
    (document, selection) => putInLine(document, selection, (props) => citation(...all).map((inline) => ({ ...inline, props }))),
    refreshed(facts));
}

// The same with a source that the document does not have yet.
export const citeNew = (document: WordDocument, selection: TextSelection, source: Source, facts?: UpdateOptions): TextEdit =>
  chain(document, selection, () => ({ ops: added(document, source), selection }), (document, selection) => insertCitation(document, selection, [source.tag], facts));

export const setCitation = (document: WordDocument, selection: TextSelection, path: Path, sources: readonly Cited[], facts?: UpdateOptions): TextEdit =>
  chain(document, selection,
    (document, selection) => {
      const field = get(document, path) as FieldStart | undefined, language = field && parseInstruction(field.instruction).switches.get('l');
      return setInstruction(document, selection, path, citationCode(sources, language));
    },
    refreshed(facts));

// ---- the list ----

// All sources, in a control as Word has it, from a paragraph of its own on. `title`: above it. '': none.
export function insertBibliography(document: WordDocument, selection: TextSelection, { title = 'References', facts }: { readonly title?: string; readonly facts?: UpdateOptions } = {}): TextEdit {
  const heading = title ? builtInStyle(document, 'Heading1') : undefined;
  return chain(document, selection,
    () => ({ ops: heading?.ops ?? [], selection }),
    (document, selection) => insertFragment(document, selection, { blocks: bibliography({ title }).map((block) => ('props' in block && (block.props as { style?: string }).style === 'Heading1' ? { ...block, props: { style: heading!.id } } : block)) }),
    refreshed(facts));
}
