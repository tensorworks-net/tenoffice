// Text in metafiles. It comes with the place of every character, measured in a font we may not have, so the text is kept
// in pieces as long as possible, and cut where our font would get out of step with the original.
import { entryOf } from '../entries.ts';
import type { Font, Item, Matrix, Paint, Stroke, TextItem } from '../paint/scene.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { isItself } from '../fonts/substitutes.ts';
import { isSymbolFont, symbolFor } from '../fonts/symbols.ts';
import { rectPath } from '../paint/scene.ts';
import { bidiLevels, hasRightToLeft, visualOrder } from '../text/unicode/bidi.ts';

export interface TextLine {
  readonly text: string;
  readonly font: Font;
  readonly fill?: Paint;
  readonly stroke?: Stroke;
  readonly underline?: boolean;
  readonly strike?: boolean;
  readonly rtl?: boolean;                  // it is read from right to left. Which way its letters go depends on them
  readonly advances?: readonly number[];   // of every UTF-16 unit
  readonly scale?: number;                 // of the glyphs, sideways
  readonly spacing?: number;               // after every character, when there are no advances
  readonly down?: number;                  // of the font's size: how much lower it stands
}

// The distances from character to character as records give them: for each byte, or in pairs of across and up.
// `from` says at which byte a character begins.
export function characterSteps(given: readonly number[], inPairs: boolean, length: number, from?: readonly number[]): { advances: number[]; rises?: number[] } {
  const total = (first: number) => Array.from({ length }, (_, i) => {
    let sum = 0;
    for (let at = from ? from[i]! : i, end = from ? from[i + 1]! : i + 1; at < end; at++) sum += given[inPairs ? at * 2 + first : at] ?? 0;
    return sum;
  });
  const rises = inPairs ? total(1) : [];
  return { advances: total(0), ...(rises.some((rise) => rise) && { rises }) };
}

// Letters that join or change with their neighbors, or stand on top of them: only words of these may be cut apart.
const JOINED = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Tibetan}\p{Script=Myanmar}\p{Script=Khmer}\p{M}\u200d]/u;

const MOST_STRETCH = 0.25;                 // of letters, to make up for a font that is not the right one
const OUT_OF_STEP = 0.12;                  // of the font's size: how far a character may be from its place

// Symbol fonts that are missing are replaced by the characters that show the same.
export function shownText(fonts: Fonts, line: TextLine): TextLine {
  const { text, font, advances } = line, { family } = font, isKnown = isSymbolFont(family);
  if (!(isKnown || PRIVATE.test(text)) || isItself(family, fonts.resolve(family))) return line;
  const shown = Array.from(text, (character) => symbolFor(family, character).replace(PRIVATE, (code) => (isKnown ? ' ' : String.fromCharCode(code.charCodeAt(0) - 0xf000))));
  return {
    ...line,
    text: shown.join(''),
    font: { ...font, family: LIKE.find(([name]) => name.test(family))?.[1] ?? family, size: font.size * bracketSize(family, text) },
    down: entryOf(entryOf(LOWER, family.toLowerCase()), shown.join('')),
    // Some of them take two UTF-16 units, where the font's own took one.
    advances: advances && shown.flatMap((character, i) => (character.length > 1 ? [advances[i] ?? 0, 0] : [advances[i] ?? 0])),
  };
}
const PRIVATE = /[\uf020-\uf0ff]/;         // where symbol fonts have their characters; others have nothing there
// The fonts that these were made to go with.
const LIKE = [[/^(symbol|mt symbol|fences|mathematica\d)$/i, 'Times New Roman'], [/^mathematica\dmono$/i, 'Courier New']] as const;

// What stands lower in the fonts that we take instead: what goes over a letter has a baseline of its own in MT Extra, and
// the shaft of a long arrow is as high as its head in Symbol.
const LOWER: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  'mt extra': { '→': 0.2, '←': 0.2, '↔': 0.2, '⇀': 0.2, '↼': 0.2, '⏞': 0.75 },
  symbol: { '—': 0.07 },
};

// Large brackets are letters of fonts that are nothing like others: those of the old Equation Editor are half as large, in
// five sizes, a letter for each; Mathematica's are a sixth of what is said to be their height.
function bracketSize(family: string, text: string): number {
  if (/^mathematica[2-7]/i.test(family)) return 0.18;
  if (!/^fences$/i.test(family)) return 1;
  return /[a-t]/.test(text) ? [0.5, 0.6, 0.65, 0.8, 1][(text.charCodeAt(0) - 97) % 5]! : 0.5;
}

const median = (values: readonly number[]): number => values.toSorted((a, b) => a - b)[values.length >> 1] ?? 0;
const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

export function lineWidth(fonts: Fonts, { text, font, advances, scale = 1, spacing = 0 }: TextLine): number {
  return advances ? sum(advances) : fonts.width(text, font) * scale + spacing * text.length;
}

// Its parts that are at the same height, if characters rise above the ones before them.
export function* levels(line: TextLine, rises: readonly number[] | undefined): Generator<{ readonly line: TextLine; readonly x: number; readonly up: number }> {
  const { text, advances } = line;
  if (!rises || !advances) return yield { line, x: 0, up: 0 };
  for (let start = 0, x = 0, up = 0; start < text.length;) {
    let end = start + 1;
    while (end < text.length && !rises[end - 1]) end++;
    const part = advances.slice(start, end);
    yield { line: { ...line, text: text.slice(start, end), advances: part }, x, up };
    x += sum(part);
    up += rises[end - 1] ?? 0;
    start = end;
  }
}

// The line as items, from a place in its own units on, along the baseline. `frame` takes those units to points, and says
// how the text is turned and stretched.
export function placeText(fonts: Fonts, line: TextLine, frame: Matrix, x: number, y: number): Item[] {
  const [a, b, c, d, e, f] = frame, across = Math.hypot(a, b), down = Math.hypot(c, d);
  if (!across || !down) return [];
  y += (line.down ?? 0) * line.font.size;
  const scaled: TextLine = {
    ...line,
    font: { ...line.font, size: line.font.size * down },
    scale: ((line.scale ?? 1) * across) / down,
    advances: line.advances?.map((advance) => advance * across),
    spacing: line.spacing && line.spacing * across,
  };
  const turned = Math.abs(b) > 1e-6 * across || Math.abs(c) > 1e-6 * down || a < 0 || d < 0;
  if (!turned) return textItems(fonts, scaled, e + x * across, f + y * down);
  const items = textItems(fonts, scaled, x * across, y * down);
  return items.length ? [{ type: 'group', transform: [a / across, b / across, c / down, d / down, e, f], items }] : [];
}

function textItems(fonts: Fonts, line: TextLine, left: number, y: number): Item[] {
  const { font, fill, underline, strike } = line, items: Item[] = [];
  let x = left;
  for (const { start, end, rtl } of directions(line)) {
    const run = { ...line, text: line.text.slice(start, end), advances: line.advances?.slice(start, end) }, width = lineWidth(fonts, run);
    items.push(...runItems(fonts, run, rtl, width, x, y));
    x += width;
  }
  const width = x - left;
  if ((underline || strike) && width > 0) {
    const { underlinePosition, underlineThickness, strikePosition } = fonts.metrics(font);
    const rule = (below: number) => items.push({ type: 'path', path: rectPath({ x: left, y: y + below - underlineThickness / 2, width, height: underlineThickness }), fill });
    if (underline) rule(underlinePosition);
    if (strike) rule(-strikePosition);
  }
  return items;
}

// Its parts that go one way, in the order in which they stand from left to right.
function* directions({ text, rtl }: TextLine): Generator<{ readonly start: number; readonly end: number; readonly rtl: boolean }> {
  if (!rtl && !hasRightToLeft(text)) return yield { start: 0, end: text.length, rtl: false };
  const { levels } = bidiLevels(text, rtl ? 'rtl' : 'ltr');
  const starts = Array.from(levels.keys()).filter((at) => !at || levels[at] !== levels[at - 1]);
  for (const i of visualOrder(starts.map((at) => levels[at]!))) yield { start: starts[i]!, end: starts[i + 1] ?? text.length, rtl: (levels[starts[i]!]! & 1) === 1 };
}

function* runItems(fonts: Fonts, line: TextLine, rtl: boolean, width: number, left: number, y: number): Generator<Item> {
  const { text, font, fill, stroke, scale = 1, spacing } = line;
  const look = { type: 'text', y, font, fill, ...(stroke && { stroke }), ...(rtl && { rtl }), ...(Math.abs(scale - 1) > 0.01 && { scale }) } as const;
  if (!line.advances) {
    if (text.trim()) yield { ...look, x: left, text, width, ...(spacing && { spacing }) };
    return;
  }
  for (const piece of pieces(fonts, line, line.advances, rtl)) {
    if (piece.text.trim()) yield { ...look, ...piece, x: left + (rtl ? width - piece.x - piece.width : piece.x) };
  }
}

function* pieces(fonts: Fonts, { text, font, scale = 1 }: TextLine, advances: readonly number[], rtl: boolean): Generator<Pick<TextItem, 'x' | 'text' | 'width' | 'spacing'>> {
  const widths = new Map<string, number>();
  const characters = [...text], own: number[] = [], given: number[] = [];
  for (let i = 0, at = 0; i < characters.length; at += characters[i++]!.length) {
    const character = characters[i]!;
    let width = widths.get(character);
    if (width === undefined) widths.set(character, width = fonts.width(character, font) * scale);
    own.push(width);
    given.push(sum(advances.slice(at, at + character.length)));
  }
  if (!characters.length) return;
  given[given.length - 1] = own.at(-1)!;   // nothing follows it, and some writers put anything there

  // Our widths come to the given ones by stretching the letters, if our font is a little different, or by space between
  // them. It is what most of them have in common that counts: a single wide one is a gap in the text.
  const others = characters.slice(1).map((_, i) => i);
  const ratio = median(others.flatMap((i) => (own[i] ? [given[i]! / own[i]] : []))) || 1, space = median(others.map((i) => given[i]! - own[i]!));
  const error = (expected: (i: number) => number): number => sum(others.map((i) => Math.abs(given[i]! - expected(i))));
  const stretched = (i: number): number => own[i]! * ratio, spaced = (i: number): number => own[i]! + space;
  const spread = Math.abs(ratio - 1) > 0.02 && (Math.abs(ratio - 1) > MOST_STRETCH || error(spaced) < error(stretched));
  const expected = spread ? spaced : stretched;

  const joined = rtl || JOINED.test(text), limit = font.size * OUT_OF_STEP;
  let start = 0, x = 0;                    // of the piece
  let word = 0, wordX = 0, drift = 0, wordDrift = 0; // where the last word began, and how far off we were there
  let at = 0;
  // A gap after its last character is not a part of it.
  const piece = (end: number, endX: number) => ({ x, text: characters.slice(start, end).join(''), width: endX - given[end - 1]! + expected(end - 1) - x, ...(spread && { spacing: space }) });
  for (let i = 0; i < characters.length; i++) {
    if (i > start && Math.abs(drift) > limit && (!joined || word > start)) {
      const back = word > start;
      yield piece(back ? word : i, back ? wordX : at);
      drift = back ? drift - wordDrift : 0;
      start = back ? word : i;
      x = back ? wordX : at;
    }
    at += given[i]!;
    drift += given[i]! - expected(i);
    if (characters[i] === ' ') { word = i + 1; wordX = at; wordDrift = drift; }
  }
  yield piece(characters.length, at);
}
