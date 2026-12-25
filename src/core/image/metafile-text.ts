// Text in metafiles. It comes with the place of every character, measured in a font we may not have, so the text is kept
// in pieces as long as possible, and cut where our font would get out of step with the original.
import type { Font, Item, Paint, Stroke, TextItem } from '../paint/scene.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { rectPath } from '../paint/scene.ts';

export interface TextLine {
  readonly text: string;
  readonly font: Font;
  readonly fill?: Paint;
  readonly stroke?: Stroke;
  readonly underline?: boolean;
  readonly strike?: boolean;
  readonly advances?: readonly number[];   // of every UTF-16 unit
  readonly scale?: number;                 // of the glyphs, sideways
  readonly spacing?: number;               // after every character, when there are no advances
}

const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const LEFT_TO_RIGHT = /[\p{L}--[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]]/v;
// Letters that join or change with their neighbors, or stand on top of them: only words of these may be cut apart.
const JOINED = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Tibetan}\p{Script=Myanmar}\p{Script=Khmer}\p{M}\u200d]/u;

const OUT_OF_STEP = 0.12;                  // of the font's size: how far a character may be from its place

export const isRightToLeft = (text: string): boolean => RIGHT_TO_LEFT.test(text) && !LEFT_TO_RIGHT.test(text);

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

export function lineWidth(fonts: Fonts, { text, font, advances, scale = 1, spacing = 0 }: TextLine): number {
  return advances ? sum(advances) : fonts.width(text, font) * scale + spacing * text.length;
}

// The line as items, from its left edge on along its baseline.
export function textItems(fonts: Fonts, line: TextLine, left = 0, y = 0): Item[] {
  const { text, font, fill, stroke, scale, spacing, underline, strike } = line;
  const width = lineWidth(fonts, line), rtl = isRightToLeft(text);
  const items: Item[] = [];
  const look = { type: 'text', y, font, fill, ...(stroke && { stroke }), ...(rtl && { rtl }), ...(scale !== undefined && scale !== 1 && { scale }) } as const;
  const add = (item: Pick<TextItem, 'x' | 'text' | 'width' | 'spacing'>): void => {
    if (item.text.trim()) items.push({ ...look, ...item, x: left + item.x });
  };
  if (line.advances) for (const piece of pieces(fonts, line, line.advances)) add(rtl ? { ...piece, x: width - piece.x - piece.width } : piece);
  else add({ x: 0, text, width, ...(spacing && { spacing }) });

  if ((underline || strike) && width > 0) {
    const { underlinePosition, underlineThickness, strikePosition } = fonts.metrics(font);
    const rule = (below: number) => items.push({ type: 'path', path: rectPath({ x: left, y: y + below - underlineThickness / 2, width, height: underlineThickness }), fill });
    if (underline) rule(underlinePosition);
    if (strike) rule(-strikePosition);
  }
  return items;
}

function* pieces(fonts: Fonts, { text, font, scale = 1 }: TextLine, advances: readonly number[]): Generator<Pick<TextItem, 'x' | 'text' | 'width' | 'spacing'>> {
  const widths = new Map<string, number>();
  const characters = [...text], own: number[] = [], given: number[] = [];
  for (let i = 0, at = 0; i < characters.length; at += characters[i++]!.length) {
    const character = characters[i]!;
    let width = widths.get(character);
    if (width === undefined) widths.set(character, width = fonts.width(character, font) * scale);
    own.push(width);
    given.push(sum(advances.slice(at, at + character.length)));
  }

  // Our widths come to the given ones by stretching the letters, or by space between them: whichever explains it better.
  const ownWidth = sum(own), ratio = ownWidth ? sum(given) / ownWidth : 1, space = (sum(given) - ownWidth) / (characters.length || 1);
  const error = (expected: (i: number) => number): number => sum(given.map((width, i) => Math.abs(width - expected(i))));
  const stretched = (i: number): number => own[i]! * ratio, spaced = (i: number): number => own[i]! + space;
  const spread = Math.abs(ratio - 1) > 0.02 && error(spaced) < error(stretched);
  const expected = spread ? spaced : stretched;

  const joined = JOINED.test(text), limit = font.size * OUT_OF_STEP;
  let start = 0, x = 0;                    // of the piece
  let word = 0, wordX = 0, drift = 0, wordDrift = 0; // where the last word began, and how far off we were there
  let at = 0;
  const piece = (end: number, endX: number) => ({ x, text: characters.slice(start, end).join(''), width: endX - x, ...(spread && { spacing: space }) });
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
  if (start < characters.length) yield piece(characters.length, at);
}
