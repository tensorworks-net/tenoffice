// The drawings of a sheet: shapes of Office Art, behind which comes what each is for Excel (Obj) and its text (TxO); a chart
// is a stream of records of its own there.
import type { Chart, ChartShape } from '../../../core/chart/model.ts';
import type { Color } from '../../../core/color.ts';
import { INDEXED_COLORS } from '../../../core/color-names.ts';
import type { Drawing, Shape, TextBody } from '../../../core/drawing/model.ts';
import {
  allShapes, ArtPictures, CLIENT_ANCHOR, CLIENT_DATA, readDrawings, type ArtShape, type Box,
} from '../../../core/ole/art/index.ts';
import { ArtRecords, endOf, withText } from '../../../core/ole/biff/art.ts';
import { readChartAnchor } from '../../../core/ole/chart/shapes.ts';
import { findStorage, type CfbStorage } from '../../../core/package/cfb.ts';
import type { CharacterProps } from '../../../core/text/properties.ts';
import { isParagraph, type RichText } from '../../../core/text/text.ts';
import type { CellComment, SheetAnchor, SheetDrawing } from '../../model.ts';
import { cellName, parseCell } from '../../refs.ts';
import { richOf } from '../../xlsx/strings.ts';
import { Reader } from '../../../core/ole/biff/bytes.ts';
import { readEmbedded } from '../embedded.ts';
import { readHyperlink } from '../hyperlink.ts';
import { CHART, isBof, RECORD, type Records } from '../../../core/ole/biff/records.ts';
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

interface Note {
  readonly row: number;
  readonly column: number;
  readonly visible: boolean;
  readonly object: number;
  readonly author: string
}

// Where Excel's colors of the window are in the palette.
const WINDOW_COLORS: Readonly<Record<number, string>> = {
  64: '000000', 65: 'FFFFFF', 67: 'F0F0F0', 77: '000000', 78: 'FFFFFF', 79: '000000', 80: 'FFFFE1', 81: '000000',
};
export const artColor = (palette: readonly string[] | undefined) => (index: number): Color | undefined => {
  const rgb = palette?.[index] ?? INDEXED_COLORS[index] ?? WINDOW_COLORS[index];
  return rgb === undefined ? undefined : { rgb };
};

export { alignedText, objectText, withText, type ObjectText } from '../../../core/ole/biff/art.ts';
export { PARTS } from '../../../core/ole/chart/looks.ts';

export class DrawingReader {
  readonly #context: Context;
  readonly #needs: DrawingNeeds;
  readonly #formula: ReadFormula;
  readonly #readChart: (records: Records) => Chart | undefined;
  readonly #art = new ArtRecords();
  readonly #objects = new Map<number, SheetObject>();          // by where in the drawing they are
  readonly #charts = new Map<number, Chart>();
  readonly #notes: Note[] = [];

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
    if (this.#art.read(records)) return true;
    if (type === RECORD.Continue) return false;
    if (this.#context.biff !== 8) return false;
    if (type === RECORD.Note) return attempted(() => this.#note(new Reader(records.data, records.at, records.end)));
    if (type === RECORD.TxO) return attempted(() => this.#art.readText(records, this.#needs.font, (reader) => readObjectFormula(reader, this.#formula)));
    if (type !== RECORD.Obj) return false;
    return attempted(() => {
      const isList = this.#art.isWhole;
      const object = readObject(isList ? records.reader() : new Reader(records.data, records.at, records.end), this.#formula);
      this.#objects.set(this.#art.length, object);
      if (object.kind !== KIND.chart || !isBof(records.following)) return;
      records.move();
      const chart = records.view.getUint16(records.at + 2, true) === CHART ? this.#readChart(records) : void records.leave();
      if (chart) this.#charts.set(this.#art.length, chart);
    });
  }

  #note(reader: Reader): void {
    const row = reader.u16(), column = reader.u16(), flags = reader.u16(), object = reader.u16();
    this.#notes.push({
      row, column, visible: (flags & 2) !== 0, object, author: reader.left > 2 ? this.#context.text.long(reader) : '',
    });
  }

  // `axes` has the places of rows and columns, once all of them are known.
  finish(axes: SheetAxes): { readonly drawings: SheetDrawing[]; readonly comments: CellComment[]; readonly hiddenButtons: readonly number[] } {
    const boxes = new Map<number, { readonly text?: RichText; readonly box?: SheetAnchor }>(), hiddenButtons: number[] = [];
    const drawings = this.#read((shape) => readAnchor(shape, axes), (shape, object, place) => {
      // The button of a column in a filter that is not shown: `hiddenButtons` are such columns
      if (object.kind === KIND.dropDown && object.isAuxiliary && shape.props.fHidden && place && 'from' in place.anchor) {
        hiddenButtons.push(parseCell(place.anchor.from.cell)!.column);
      }
      if (object.kind !== KIND.note) return;
      const text = this.#art.textOf(shape)?.text;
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
    return { drawings, comments, hiddenButtons };
  }

  // What is drawn on a chart of this size.
  shapes(width: number, height: number): ChartShape[] {
    return this.#read((shape) => readChartAnchor(shape, width, height)).map(({ drawing, place: { from, to } }) => ({ from, to, drawing }));
  }

  // All shapes that are in no group, with their places, which `placeOf` reads.
  #read<P extends { readonly box: Box }>(
    placeOf: (shape: ArtShape) => P | undefined, visit?: (shape: ArtShape, object: SheetObject, place: P | undefined) => void,
  ): { drawing: Drawing; object: SheetObject | undefined; place: P }[] {
    if (this.#art.length < 8) return [];
    return attempt(this.#context, 'The drawings of a sheet are damaged', undefined, () => {
      const art = this.#art.shapes(({ message }) => this.#context.warn(message));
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
    const text = this.#art.textOf(shape);
    return text?.text && drawing.type === 'shape' ? withText(drawing, text, known) : drawing;
  }

  // What is embedded has a storage of its own, named by a number.
  #embedded({ position, isControl, program }: NonNullable<SheetObject['picture']>): string | undefined {
    const { storage, pictures } = this.#needs;
    const found = storage && position !== undefined && !isControl
      ? findStorage(storage, `MBD${position.toString(16).toUpperCase().padStart(8, '0')}`) : undefined;
    return found && pictures.put(readEmbedded(found, program), 'object');
  }
}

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

// ---- places ----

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
