// Finding and replacing: letters across runs and markers, whole words, regular expressions, formatting.
import { get, type Edit, type Op, type Path } from '../../document/op.ts';
import { entryOf } from '../../entries.ts';
import { equal } from '../../equal.ts';
import { applyDelta, offsetsAfter, patch, type Patch } from '../delta.ts';
import type { CharacterProps, ParagraphProps } from '../properties.ts';
import { locate, type RichText } from '../text.ts';
import type { TextContext } from './context.ts';
import { deletion } from './delete.ts';
import { allLetters, BLOCK, MARKER } from './letters.ts';
import { edited, insertion, newMark, newParagraph, newText, piecesIn, type Splice } from './pieces.ts';
import { keeping, selectOf, textOf, type TextRange, type TextSelection } from './selection.ts';
import { textsIn } from './walk.ts';
import { anyWordOf } from './words.ts';

export interface Query {
  readonly text?: string;                  // absent: whatever has the formatting
  readonly regex?: boolean;                // `text` is a regular expression. ^ and $ are the ends of a paragraph, \n is its mark
  readonly matchCase?: boolean;
  readonly wholeWords?: boolean;
  readonly anyWord?: boolean;              // `text` is some words, of which any is looked for, with accents or without
  readonly character?: CharacterProps;     // what has to be in force in all of it
  readonly paragraph?: ParagraphProps;
}
export interface Match extends TextRange {
  readonly groups: readonly (string | undefined)[]; // all of it, then the groups of a regular expression
  readonly named?: Readonly<Record<string, string>>;
}

// All matches in the texts of a document, or in the text or part of the document at a path. Throws a SyntaxError if the
// regular expression is none.
export function find<D>(document: D, query: Query, context: TextContext<D>, within: Path = []): Match[] {
  const pattern = patternOf(query);
  if (!pattern && !query.character && !query.paragraph) return [];
  const matches: Match[] = [];
  for (const { path, text } of textsIn(get(document, within), within)) {
    for (const match of pattern ? matchesIn(text, path, pattern) : formattedIn(document, text, path, query, context)) {
      if (!pattern || looksLike(document, text, match, query, context)) matches.push(match);
    }
  }
  return matches;
}

const QUOTES: Readonly<Record<string, string>> = { "'": "['‘’‚‛]", '"': '["“”„‟]' };

function patternOf({ text, regex, matchCase, wholeWords, anyWord }: Query): RegExp | undefined {
  if (!text) return undefined;
  if (anyWord) return new RegExp(anyWordOf(text) || '(?!)', 'gimu');
  const source = regex ? text : text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/['"]/g, (quote) => entryOf(QUOTES, quote)!);
  const letter = '[\\p{L}\\p{M}\\p{N}_]';
  return new RegExp(wholeWords ? `(?<!${letter})(?:${source})(?!${letter})` : source, matchCase ? 'gmu' : 'gimu');
}

function* matchesIn(text: RichText, path: Path, pattern: RegExp): Generator<Match> {
  const letters = allLetters(text);
  // Markers are not letters: they are left out, and `places` says where what is left was.
  const places = letters.includes(MARKER) ? offsetsWithoutMarkers(letters) : undefined;
  const plain = (places ? letters.replaceAll(MARKER, '') : letters).replace(/\n$/, ''); // the last mark cannot be taken out
  for (const match of plain.matchAll(pattern)) {
    if (!match[0] || match[0].includes(BLOCK)) continue;
    const from = match.index, last = from + match[0].length - 1;
    yield {
      path, from: places ? places[from]! : from, to: (places ? places[last]! : last) + 1,
      groups: [...match], ...(match.groups && { named: { ...match.groups } }),
    };
  }
}

function offsetsWithoutMarkers(letters: string): Uint32Array {
  const places = new Uint32Array(letters.length);
  let count = 0;
  for (let i = 0; i < letters.length; i++) if (letters[i] !== MARKER) places[count++] = i;
  return places;
}

// Stretches that have the formatting, each as long as it goes on within a paragraph.
function* formattedIn<D>(document: D, text: RichText, path: Path, query: Query, context: TextContext<D>): Generator<Match> {
  let open: { from: number; to: number; index: number; text: string } | undefined;
  for (const piece of piecesIn(text, 0, Infinity)) {
    const fits = piece.text !== undefined && pieceFits(document, path, piece, query, context);
    if (open && (!fits || piece.index !== open.index)) {
      yield { path, from: open.from, to: open.to, groups: [open.text] };
      open = undefined;
    }
    if (!fits) continue;
    if (open) open = { ...open, to: piece.offset + piece.length, text: open.text + piece.text };
    else open = { from: piece.offset, to: piece.offset + piece.length, index: piece.index, text: piece.text! };
  }
  if (open) yield { path, from: open.from, to: open.to, groups: [open.text] };
}

const includes = (props: object, wanted: object | undefined): boolean =>
  !wanted || Object.entries(wanted).every(([key, value]) => equal(entryOf(props as Record<string, unknown>, key), value));

function pieceFits<D>(document: D, path: Path, { paragraph, props }: { paragraph?: Parameters<TextContext<D>['paragraph']>[2]; props: CharacterProps }, query: Query, context: TextContext<D>): boolean {
  return paragraph !== undefined && includes(context.character(document, path, paragraph, props), query.character) && (!query.paragraph || includes(context.paragraph(document, path, paragraph), query.paragraph));
}

function looksLike<D>(document: D, text: RichText, { path, from, to }: Match, query: Query, context: TextContext<D>): boolean {
  if (!query.character && !query.paragraph) return true;
  for (const piece of piecesIn(text, from, to)) if ((piece.text !== undefined || piece.mark) && !pieceFits(document, path, piece, query, context)) return false;
  return true;
}

// ---- replacing ----

export interface Replacement {
  readonly text?: string;                  // absent: the text stays, and is only formatted. For a regular expression, $1, $<name> and $& are what it found
  readonly character?: Patch<CharacterProps>;
}

// `query` is what they were found with.
export function replace<S>(document: unknown, selection: S, matches: readonly Match[], query: Query, replacement: Replacement): Edit<S> {
  const texts = new Map<string, Match[]>();
  for (const match of matches) {
    const key = match.path.join('/'), list = texts.get(key);
    if (list) list.push(match);
    else texts.set(key, [match]);
  }
  // Texts inside of others first, for replacing before them moves them.
  const ops = [...texts.values()].sort(([a], [b]) => b!.path.length - a!.path.length).flatMap((list) => replaceIn(textOf(document, list[0]!.path), list, query, replacement));
  return keeping(document, selection, ops);
}

// Where paragraphs are joined, what one replacement does depends on those beside it. So they go in rounds, each with those
// that share no paragraph: if every one joins two, that leaves half of them for the next.
function replaceIn(text: RichText, all: readonly Match[], query: Query, replacement: Replacement): Op[] {
  const { path } = all[0]!, ops: Op[] = [];
  // What is marked as deleted stays what it was.
  let matches = all.filter(({ from, to }) => from === to || [...piecesIn(text, from, to)].some(({ props }) => !props.deleted));
  while (matches.length) {
    const now: Match[] = [], later: Match[] = [];
    let last = -1, joined = false; // the last paragraph of those that go now, and whether it is joined to another
    for (const match of matches) {
      const joins = match.groups[0]!.includes('\n'), { index } = locate(text, match.from);
      if (index < last || (index === last && (joins || joined))) later.push(match);
      else (now.push(match), last = locate(text, match.to).index, joined = joins);
    }
    matches = later;
    for (const op of edited(path, now.flatMap((match) => replaced(text, match, query, replacement)))) {
      ops.push(op);
      text = applyDelta(text, op.delta);
      const after = offsetsAfter(op.delta);
      matches = matches.map((match) => ({ ...match, from: after(match.from, 1), to: after(match.to, -1) }));
    }
  }
  return ops;
}

// Finds the next match after the selection, going round at the end.
export function findNext<D>(document: D, selection: TextSelection, query: Query, context: TextContext<D>, direction: -1 | 1 = 1): TextSelection | undefined {
  const matches = find(document, query, context);
  const { focus, anchor } = selection, key = focus.path.join('/');
  const from = Math.min(focus.offset, anchor.offset), to = Math.max(focus.offset, anchor.offset);
  const order = [...textsIn(document)].map(({ path }) => path.join('/')), here = order.indexOf(key), orders = new Map(order.map((path, i) => [path, i]));
  const isAfter = (match: Match): boolean => { const at = orders.get(match.path.join('/'))!; return at > here || (at === here && match.from >= to); };
  const isBefore = (match: Match): boolean => { const at = orders.get(match.path.join('/'))!; return at < here || (at === here && match.to <= from); };
  const next = direction > 0 ? matches.find(isAfter) ?? matches[0] : matches.findLast(isBefore) ?? matches.at(-1);
  return next && selectOf(next);
}

// Only what differs is written again: `color` for `colour` takes out one letter.
function replaced(text: RichText, match: Match, { regex }: Query, { text: template, character }: Replacement): Splice[] {
  const { from, to } = match, found = match.groups[0]!;
  if (template === undefined) return character ? [{ at: from, retain: to - from, props: character }] : [];
  const wanted = (regex ? expand(template, match) : template).replace(/\r\n?/g, '\n');
  const whole = to - from !== found.length || found.includes('\n') || character !== undefined; // there are markers in it, or paragraphs
  let head = 0, tail = 0;
  if (!whole) {
    while (head < found.length && head < wanted.length && found[head] === wanted[head]) head++;
    while (tail < found.length - head && tail < wanted.length - head && found.at(-1 - tail) === wanted.at(-1 - tail)) tail++;
    if (splitsPair(found, head) || splitsPair(wanted, head)) head--;
    if (splitsPair(found, found.length - tail) || splitsPair(wanted, wanted.length - tail)) tail--;
  }
  const start = from + head, end = to - tail, insert = wanted.slice(head, wanted.length - tail);
  const [first] = piecesIn(text, Math.min(start, Math.max(from, to - 1)), to), props = patch(newText(first?.props ?? {}), character);
  const items = insert.split('\n').flatMap((line, i) => [...(i ? [newMark(newParagraph(first?.paragraph?.props ?? {}))] : []), ...(line ? [insertion(line, props)] : [])]);
  return [...deletion(text, start, end, items.length > 0), ...(items.length ? [{ at: start, insert: items }] : [])];
}

// Whether a character of two code units would be cut there.
const splitsPair = (text: string, at: number): boolean => at > 0 && at < text.length && /[\ud800-\udbff]/.test(text[at - 1]!) && /[\udc00-\udfff]/.test(text[at]!);

const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', v: '\v', '\\': '\\' };
const expand = (template: string, { groups, named }: Match): string =>
  template.replace(/\$(?:\$|&|(\d{1,2})|<([^<>]*)>)|\\([ntv\\])/g, (whole, number?: string, name?: string, escape?: string) =>
    escape ? entryOf(ESCAPES, escape)! : whole === '$$' ? '$' : whole === '$&' ? groups[0]! : name !== undefined ? entryOf(named, name) ?? '' : groups[Number(number)] ?? '');
