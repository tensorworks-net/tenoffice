// The drawings of a sheet. All shapes are in one piece of Office Art, which is cut up into MsoDrawing records so that
// behind a shape comes what it is for Excel (Obj) and its text (TxO); a chart is a stream of records of its own there.
// Which belongs to which is said only by the place: the part of the shape that stands for them ends where the record did.
import type { Chart, ChartShape } from '../../../core/chart/model.ts';
import type { Color } from '../../../core/color.ts';
import { INDEXED_COLORS } from '../../../core/color-names.ts';
import type { Drawing, Shape, TextBody } from '../../../core/drawing/model.ts';
import {
  allShapes, ArtPictures, CLIENT_ANCHOR, CLIENT_DATA, CLIENT_TEXT, readDrawings, readShapes, type ArtShape,
  type Box,
} from '../../../core/ole/art/index.ts';
import { concat } from '../../../core/ole/records.ts';
import { findStorage, type CfbStorage } from '../../../core/package/cfb.ts';
import type { CharacterProps } from '../../../core/text/properties.ts';
import { isParagraph, plainText, type RichText } from '../../../core/text/text.ts';
import type { CellComment, SheetAnchor, SheetDrawing } from '../../model.ts';
import { cellName } from '../../refs.ts';
import { richOf } from '../../xlsx/strings.ts';
import { Reader } from '../../../core/ole/biff/bytes.ts';
import { readEmbedded } from '../embedded.ts';
import { readHyperlink } from '../hyperlink.ts';
import { CHART, isBof, RECORD, type Records } from '../../../core/ole/biff/records.ts';
import { readCharacters, readRuns, textWithFonts } from '../../../core/ole/biff/text.ts';
import { attempt, type Context } from './context.ts';
import type { SheetAxes } from './axes.ts';
import { KIND, readObject, readObjectFormula, type ReadFormula, type SheetObject } from './objects.ts';

// What the drawings of all sheets need.
export interface DrawingNeeds {
  readonly pictures: ArtPictures;
  readonly palette: readonly string[] | undefined;
  readonly font: (index: number) => CharacterProps;
  readonly storage: CfbStorage | undefined;
  readonly code: (id: number) => string | undefined;           // of a number format
}

export interface ObjectText { readonly text: RichText | undefined; readonly body: TextBody; readonly formula?: string }
interface Note {
  readonly row: number;
  readonly column: number;
  readonly visible: boolean;
  readonly object: number;
  readonly author: string
}

// Where Excel's colors of the window are in the palette.
const WINDOW_COLORS: Readonly<Record<number, string>> = {
  64: '000000', 65: 'FFFFFF', 77: '000000', 78: 'FFFFFF', 79: '000000', 80: 'FFFFE1', 81: '000000',
};
export const artColor = (palette: readonly string[] | undefined) => (index: number): Color | undefined => {
  const rgb = palette?.[index] ?? INDEXED_COLORS[index] ?? WINDOW_COLORS[index];
  return rgb === undefined ? undefined : { rgb };
};

export class DrawingReader {
  readonly #context: Context;
  readonly #needs: DrawingNeeds;
  readonly #formula: ReadFormula;
  readonly #readChart: (records: Records) => Chart | undefined;
  readonly #pieces: Uint8Array[] = [];
  readonly #objects = new Map<number, SheetObject>();          // by where in the drawing they are
  readonly #texts = new Map<number, ObjectText>();
  readonly #charts = new Map<number, Chart>();
  readonly #notes: Note[] = [];
  #length = 0;                                                 // of the drawing so far
  #wanted = 0;                                                 // as it says in the beginning

  constructor(context: Context, needs: DrawingNeeds, formula: ReadFormula, readChart: (records: Records) => Chart | undefined) {
    this.#context = context;
    this.#needs = needs;
    this.#formula = formula;
    this.#readChart = readChart;
  }

  // Takes the record if it is one of a drawing or note.
  read(records: Records, where?: string): boolean {
    const { type, number } = records;
    const attempted = (act: () => void): boolean => {
      attempt(this.#context, `Record 0x${number.toString(16)} is damaged`, where, act);
      return true;
    };
    if (type === RECORD.MsoDrawing) return this.#add(records);
    if (type === RECORD.Continue) return this.#length > 0 && this.#length < this.#wanted ? this.#add(records) : false;
    if (this.#context.biff !== 8) return false;
    if (type === RECORD.Note) return attempted(() => this.#note(new Reader(records.data, records.at, records.end)));
    if (type === RECORD.TxO) return attempted(() => this.#text(records));
    if (type !== RECORD.Obj) return false;
    return attempted(() => {
      const isList = this.#length >= this.#wanted;
      const object = readObject(isList ? records.reader() : new Reader(records.data, records.at, records.end), this.#formula);
      this.#objects.set(this.#length, object);
      if (object.kind !== KIND.chart || !isBof(records.following)) return;
      records.move();
      const chart = records.view.getUint16(records.at + 2, true) === CHART ? this.#readChart(records) : void records.leave();
      if (chart) this.#charts.set(this.#length, chart);
    });
  }

  #add({ data, at, end }: Records): boolean {
    const piece = data.subarray(at, end);
    if (!this.#length && piece.length >= 8) this.#wanted = 8 + new DataView(piece.buffer, piece.byteOffset).getUint32(4, true);
    this.#pieces.push(piece);
    this.#length += piece.length;
    return true;
  }

  #note(reader: Reader): void {
    const row = reader.u16(), column = reader.u16(), flags = reader.u16(), object = reader.u16();
    this.#notes.push({
      row, column, visible: (flags & 2) !== 0, object, author: reader.left > 2 ? this.#context.text.long(reader) : '',
    });
  }

  // The text is in Continue records of its own, and the fonts in others.
  #text(records: Records): void {
    const reader = new Reader(records.data, records.at, records.end), flags = reader.u16(), turn = reader.u16();
    const length = reader.skip(6).u16(), runBytes = reader.u16(), size = reader.left >= 4 ? reader.skip(2).u16() : 0;
    const formula = size ? readObjectFormula(reader.sub(Math.min(size, reader.left)), this.#formula) : undefined;
    const pieces: Uint8Array[] = [], at = this.#length;
    let text = '', left = length;
    while (left > 0 && records.following === RECORD.Continue) {
      records.move();
      const piece = new Reader(records.data, records.at, records.end), wide = piece.u8();
      const count = Math.min(left, wide & 1 ? piece.left >> 1 : piece.left);
      text += readCharacters(piece, count, wide);
      left -= count;
    }
    for (let bytes = 0; length > 0 && bytes < runBytes
      && records.following === RECORD.Continue; bytes += records.end - records.at) {
      records.move();
      pieces.push(records.data.subarray(records.at, records.end));
    }
    const runs = new Reader(concat(pieces)), found: (readonly [number, number])[] = [];
    while (runs.left >= 8) {
      found.push(...readRuns(runs, 1));
      runs.skip(4);
    }
    this.#texts.set(at, {
      text: text ? alignedText(text, found, this.#needs.font, HORIZONTAL[(flags >> 1) & 7]) : undefined,
      body: bodyOf(flags, turn), ...(formula && { formula }),
    });
  }

  // `axes` has the places of rows and columns, once all of them are known.
  finish(axes: SheetAxes): { readonly drawings: SheetDrawing[]; readonly comments: CellComment[] } {
    const boxes = new Map<number, { readonly text?: RichText; readonly box?: SheetAnchor }>();
    const drawings = this.#read((shape) => readAnchor(shape, axes), (shape, object, place) => {
      if (object.kind !== KIND.note) return;
      const text = this.#texts.get(endOf(shape, CLIENT_TEXT))?.text;
      boxes.set(object.id, { ...(text && { text }), ...(place && { box: place.anchor }) });
    }).map(({ drawing, object, place: { anchor, move } }): SheetDrawing => ({
      anchor, drawing: drawing.frame ? { ...drawing, frame: { ...drawing.frame, x: 0, y: 0 } } : drawing, ...(move && { move }),
      ...(object && !object.printed && { printed: false }), ...(object?.macro && { macro: object.macro }),
      ...(object?.control && { control: object.control }),
    }));
    const comments = this.#notes.map(({ row, column, visible, object, author }, i): CellComment => {
      const { text = richOf([]), box } = boxes.get(object) ?? {};
      return {
        id: `note${i + 1}`, cell: cellName(row, column), ...(author.trim() && { author }), text, ...(box && { box }),
        ...(visible && { visible }),
      };
    });
    return { drawings, comments };
  }

  // What is drawn on a chart of this size.
  shapes(width: number, height: number): ChartShape[] {
    return this.#read((shape) => {
      const record = shape.host.find(({ type }) => type === CLIENT_ANCHOR);
      if (!record || record.data.length < 18) return undefined;
      const reader = new Reader(record.data, 2);
      const [
        left, top, right, bottom,
      ] = Array.from({ length: 4 }, () => reader.i32() / PARTS) as [number, number, number, number];
      return {
        from: [left, top] as const, to: [right, bottom] as const,
        box: { x: left * width, y: top * height, width: (right - left) * width, height: (bottom - top) * height },
      };
    }).map(({ drawing, place: { from, to } }) => ({ from, to, drawing }));
  }

  // All shapes that are in no group, with their places, which `placeOf` reads.
  #read<P extends { readonly box: Box }>(
    placeOf: (shape: ArtShape) => P | undefined, visit?: (shape: ArtShape, object: SheetObject, place: P | undefined) => void,
  ): { drawing: Drawing; object: SheetObject | undefined; place: P }[] {
    if (this.#length < 8) return [];
    return attempt(this.#context, 'The drawings of a sheet are damaged', undefined, () => {
      const art = readShapes(concat(this.#pieces), ({ message }) => this.#context.warn(message));
      const places = new Map(art.shapes.map((shape) => [shape, placeOf(shape)]));
      const objectOf = (shape: ArtShape): SheetObject | undefined => this.#objects.get(endOf(shape, CLIENT_DATA));
      const shapes = new Map<string, ArtShape>();
      if (visit) {
        for (const shape of allShapes(art.shapes)) {
          const object = objectOf(shape);
          if (object) visit(shape, object, places.get(shape));
        }
      }
      const { pictures, palette } = this.#needs;
      // Not with the properties of the drawing group: Excel's DrawingML beside shapes shows that it does not use them
      const drawings = readDrawings(art, {
        pictures, scheme: artColor(palette), box: (shape) => places.get(shape)?.box,
        finish: (drawing, shape, known) => {
          const object = objectOf(shape);
          if (object?.isAuxiliary || object?.kind === KIND.note) return undefined;
          shapes.set(drawing.id, shape);
          return withLink(this.#complete(drawing, shape, object, known), shape);
        },
      });
      return drawings.flatMap((drawing) => {
        const shape = shapes.get(drawing.id), place = shape && places.get(shape);
        return place ? [{ drawing, object: objectOf(shape), place }] : [];
      });
    }) ?? [];
  }

  // `known`: what the DrawingML beside it says, which knows more of the text than the records do.
  #complete(drawing: Drawing, shape: ArtShape, object: SheetObject | undefined, known: Drawing | undefined): Drawing {
    const { frame, id, name, title, description, hidden } = drawing;
    const common = {
      id, ...(name && { name }), ...(title && { title }), ...(description && { description }), ...(hidden && { hidden }),
      ...(frame && { frame }),
    };
    const chart = this.#charts.get(endOf(shape, CLIENT_DATA));
    if (chart) return { type: 'chart', ...common, chart };
    if (object?.picture && drawing.type === 'picture') {
      const { program, icon, link } = object.picture, data = this.#embedded(object.picture), { image } = drawing;
      if (data || (link && program)) {
        return { type: 'object', ...common, ...(program && { program }), ...(data && { data }), ...(icon && { icon }), image };
      }
    }
    const text = this.#texts.get(endOf(shape, CLIENT_TEXT));
    if (!text?.text || drawing.type !== 'shape') return drawing;
    const isKnown = known?.type === 'shape' && known.text && plainText(known.text) === plainText(text.text);
    return isKnown ? { ...drawing, ...(text.formula && { formula: text.formula }) } : withText(drawing, text);
  }

  // What is embedded has a storage of its own, named by a number.
  #embedded({ position, isControl, program }: NonNullable<SheetObject['picture']>): string | undefined {
    const { storage, pictures } = this.#needs;
    const found = storage && position !== undefined && !isControl
      ? findStorage(storage, `MBD${position.toString(16).toUpperCase().padStart(8, '0')}`) : undefined;
    return found && pictures.put(readEmbedded(found, program), 'object');
  }
}

export const withText = (drawing: Shape, { text, body, formula }: ObjectText): Shape =>
  ({ ...drawing, ...(text && { text }), body: { ...drawing.body, ...body }, ...(formula && { formula }) });

function withLink(drawing: Drawing, { props: { pihlShape, wzTooltip } }: ArtShape): Drawing {
  if (!(pihlShape instanceof Uint8Array)) return drawing;
  try {
    const { link } = readHyperlink(new Reader(pihlShape));
    return link.url === undefined && link.anchor === undefined ? drawing
      : { ...drawing, link: { ...link, ...(typeof wzTooltip === 'string' && wzTooltip && { tooltip: wzTooltip }) } };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return drawing;
  }
}

// Where the record of a shape that stands for one of BIFF ends.
function endOf({ host }: ArtShape, type: number): number {
  const record = host.find((one) => one.type === type);
  return record ? record.at + 8 + record.data.length : -1;
}

// ---- places ----

export const PARTS = 4000;                 // of a chart's width and height
export const MOVES = [undefined, 'absolute', 'oneCell', 'absolute'] as const;

// OfficeArtClientAnchorSheet: a corner is in a cell, so many 1024ths of its width and 256ths of its height into it.
function readAnchor(
  { host }: ArtShape, axes: SheetAxes,
): { readonly anchor: SheetAnchor; readonly move?: SheetDrawing['move']; readonly box: Box } | undefined {
  const record = host.find(({ type }) => type === CLIENT_ANCHOR);
  if (!record || record.data.length < 18) return undefined;
  const reader = new Reader(record.data), move = MOVES[reader.u16() & 3], from = axes.point(reader), to = axes.point(reader);
  return {
    anchor: { from: from.point, to: to.point }, ...(move && { move }),
    box: { x: 0, y: 0, width: Math.max(0, to.x - from.x), height: Math.max(0, to.y - from.y) },
  };
}

// ---- text ----

export const HORIZONTAL = [undefined, 'left', 'center', 'right', 'justify', undefined, undefined, 'distribute'] as const;
export const VERTICAL = [undefined, 'top', 'center', 'bottom', 'justify', undefined, undefined, 'distribute'] as const;
export const TURNS = [undefined, 'stacked', 'rotated270', 'rotated90'] as const;

export function bodyOf(flags: number, turn: number): TextBody {
  const anchor = VERTICAL[(flags >> 4) & 7], direction = TURNS[turn & 3];
  return { ...(anchor && { anchor }), ...(direction && { direction }) };
}

export function alignedText(
  text: string, runs: readonly (readonly [at: number, font: number])[], font: DrawingNeeds['font'],
  align?: (typeof HORIZONTAL)[number],
): RichText {
  const rich = textWithFonts(text, runs, font);
  return align && align !== 'left'
    ? { blocks: rich.blocks.map((block) => (isParagraph(block) ? { ...block, props: { ...block.props, align } } : block)) }
    : rich;
}
