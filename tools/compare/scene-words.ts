// The words of our pages as the scenes have them, to see whether they can be found in the PDF made of those.
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { transformRect } from '../../src/core/paint/bounds.ts';
import type { Context } from '../../src/core/paint/canvas.ts';
import { cssFont } from '../../src/core/paint/canvas/text.ts';
import { IDENTITY, type Matrix, multiply, type Page, type Scene, type TextItem } from '../../src/core/paint/scene.ts';
import type { Word } from './words.ts';

// Measures as `pdftotext` does: a box is as high as the font says it is.
export interface Measure {
  readonly fonts: Pick<Fonts, 'resolve'>;
  readonly context: Context;               // of any canvas
}

// Without those that reach over the edge of the page, of which `pdftotext` has only some letters or nothing.
export function wordsOf(pages: readonly Page[], measure: Measure): Word[] {
  return pages.flatMap(({ scene, width, height }, page) => joined(pieces(scene, IDENTITY, measure))
    .filter(({ x, y, right, bottom }) => x >= -EDGE && right <= width + EDGE && bottom > 0 && y < height)
    .map((word) => ({ ...word, page })));
}
const EDGE = 1;

// A stretch of text without a space in it, which may be only a part of a word.
interface Piece extends Omit<Word, 'page'> {
  readonly size: number;
  readonly upright: boolean;
}

function* pieces(scene: Scene, matrix: Matrix, measure: Measure): Generator<Piece> {
  for (const item of scene) {
    if (item.type === 'group') yield* pieces(item.items, item.transform ? multiply(matrix, item.transform) : matrix, measure);
    else if (item.type === 'text') yield* piecesOf(item, matrix, measure);
  }
}

function* piecesOf(item: TextItem, matrix: Matrix, { fonts, context }: Measure): Generator<Piece> {
  const { text, x, y, width, font, rtl, scale = 1, spacing = 0, wordSpacing = 0 } = item;
  context.font = cssFont(font, fonts);
  context.direction = rtl ? 'rtl' : 'ltr';
  // What a canvas calls the height of a font is what LibreOffice writes into its PDFs.
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = context.measureText('');
  const advance = (length: number) => {
    const start = text.slice(0, length);
    return length && context.measureText(start).width * scale + spacing * length + wordSpacing * (start.split(' ').length - 1);
  };
  const natural = advance(text.length) || 1;
  for (const { 0: word, index } of text.matchAll(/[^\s\u00a0\u200b]+/g)) {
    let from = (advance(index) / natural) * width, to = (advance(index + word.length) / natural) * width;
    if (rtl) [from, to] = [width - to, width - from];
    const box = transformRect(matrix, { x: x + from, y: y - ascent, width: to - from, height: ascent + descent });
    yield { text: word, x: box.x, y: box.y, right: box.x + box.width, bottom: box.y + box.height, size: ascent + descent, upright: matrix[1] === 0 };
  }
}

// A word whose letters differ in formatting comes in several pieces.
function joined(pieces: Iterable<Piece>): Omit<Word, 'page'>[] {
  const words: Omit<Word, 'page'>[] = [];
  let last: Piece | undefined;
  for (const piece of pieces) {
    if (last && last.upright && piece.upright && Math.abs(last.bottom - piece.bottom) < 0.3 * last.size) {
      const near = 0.08 * last.size;
      const after = Math.abs(piece.x - last.right) < near, before = Math.abs(last.x - piece.right) < near;
      if (after || before) {
        last = { ...last, text: last.text + piece.text, x: Math.min(last.x, piece.x), right: Math.max(last.right, piece.right), y: Math.min(last.y, piece.y), bottom: Math.max(last.bottom, piece.bottom) };
        words[words.length - 1] = last;
        continue;
      }
    }
    words.push(piece);
    last = piece;
  }
  return words;
}
