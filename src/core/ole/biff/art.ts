// The shapes of a sheet or a chart. All are in one piece of Office Art, which is cut up into MsoDrawing records so that
// behind a shape comes what else is said of it, such as its text (TxO). Which belongs to which is said only by the place:
// the part of the shape that stands for them ends where the record did.
import type { Shape, TextBody } from '../../drawing/model.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { isParagraph, type RichText } from '../../text/text.ts';
import { CLIENT_TEXT, readShapes, type ArtShape } from '../art/index.ts';
import { concat } from '../records.ts';
import { Reader } from './bytes.ts';
import { RECORD, type Records } from './records.ts';
import { readCharacters, readRuns, textWithFonts } from './text.ts';

export interface ObjectText { readonly text: RichText | undefined; readonly body: TextBody; readonly formula?: string }
type FontOf = (index: number) => CharacterProps | undefined;

export class ArtRecords {
  readonly #pieces: Uint8Array[] = [];
  readonly #texts = new Map<number, ObjectText>();             // by where in the drawing they are
  #length = 0;                                                 // of the drawing so far
  #wanted = 0;                                                 // as it says in the beginning

  get length(): number { return this.#length; }
  get isWhole(): boolean { return this.#length >= this.#wanted; }

  // Takes the record if it is a piece of the drawing.
  read({ type, data, at, end }: Records): boolean {
    if (type !== RECORD.MsoDrawing && (type !== RECORD.Continue || !this.#length || this.isWhole)) return false;
    const piece = data.subarray(at, end);
    if (!this.#length && piece.length >= 8) this.#wanted = 8 + new DataView(piece.buffer, piece.byteOffset).getUint32(4, true);
    this.#pieces.push(piece);
    this.#length += piece.length;
    return true;
  }

  // `records` is on a TxO. The text is in Continue records of its own, and the fonts in others. `formula` reads what it is
  // linked to.
  readText(records: Records, font: FontOf, formulaOf?: (reader: Reader) => string | undefined): void {
    const reader = new Reader(records.data, records.at, records.end), flags = reader.u16(), turn = reader.u16();
    const length = reader.skip(6).u16(), runBytes = reader.u16(), size = reader.left >= 4 ? reader.skip(2).u16() : 0;
    const formula = size ? formulaOf?.(reader.sub(Math.min(size, reader.left))) : undefined;
    const pieces: Uint8Array[] = [], at = this.#length;
    let text = '', left = length;
    while (left > 0 && records.following === RECORD.Continue) {
      records.move();
      const piece = new Reader(records.data, records.at, records.end), wide = piece.u8();
      const count = Math.min(left, wide & 1 ? piece.left >> 1 : piece.left);
      text += readCharacters(piece, count, wide);
      left -= count;
    }
    for (let bytes = 0; length > 0 && bytes < runBytes && records.following === RECORD.Continue; bytes += records.end - records.at) {
      records.move();
      pieces.push(records.data.subarray(records.at, records.end));
    }
    const runs = new Reader(concat(pieces)), found: (readonly [number, number])[] = [];
    while (runs.left >= 8) {
      found.push(...readRuns(runs, 1));
      runs.skip(4);
    }
    this.#texts.set(at, {
      text: text ? alignedText(text, found, font, HORIZONTAL[(flags >> 1) & 7]) : undefined, body: bodyOf(flags, turn), ...(formula && { formula }),
    });
  }

  shapes(warn?: Parameters<typeof readShapes>[1]): ReturnType<typeof readShapes> { return readShapes(concat(this.#pieces), warn); }
  textOf(shape: ArtShape): ObjectText | undefined { return this.#texts.get(endOf(shape, CLIENT_TEXT)); }
}

// Where the record of a shape that stands for one of BIFF ends.
export function endOf({ host }: ArtShape, type: number): number {
  const record = host.find((one) => one.type === type);
  return record ? record.at + 8 + record.data.length : -1;
}

// ---- text ----

export const HORIZONTAL = [undefined, 'left', 'center', 'right', 'justify', undefined, undefined, 'distribute'] as const;
export const VERTICAL = [undefined, 'top', 'center', 'bottom', 'justify', undefined, undefined, 'distribute'] as const;
export const TURNS = [undefined, 'stacked', 'rotated270', 'rotated90'] as const;

export function bodyOf(flags: number, turn: number): TextBody {
  const anchor = VERTICAL[(flags >> 4) & 7], direction = TURNS[turn & 3];
  return { ...(anchor && { anchor }), ...(direction && { direction }) };
}

export function alignedText(text: string, runs: readonly (readonly [at: number, font: number])[], font: FontOf, align?: (typeof HORIZONTAL)[number]): RichText {
  const rich = textWithFonts(text, runs, font);
  return align && align !== 'left'
    ? { blocks: rich.blocks.map((block) => (isParagraph(block) ? { ...block, props: { ...block.props, align } } : block)) }
    : rich;
}

export const withText = (drawing: Shape, { text, body, formula }: ObjectText): Shape =>
  ({ ...drawing, ...(text && { text }), body: { ...drawing.body, ...body }, ...(formula && { formula }) });
