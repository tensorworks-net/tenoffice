// Brings the fields of a document up to date, as F9 does in Word. In rounds, for some depend on others: first those that
// stand for themselves, and count; then those that repeat text; then contents, which need the pages of all that; and page
// numbers last, for contents take pages of their own.
import type { Op, Path } from '../../core/document/op.ts';
import { applyAll } from '../../core/document/op.ts';
import { equal } from '../../core/equal.ts';
import { applyDelta, sliceText, toDelta } from '../../core/text/delta.ts';
import { edited, insertion, newText, type Insertion, type Splice } from '../../core/text/edit/pieces.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { RichText } from '../../core/text/text.ts';
import type { BookmarkEnd, BookmarkStart, WordDocument } from '../model.ts';
import { BUILT_IN_STYLES } from '../built-in.ts';
import { Memory, type FieldFacts, type Here, type Pagination } from './context.ts';
import { evaluate, textOf, type Result } from './evaluate.ts';
import { parseInstruction } from './instruction.ts';
import type { Locale } from './pictures.ts';
import { surveyOf, textBetween, type FieldPlace } from './survey.ts';

export interface UpdateOptions extends FieldFacts {
  // Lays a document out, for the fields that say something of pages; without it they stay as they are. Called up to three
  // times, with what the fields before have changed: `paginate` of word/layout does it.
  readonly paginate?: (document: WordDocument) => Pagination;
  readonly which?: (place: FieldPlace) => boolean; // default: all but those that are locked
}

export interface Updated {
  readonly document: WordDocument;
  readonly ops: readonly Op[];             // that lead to it
}

const REPEATING = new Set(['REF', 'NOTEREF', 'STYLEREF', '=', 'IF', 'COMPARE', 'QUOTE']), CONTENTS = new Set(['TOC']);
const PAGED = new Set(['PAGE', 'NUMPAGES', 'SECTIONPAGES', 'PAGEREF', 'INDEX', 'TOA', 'DOCPROPERTY']);
const ROUNDS = 4;

// By the names of the field and of those in its code. A name that is none is that of a bookmark.
function roundOf(instruction: string, document: WordDocument): number {
  const { bookmarks } = surveyOf(document);
  const rounds = [...instruction.matchAll(/(?:^|\x13)\s*(=|[^\s\\"\x13-\x15]+)/g)].map(([, name = '']) => {
    const key = name.toUpperCase();
    return PAGED.has(key) ? 3 : CONTENTS.has(key) ? 2 : REPEATING.has(key) || bookmarks.has(name.toLowerCase()) ? 1 : 0;
  });
  return Math.max(0, ...rounds);
}

export function updateFields(document: WordDocument, options: UpdateOptions = {}): Updated {
  const { paginate, which = ({ field }) => !field.locked } = options, asked = new Map<string, string | undefined>();
  const chosen = (place: FieldPlace): boolean => which(place) || (!!place.within && chosen(place.within));
  // Nobody is asked the same thing again in every round.
  const ask: FieldFacts['ask'] = options.ask && ((prompt, suggested) => {
    if (!asked.has(prompt)) asked.set(prompt, options.ask!(prompt, suggested));
    return asked.get(prompt);
  });
  const facts: FieldFacts = { ...options, ...(ask && { ask }) }, ops: Op[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    // An index is made twice: the second time knows the pages behind it as they are with the index in place.
    const now = new Set(surveyOf(document).fields.filter((place) => chosen(place) && (roundOf(place.field.instruction, document) === round || (round === 2 && isContents(place.field.instruction)))));
    if (!now.size) continue;
    const pagination = round >= 2 ? paginate?.(document) : undefined;
    const done = updateRound(document, facts, pagination, now);
    document = applyAll(document, done);
    ops.push(...done);
  }
  return { document, ops };
}

// All fields are looked at, for some count, but only those of this round change.
function updateRound(document: WordDocument, facts: FieldFacts, pagination: Pagination | undefined, wanted: ReadonlySet<FieldPlace>): Op[] {
  const survey = surveyOf(document), memory = new Memory(), replaced = new Set<FieldPlace>(), texts = new Map<string, { readonly path: Path; readonly splices: Splice[] }>(), first: Op[] = [];
  const splicesOf = (path: Path): Splice[] => {
    const key = JSON.stringify(path);
    let found = texts.get(key);
    if (!found) texts.set(key, (found = { path, splices: [] }));
    return found.splices;
  };
  for (const place of survey.fields) {
    const { field, start, end, at } = place, now = wanted.has(place);
    const here: Here = { document, survey, facts, pagination, place, memory, depth: 0, locale: localeOf(document, place.props) };
    if (!now && isContents(field.instruction)) continue; // costs much and nothing depends on it
    const result = evaluate(field.instruction, here);
    if (result === undefined) continue;
    memory.results.set(field, textOf(result)!);
    if (!now || replaced.has(place.within!)) {
      if (replaced.has(place.within!)) replaced.add(place);
      continue;
    }
    replaced.add(place);
    if (field.dirty && (pagination || !isContents(field.instruction))) first.push({ path: [...at.path, start, 'dirty'], set: undefined });
    if (isSame(place, result)) continue;
    const insert = typeof result === 'string' ? [insertion(result, { ...lookOf(place), ...errorLook(result, field.instruction) })] : result;
    splicesOf(at.path).push({ at: start + 1, delete: end - start - 1 }, { at: start + 1, insert: insert.filter((item) => item.insert !== '') });
  }
  for (const { name, at, from, to } of memory.marks) {
    const markers: readonly [number, BookmarkStart | BookmarkEnd][] = [[from, { type: 'bookmarkStart', id: name, name }], [to, { type: 'bookmarkEnd', id: name }]];
    for (const [offset, embed] of markers) splicesOf(at.path).push({ at: offset, insert: [insertion(embed, {})] });
  }
  for (const id of memory.styles) {
    const style = BUILT_IN_STYLES[id];
    if (style && !document.styles[id]) first.push({ path: ['styles', id], set: style });
  }
  // From the inside out: an object in a text stays where it is while what is in it changes, but not the other way around.
  const inside = [...texts.values()].sort((a, b) => b.path.length - a.path.length);
  return [...first, ...memory.changes, ...inside.flatMap(({ path, splices }) => edited(path, splices))];
}

const isContents = (instruction: string): boolean => ['TOC', 'INDEX', 'TOA'].includes(parseInstruction(instruction).name);

function isSame({ at: { text }, start, end }: FieldPlace, result: Result): boolean {
  if (typeof result === 'string') return textBetween(text, start + 1, end) === result;
  return equal(toDelta(sliceText(text, start + 1, end)), toDelta(applyDelta(NOTHING, result))); // for a text joins what looks the same
}
const NOTHING: RichText = { blocks: [{ type: 'paragraph', props: {}, content: [], open: true }] };

// What went wrong is said in bold.
const errorLook = (text: string, instruction: string): CharacterProps | undefined =>
  (text.startsWith('Error! ') ? { bold: true, boldComplex: true } : text.startsWith('!') && parseInstruction(instruction).name === '=' ? { bold: true } : undefined);

// The new result looks like the old one. By \* CHARFORMAT, and if there was none or an error, like the field itself.
function lookOf({ field, props, at: { text }, start, end }: FieldPlace): CharacterProps {
  const own = parseInstruction(field.instruction).formats.some((format) => format.toUpperCase() === 'CHARFORMAT');
  const old = own ? undefined : toDelta(sliceText(text, start + 1, end)).find((item): item is Insertion => 'insert' in item && typeof item.insert === 'string' && item.insert !== '\n');
  return newText(old && !errorLook(old.insert as string, field.instruction) ? old.props ?? {} : props);
}

function localeOf({ settings, defaults }: WordDocument, props: CharacterProps): Locale {
  const language = props.language ?? defaults.character.language ?? 'en-US', decimal = settings.decimalSymbol || '.';
  let group: string | undefined;
  try {
    const parts = new Intl.NumberFormat(language).formatToParts(12345.6);
    if (parts.find(({ type }) => type === 'decimal')?.value === decimal) group = parts.find(({ type }) => type === 'group')?.value;
  } catch { /* a language that is none */ }
  return { language, decimal, group: group ?? (decimal === ',' ? '.' : ',') };
}
