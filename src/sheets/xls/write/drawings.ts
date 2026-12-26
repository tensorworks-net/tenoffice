// What is drawn on a sheet or a chart, and a sheet's notes: the opposite of read/drawings.ts. All shapes make one piece of
// Office Art. It is cut wherever a shape has records of BIFF, which are put into the gaps.
import type { Chart, ChartShape } from '../../../core/chart/model.ts';
import type { Drawing, Frame, Shape } from '../../../core/drawing/model.ts';
import { forOffice } from '../../../core/drawing/object-charts.ts';
import { entryOf } from '../../../core/entries.ts';
import {
  allShapes, CLIENT_ANCHOR, CLIENT_DATA, CLIENT_TEXT, readShapes, writeDrawings as writeArt, writtenFonts, type ArtNumbers,
  type ArtPictureStore, type ArtProps,
} from '../../../core/ole/art/index.ts';
import { writeRecord } from '../../../core/ole/records.ts';
import { parseXml } from '../../../core/package/xml.ts';
import { isParagraph, type RichText } from '../../../core/text/text.ts';
import type { CellFont, CellPoint, Sheet, SheetAnchor, SheetDrawing, Workbook } from '../../model.ts';
import { parseCell, parseRange } from '../../refs.ts';
import { notesOf } from '../../xlsx/comments.ts';
import { bytesOf, Writer } from '../../../core/ole/biff/bytes.ts';
import { isLatin } from '../../../core/ole/biff/text.ts';
import { sheetAxes, type SheetAxes } from '../read/axes.ts';
import { oldBody, writePlace } from '../../../core/ole/biff/text-place.ts';
import { PARTS } from '../read/drawings.ts';
import { CONTROLS, KIND } from '../read/objects.ts';
import { writeHyperlink } from '../hyperlink.ts';
import { MOST, RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';
import { writeLong } from '../../../core/ole/biff/text.ts';
import type { LinkTable } from './links.ts';
import { isTextEnough } from './enough.ts';
import { asOlder, besideShape } from './newer.ts';
import type { Palette } from './palette.ts';
import { sized, writeObject, type ControlParts, type ObjectParts, type PictureParts } from './objects.ts';
import { LONGEST_TEXT, richString, withNames } from './strings.ts';
import type { StyleTable } from './styles.ts';

export interface DrawingTarget {
  readonly records: RecordWriter;
  readonly styles: StyleTable;
  readonly palette: Palette;
  readonly links: LinkTable;
  readonly workbook: Workbook;
  readonly art: { readonly pictures: ArtPictureStore; readonly numbers: ArtNumbers };
  embed(data: Uint8Array, program: string): number;            // gives the number of its storage
  chart(chart: Chart, frame: Frame, sheet: number): void;      // writes its records
}

// A shape that is in no group: its anchor, and what is known only from outside.
interface Placed extends Pick<SheetDrawing, 'macro' | 'control' | 'printed'> {
  readonly drawing: Drawing;
  readonly anchor: Uint8Array;
  readonly place?: SheetAnchor | 'chart';  // for shapes that may have DrawingML beside them
  readonly kind?: number;
  readonly filterButton?: boolean;
}

const HOST_CONTROL = 201;                  // the kind of shape that the application itself draws
const MOVES = { twoCell: 0, oneCell: 2, absolute: 3 } as const;
const NOTE_COLOR = 0x08000050;             // the window's color for tips, by its number
const NOTE_LOOK: ArtProps = {
  fillColor: NOTE_COLOR, fillBackColor: NOTE_COLOR, fShadow: true, fshadowObscured: true, shadowColor: 0,
};

// `between` writes what comes between the drawings and the notes.
export function writeSheetDrawings(target: DrawingTarget, sheet: Sheet, index: number, between: () => void): void {
  const { records, styles } = target, { drawings = [], comments = [], filter } = sheet;
  const axes = sheetAxes(sheet.grid, sheet.defaults, styles.normal);
  const placed: Placed[] = drawings.map(({ anchor, drawing: given, move, image, ...rest }) => {
    // What only xlsx and xlsb can run is here the picture of how it looked last, where a hidden shape stands for it there
    const { id, name, frame: own } = given, drawing: Drawing = !image || rest.control ? given
      : { type: 'picture', id, image, ...(name !== undefined && { name }), ...(own && { frame: own }) };
    const { from, to } = corners(anchor, axes), start = axes.place(from), end = axes.place(to);
    const frame: Frame = {
      ...drawing.frame, x: 0, y: 0, width: drawing.frame?.width || end.x - start.x,
      height: drawing.frame?.height || end.y - start.y,
    };
    return {
      ...rest, place: anchor, drawing: { ...drawing, frame },
      anchor: anchorBytes(MOVES[move ?? ('to' in anchor ? 'twoCell' : 'from' in anchor ? 'oneCell' : 'absolute')], from, to,
        axes),
    };
  });
  const range = filter && parseRange(filter.range);
  for (let column = range?.left ?? 1; range && column <= Math.min(range.right, 0xff); column++) {
    if (range.top > 0xffff) break;
    // One that is not shown is there as well: Excel shows a button of its own where there is none
    const hidden = filter?.columns?.[column - range.left]?.hiddenButton, drawing: Shape = { type: 'shape', id: `filter ${column}`, ...(hidden && { hidden }) };
    placed.push({
      drawing, kind: KIND.dropDown, filterButton: true,
      anchor: bytesOf((out) =>
        out.u16(1).u16(column).u16(0).u16(range.top).u16(0).u16(column + 1).u16(0).u16(range.top + 1).u16(0)),
    });
  }
  const notes = notesOf(comments).filter(({ cell }) => isOnSheet(cell)).map(({ cell, author, text, comment }) => {
    const { from, to } = corners(comment.box ?? besides(cell), axes), start = axes.place(from), end = axes.place(to);
    const drawing: Shape = {
      type: 'shape', id: `note at ${cell}`, textBox: true, geometry: { preset: 'rect' },
      frame: { x: 0, y: 0, width: end.x - start.x, height: end.y - start.y },
      ...(!comment.visible && { hidden: true }), fill: { type: 'solid', color: { rgb: 'FFFFE1' } },
      line: { fill: { type: 'solid', color: { rgb: '000000' } }, width: 0.75 },
      text: typeof text === 'string' ? { blocks: [{ type: 'paragraph', props: {}, content: [{ text, props: {} }] }] } : text,
    };
    placed.push({ drawing, kind: KIND.note, anchor: anchorBytes(comment.box ? MOVES.oneCell : MOVES.absolute, from, to, axes) });
    return { cell, author, visible: comment.visible, id: drawing.id };
  });
  const objects = writeShapes(target, placed, index);
  between();
  for (const { cell, author, visible, id } of notes) {
    const { row, column } = parseCell(cell)!;
    records.record(RECORD.Note,
      (out) => writeLong(out.u16(row).u16(column).u16(visible ? 2 : 0).u16(objects.get(id) ?? 0), author.slice(0, 54))
        .u8(0));
  }
}

export const writeChartShapes = (
  target: DrawingTarget, shapes: readonly ChartShape[], { width, height }: Pick<Frame, 'width' | 'height'>, sheet: number,
): void => void writeShapes(target,
  shapes.map(({ from, size = [0, 0], to = [from[0] + size[0] / width, from[1] + size[1] / height], drawing }) => ({
    place: 'chart',
    drawing: {
      ...drawing, frame: { ...drawing.frame, x: 0, y: 0, width: (to[0] - from[0]) * width, height: (to[1] - from[1]) * height },
    },
    anchor: bytesOf((out) => {
      out.u16(3);
      for (const [x, y] of [from, to]) out.u32(Math.round(x * PARTS)).u32(Math.round(y * PARTS));
    }),
  })), sheet);

// ---- places ----

const isOnSheet = (cell: string): boolean => {
  const at = parseCell(cell);
  return at !== undefined && at.row <= 0xffff && at.column <= 0xff;
};
const HOME: CellPoint = { cell: 'A1', dx: 0, dy: 0 };

function corners(anchor: SheetAnchor, axes: SheetAxes): { readonly from: CellPoint; readonly to: CellPoint } {
  if ('to' in anchor) return anchor;
  const { x, y } = 'from' in anchor ? axes.place(anchor.from) : anchor;
  return { from: 'from' in anchor ? anchor.from : axes.find(x, y), to: axes.find(x + anchor.width, y + anchor.height) };
}

const anchorBytes = (flags: number, from: CellPoint, to: CellPoint, axes: SheetAxes): Uint8Array => bytesOf((out) => {
  out.u16(flags);
  axes.write(out, isOnSheet(from.cell) ? from : HOME);
  axes.write(out, to);
});

// Where Excel shows a note that says nothing of it.
function besides(cell: string): SheetAnchor {
  const { row, column } = parseCell(cell)!, x = { dx: 11.25 }, top = Math.max(0, row - 1);
  const name = (row: number, column: number): string => `${letters(column)}${row + 1}`;
  return { from: { cell: name(top, column + 1), ...x, dy: 5.25 }, to: { cell: name(top + 5, column + 3), ...x, dy: 1.5 } };
}
const letters = (column: number): string =>
  (column >= 26 ? letters(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + (column % 26));

// ---- shapes ----

interface Records { readonly parts: ObjectParts; readonly text?: () => void; readonly chart?: () => void }

// Gives the numbers of the objects that have been written.
function writeShapes(target: DrawingTarget, given: readonly Placed[], sheet: number): Map<string, number> {
  const ids = new Map<string, number>();
  if (!given.length) return ids;
  const placed = given.map((one) => ({ ...one, drawing: forOffice(one.drawing) }));
  const { records, art, palette, workbook: { media, theme } } = target, objects: Records[] = [];
  const byDrawing = new Map<Drawing, Placed>(placed.map((one) => [one.drawing, one]));
  const environment = { fonts: writtenFonts, colors: palette.context, theme };
  const inside = placed[0]!.place === 'chart' ? 'chart' : 'group';
  const { container } = writeArt(placed.map(({ drawing }) => drawing), {
    ...art, colors: palette.context, theme, replace: (drawing) => asOlder(drawing, media, environment), props: (drawing) => {
      const placed = byDrawing.get(drawing), { kind, filterButton } = placed ?? {}, { link } = drawing;
      if (kind === KIND.note) return NOTE_LOOK;
      if (filterButton) return { fFilled: false, fLine: false, fPrint: false };
      return {
        ...(link && { pihlShape: writeHyperlink(new Writer(), link).copy() }),
        ...(link?.tooltip && { wzTooltip: link.tooltip }),
      };
    },
    metro: (drawing) => {
      const { kind, control, place = inside } = byDrawing.get(drawing) ?? {};
      return kind === undefined && control === undefined ? besideShape(drawing, place, media) : undefined;
    },
    enough: { scheme: () => undefined, body: oldBody, text: (drawing) => isTextEnough(drawing, palette.has) },
    records: (drawing) => {
      const one = byDrawing.get(drawing), id = objects.length + 1;
      const text = textOf(drawing)
        ? () => writeText(target, drawing as Shape, partsOf(target, drawing, one, id, sheet).kind, sheet) : undefined;
      ids.set(drawing.id, id);
      objects.push({
        parts: partsOf(target, drawing, one, id, sheet), ...(text && { text }),
        ...(drawing.type === 'chart' && { chart: () => target.chart(drawing.chart, drawing.frame!, sheet) }),
      });
      return [
        ...(one ? [writeRecord(CLIENT_ANCHOR, one.anchor)] : []), writeRecord(CLIENT_DATA, new Uint8Array()),
        ...(text ? [writeRecord(CLIENT_TEXT, new Uint8Array())] : []),
      ];
    },
  });
  const view = new DataView(container.buffer, container.byteOffset);
  let at = 0, next = 0;
  const upTo = (end: number): void => {
    if (end > at) records.record(RECORD.MsoDrawing, (out) => out.bytes(container.subarray(at, end)));
    at = end;
  };
  for (const shape of allShapes(readShapes(container).shapes)) {
    const object = objects[next++];
    if (!object) break;
    if (object.chart || (object.parts.kind in CONTROLS) || object.parts.filterButton) {
      view.setUint16(shape.at + 8, (HOST_CONTROL << 4) | 2, true);
    }
    for (const { type, at, data } of shape.host) {
      if (type !== CLIENT_DATA && type !== CLIENT_TEXT) continue;
      upTo(at + 8 + data.length);
      if (type === CLIENT_TEXT) object.text?.();
      else {
        writeObject(records, object.parts);
        object.chart?.();
      }
    }
  }
  upTo(container.length);
  return ids;
}

const textOf = (drawing: Drawing): RichText | undefined =>
  (drawing.type === 'shape' ? drawing.text ?? (drawing.formula ? { blocks: [] } : undefined) : undefined);

const KINDS: Readonly<Partial<Record<Drawing['type'], number>>> = {
  group: KIND.group, diagram: KIND.group, chart: KIND.chart, picture: KIND.picture, object: KIND.picture, ink: KIND.picture,
};
const PLAIN: Readonly<Record<string, number>> = { rect: KIND.rectangle, ellipse: KIND.oval, line: KIND.line };

function partsOf(target: DrawingTarget, drawing: Drawing, placed: Placed | undefined, id: number, sheet: number): ObjectParts {
  const { links, workbook: { media } } = target, { macro, control, printed, filterButton } = placed ?? {};
  const settings = control ? parseXml(control).attributes : undefined;
  const ofControl = settings && Object.keys(CONTROLS).map(Number).find((kind) => CONTROLS[kind] === settings['objectType']);
  const preset = drawing.type === 'shape' && drawing.geometry && 'preset' in drawing.geometry ? drawing.geometry.preset : '';
  const kind = placed?.kind ?? ofControl ?? KINDS[drawing.type]
    ?? (drawing.type === 'shape' && drawing.textBox ? KIND.text : entryOf(PLAIN, preset) ?? KIND.art);
  const tokens = (text: string | undefined): Uint8Array | undefined =>
    (text ? links.formula(text, sheet, { as: 'R' })?.tokens : undefined), action = tokens(macro);
  const common = {
    kind, id, ...(printed === false && { printed }), ...(action && { macro: action }), ...(filterButton && { filterButton }),
  };
  if (settings && ofControl !== undefined) return { ...common, control: controlOf(settings, tokens) };
  return kind === KIND.picture ? { ...common, picture: pictureOf(drawing, target, media) } : common;
}

function controlOf(
  settings: ControlParts['settings'], tokens: (text: string | undefined) => Uint8Array | undefined,
): ControlParts {
  const { fmlaLink, fmlaRange } = settings, link = tokens(fmlaLink), range = tokens(fmlaRange);
  const area = parseRange((fmlaRange ?? '').replace(/^.*!/, '').replaceAll('$', ''));
  return {
    settings, ...(link && { link }), ...(range && { range }), items: area ? Math.min(0x7fff, area.bottom - area.top + 1) : 0,
  };
}

function pictureOf(drawing: Drawing, target: DrawingTarget, media: Workbook['media']): PictureParts {
  const image = drawing.type === 'picture' || drawing.type === 'object' ? drawing.image : undefined;
  const metafile = /emf|wmf|pict/.test(entryOf(media, image?.media ?? '')?.type ?? '');
  const data = drawing.type === 'object' && drawing.data !== undefined ? entryOf(media, drawing.data)?.data : undefined;
  if (drawing.type !== 'object' || !data) return { ...(metafile && { metafile }) };
  const { program = '', icon } = drawing;
  return { metafile, embedded: { program, storage: target.embed(data, program), ...(icon && { icon }) } };
}

// ---- text ----

const WITH_CONTROL: ReadonlySet<number> = new Set([KIND.group, KIND.chart, KIND.button, KIND.checkBox, KIND.radio, KIND.dialog]);
const LOCKED = 0x200;

// TxO, and behind it, in records of their own, the characters and the fonts.
function writeText(
  { records, styles, links, workbook: { theme } }: DrawingTarget, shape: Shape, kind: number, sheet: number,
): void {
  const { body = {}, formula, style } = shape, text = textOf(shape)!;
  const base: CellFont = { ...styles.normal, ...(style?.font?.color && { color: style.font.color }) };
  const { text: characters, runs = [] } = richString(withNames(text, theme), base, (font) => styles.font(font), LONGEST_TEXT);
  const first = text.blocks.find(isParagraph);
  const all = characters ? [...(runs[0]?.[0] === 0 ? [] : [[0, styles.font(base)] as const]), ...runs] : [];
  const { flags, turn } = writePlace(first?.props.align, body);
  const tokens = formula ? links.formula(formula, sheet, { as: 'R' })?.tokens : undefined;
  records.record(RECORD.TxO, (out) => {
    out.u16(flags | (WITH_CONTROL.has(kind) ? 0 : LOCKED)).u16(turn).zeros(6).u16(characters.length)
      .u16(all.length ? (all.length + 1) * 8 : 0).u16(characters ? 0 : styles.font(base));
    out.bytes(tokens ? sized(tokens) : [0, 0]);
  });
  if (!characters) return;
  const wide = isLatin(characters) ? 0 : 1, most = (MOST - 1) >> wide;
  for (let at = 0; at < characters.length; at += most) {
    const part = characters.slice(at, at + most);
    records.record(RECORD.Continue, (out) => (wide ? out.u8(1).utf16(part) : out.u8(0).latin(part)));
  }
  records.pieces(RECORD.Continue, bytesOf((out) => {
    for (const [at, font] of all) out.u16(at).u16(font).u32(0);
    out.u16(characters.length).zeros(6);
  }));
}
