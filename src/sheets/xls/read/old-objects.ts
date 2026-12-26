// Drawings up to Excel 95, before Office Art: every object is an Obj record that says all of it. They have never been
// published; this is what files show. An object begins with its kind, number, place and the lengths of its name and
// macro. What follows differs by kind.
import type { Chart, ChartShape } from '../../../core/chart/model.ts';
import type { Color } from '../../../core/color.ts';
import type {
  Drawing, Fill, Frame, Geometry, GeometryCommand, Line, LineEnd, Shape, ShapeLook, TextBody,
} from '../../../core/drawing/model.ts';
import type { CharacterProps } from '../../../core/text/properties.ts';
import { run } from '../../../core/text/text.ts';
import { isWmf } from '../../../core/image/wmf-header.ts';
import type { CellComment, SheetDrawing } from '../../model.ts';
import { cellName } from '../../refs.ts';
import { richOf } from '../../xlsx/strings.ts';
import { Reader } from '../../../core/ole/biff/bytes.ts';
import { readBackground } from '../bitmap.ts';
import { PATTERNS } from '../../../core/ole/chart/looks.ts';
import { NO_BOX } from '../../../core/ole/chart/read.ts';
import { isBof, RECORD, type Records } from '../../../core/ole/biff/records.ts';
import type { SheetAxes } from './axes.ts';
import { attempt, type Context } from './context.ts';
import {
  artColor, DrawingReader, PARTS, alignedText, objectText, withText, type DrawingNeeds, type ObjectText,
} from './drawings.ts';
import { controlXml, KIND, readObjectFormula, SCROLLS, type ReadFormula } from './objects.ts';
import { readOldControl } from './old-controls.ts';

const IMAGE_DATA = 0x7f, POINTS = 0xa9;
const NO_LINE = 0xff, WIDTHS = [0.25, 0.75, 1.5, 2.25];
const DASHES: readonly (string | undefined)[] = [undefined, 'dash', 'sysDot', 'dashDot', 'lgDashDotDot'];
const HAS_SHADOW = 2, CLOSED = 0x100;
const SIZES_WITH_CELLS = 2, MOVES_WITH_CELLS = 4;
const HIDDEN = 0x100, VISIBLE = 0x200, PRINTED = 0x400, FILTER_BUTTON = 0x8000;
// the last two on both ends
const ARROWS: readonly LineEnd['type'][] = ['none', 'arrow', 'triangle', 'arrow', 'triangle'];
const SIZES = ['small', 'medium', 'large'] as const;
const WHOLE = 16_384;                      // of the width and height that points are on
const WITH_TEXT: ReadonlySet<number> = new Set([KIND.text, KIND.button, KIND.label, KIND.dialog]);
// As in newer files: how a button looks is not up to the file
const BUTTON: ShapeLook = { fill: { type: 'none' }, line: { fill: { type: 'none' } }, geometry: { preset: 'rect' } };
// Controls that show nothing where others are white inside and have a black line
const UNFILLED: ReadonlySet<number> = new Set([KIND.groupBox, ...SCROLLS]), UNLINED: ReadonlySet<number> = new Set([KIND.label]);
const MIDDLE: TextBody = { anchor: 'center' }, SYSTEM_FONT: CharacterProps = { font: { latin: 'Tahoma' }, size: 8 };
const METAFILE = 2, MACINTOSH = 2, MOST_DEEP = 20;
const PLACE_IN_MEMORY = 8;                 // how a metafile is scaled and where Windows had it, in front of the file

interface OldObject {
  readonly kind: number;
  readonly id: number;
  readonly flags: number;
  readonly place: Uint8Array;
  readonly look: ShapeLook & { readonly geometry?: Geometry; readonly frame?: Partial<Frame> };
  readonly until?: number;                 // of a group: the first object after it that is not in it
  readonly text?: ObjectText;
  readonly name?: string;
  readonly macro?: string;
  readonly control?: string;               // XML
  chart?: Chart;
  image?: string;
}

export class OldDrawingReader {
  readonly #context: Context;
  readonly #needs: DrawingNeeds;
  readonly #formula: ReadFormula;
  readonly #readChart: (records: Records) => Chart | undefined;
  readonly #objects: OldObject[] = [];
  readonly #notes: { row: number; column: number; text: string }[] = [];

  constructor(context: Context, needs: DrawingNeeds, formula: ReadFormula, readChart: (records: Records) => Chart | undefined) {
    this.#context = context;
    this.#needs = needs;
    this.#formula = formula;
    this.#readChart = readChart;
  }

  read(records: Records, where?: string): boolean {
    const { type } = records;
    if (type !== RECORD.Obj && type !== RECORD.Note) return false;
    attempt(this.#context, type === RECORD.Obj ? 'An object is damaged' : 'A note is damaged', where,
      () => (type === RECORD.Obj ? this.#object(records) : this.#note(records.reader())));
    return true;
  }

  // A long text goes on in more records, which say no place.
  #note(reader: Reader): void {
    const row = reader.u16(), column = reader.u16(), length = reader.u16();
    const text = this.#context.text.characters(reader, Math.min(length, reader.left)), last = this.#notes.at(-1);
    if (row === 0xffff && last) last.text += text;
    else this.#notes.push({ row, column, text });
  }

  #object(records: Records): void {
    const reader = records.reader(), { biff } = this.#context, isOld = biff < 5;
    const kind = reader.skip(4).u16(), id = reader.u16(), said = reader.u16(), place = reader.bytes(16);
    const macroSize = reader.u16(), nameLength = isOld ? 0 : reader.skip(2).u16();
    reader.skip(2);
    if (kind === KIND.dropDown && said & FILTER_BUTTON) return;
    // Excel 3 does not know yet of drawings that are not printed, and says less of which are seen
    const flags = biff === 3 ? said | PRINTED | VISIBLE : said, base = { kind, id, flags, place };
    if (kind === KIND.group) return void this.#objects.push({ ...base, look: {}, until: reader.skip(4).u16() });
    const { fill, line } = kind === KIND.line ? { fill: undefined, line: this.#line(reader, kind) }
      : { fill: this.#fill(reader, kind), line: this.#line(reader, kind) };
    const object = { ...base, look: { ...(fill && { fill }), line } };
    // What there is of name and macro stands behind the settings of the kind
    const readName = (): string => {
      const name = nameLength && reader.left ? this.#context.text.short(reader) : '';
      if (nameLength && nameLength % 2 === 0) reader.skip(Math.min(1, reader.left));
      return name;
    };
    const more = (): { name?: string; macro?: string } => {
      const name = readName(), part = reader.sub(Math.min(macroSize, reader.left));
      const macro = macroSize && (isOld ? this.#formula(part, macroSize) : readObjectFormula(part, this.#formula));
      return { ...(name && { name }), ...(macro && { macro }) };
    };
    if (kind === KIND.line) {
      const arrows = reader.u16(), corner = reader.u8(), end = arrows & 15;
      const looks = {
        type: ARROWS[end] ?? 'none', width: SIZES[(arrows >> 4) & 15] ?? 'medium', length: SIZES[(arrows >> 8) & 15] ?? 'medium',
      };
      const ends = end ? { tail: looks, ...(end > 2 && { head: looks }) } : {};
      const flips = {
        ...((corner === 1 || corner === 2) && { flipH: true }), ...((corner === 2 || corner === 3) && { flipV: true }),
      };
      this.#objects.push({
        ...object, look: { line: { ...line, ...ends }, geometry: { preset: 'line' }, frame: flips }, ...(reader.skip(1), more()),
      });
    } else if (kind === KIND.arc) {
      const geometry = quarter(reader.u8());
      this.#objects.push({ ...object, look: { ...object.look, geometry }, ...(reader.skip(1), more()) });
    } else if (kind === KIND.polygon) {
      const { effects } = framed(reader.u16()), isClosed = (reader.u16() & CLOSED) !== 0, parts = (reader.skip(20), more());
      if (records.following === POINTS && records.move()) {
        this.#objects.push({ ...object, look: { ...object.look, ...effects, geometry: polygon(records.reader(), isClosed) }, ...parts });
      }
    } else if (WITH_TEXT.has(kind)) this.#objects.push(this.#text(reader, object, more));
    else if (kind === KIND.picture) {
      const { effects } = framed(reader.u16());
      reader.skip(isOld ? 12 : 16);
      const picture: OldObject = { ...object, look: { ...object.look, ...effects }, ...more() };
      this.#objects.push(picture);
      if (records.following === IMAGE_DATA && records.move()) picture.image = this.#image(records.reader());
    } else if (kind === KIND.chart) {
      reader.skip(Math.min(20, reader.left));
      const chart: OldObject = { ...object, ...more() };
      this.#objects.push(chart);
      if (isBof(records.following) && records.move()) chart.chart = this.#readChart(records);
    } else {
      const { geometry, effects } = framed(reader.left >= 2 ? reader.u16() : 0);
      const shape: OldObject = {
        ...object, look: { ...object.look, ...effects, geometry: kind === KIND.oval ? { preset: 'ellipse' } : geometry },
      };
      const { text, ...parts } = readOldControl(kind, reader, this.#formula, this.#context.text.characters, readName) ?? {};
      if (text) {
        this.#objects.push({ ...shape, ...parts, text: { text: alignedText(text, [[0, 0]], () => SYSTEM_FONT), body: MIDDLE } });
      } else {
        this.#objects.push({ ...shape, ...(kind === KIND.rectangle || kind === KIND.oval ? more() : parts) });
      }
    }
  }

  #text(reader: Reader, object: OldObject, more: () => object): OldObject {
    const isOld = this.#context.biff < 5, { text: format } = this.#context;
    const { geometry, effects } = framed(reader.u16()), length = reader.u16();
    const runBytes = reader.skip(2).u16(), flags = reader.skip(4).u16(), turn = reader.u16();
    const linkSize = isOld ? 0 : reader.skip(2).u16();
    reader.skip(8);
    const parts = isOld ? {} : more(), text = format.characters(reader, Math.min(length, reader.left));
    const runs: (readonly [number, number])[] = [];
    if (length % 2 && reader.left) reader.skip(1);
    const formula = linkSize ? readObjectFormula(reader.sub(Math.min(linkSize, reader.left)), this.#formula) : undefined;
    // the last one only marks the end
    for (let bytes = 0; bytes + 8 < runBytes && reader.left >= 8; bytes += 8) {
      runs.push([reader.u16(), reader.u16()]);
      reader.skip(4);
    }
    return {
      ...object, look: object.kind === KIND.button ? BUTTON : { ...object.look, ...effects, geometry },
      text: objectText(text.replaceAll('\r\n', '\n'), runs, this.#needs.font, flags, turn, formula), ...parts,
    };
  }

  #color(index: number): Color { return artColor(this.#needs.palette)(index) ?? { rgb: '000000' }; }

  #fill(reader: Reader, kind: number): Fill {
    const back = reader.u8(), front = reader.u8(), pattern = reader.u8(), isAutomatic = (reader.u8() & 1) !== 0;
    if (isAutomatic && !UNFILLED.has(kind)) return { type: 'solid', color: { rgb: 'FFFFFF' } };
    if (!pattern || UNFILLED.has(kind)) return { type: 'none' };
    const preset = PATTERNS[pattern - 2];
    return preset ? { type: 'pattern', preset, foreground: this.#color(front), background: this.#color(back) }
      : { type: 'solid', color: this.#color(front) };
  }

  #line(reader: Reader, kind: number): Line {
    const color = reader.u8(), style = reader.u8(), weight = reader.u8(), isAutomatic = (reader.u8() & 1) !== 0;
    const dash = DASHES[style];
    if (isAutomatic && !UNLINED.has(kind)) return { fill: { type: 'solid', color: { rgb: '000000' } }, width: WIDTHS[1]! };
    return style === NO_LINE || isAutomatic || SCROLLS.has(kind) ? { fill: { type: 'none' } }
      : { fill: { type: 'solid', color: this.#color(color) }, width: WIDTHS[weight] ?? WIDTHS[1]!, ...(dash && { dash }) };
  }

  #image(reader: Reader): string | undefined {
    const { pictures } = this.#needs, start = new Reader(reader.data, reader.at, reader.end), kind = reader.u16();
    const from = reader.u16(), size = reader.u32();
    if (kind === METAFILE) {
      const data = reader.bytes(Math.min(size, reader.left));
      if (from === MACINTOSH) return pictures.put({ type: 'image/x-pict', data: data.slice() });
      const file = data.subarray(PLACE_IN_MEMORY);
      return pictures.put({ type: 'image/x-wmf', data: (isWmf(file) ? file : data).slice() });
    }
    const bitmap = readBackground(start);
    return bitmap && pictures.put(bitmap);
  }

  // ---- the end ----

  finish(axes: SheetAxes): { readonly drawings: SheetDrawing[]; readonly comments: CellComment[]; readonly hiddenButtons: readonly number[] } {
    const found = this.#drawings(({ place, flags }) => {
      const reader = new Reader(place), from = axes.point(reader), to = axes.point(reader);
      return {
        anchor: { from: from.point, to: to.point },
        move: flags & SIZES_WITH_CELLS ? undefined : flags & MOVES_WITH_CELLS ? 'oneCell' as const : 'absolute' as const,
        box: { x: from.x, y: from.y, width: Math.max(0, to.x - from.x), height: Math.max(0, to.y - from.y) },
      };
    });
    const drawings = found.map(({
      object: { flags, kind, macro, control = controlXml(kind, {}) }, drawing, place: { anchor, move },
    }): SheetDrawing => ({
      anchor, drawing: { ...drawing, frame: { ...drawing.frame!, x: 0, y: 0 } }, ...(move && { move }),
      ...(!(flags & PRINTED) && { printed: false }), ...(macro && { macro }),
      ...(control && { control }),
    }));
    return {
      drawings, hiddenButtons: [],
      comments: this.#notes.map(({ row, column, text }, i) => ({
        id: `note${i + 1}`, cell: cellName(row, column), text: richOf([run(text)]),
      })),
    };
  }

  shapes(width: number, height: number): ChartShape[] {
    return this.#drawings(({ place }) => {
      // the cell is always the first
      const reader = new Reader(place), part = (): number => reader.skip(2).i16() / PARTS;
      const [left, top, right, bottom] = [part(), part(), part(), part()] as const;
      return {
        from: [left, top] as const, to: [right, bottom] as const,
        box: { x: left * width, y: top * height, width: (right - left) * width, height: (bottom - top) * height },
      };
    }).map(({ drawing, place: { from, to } }) => ({ from, to, drawing }));
  }

  // The objects of a group follow it, up to one that it names.
  #drawings<P extends { readonly box: Frame }>(placeOf: (object: OldObject) => P): Found<P>[] {
    const objects = this.#objects, numbers = new Map(objects.map(({ id }, i) => [id, i]));
    const read = (from: number, to: number, depth: number): Found<P>[] => {
      const found: Found<P>[] = [];
      for (let i = from; i < to; i++) {
        const object = objects[i]!, place = placeOf(object);
        let drawing: Drawing | undefined;
        if (object.until === undefined || depth > MOST_DEEP) drawing = this.#drawing(object, place.box);
        else {
          const end = Math.max(i + 1, Math.min(numbers.get(object.until) ?? to, to));
          const children = read(i + 1, end, depth + 1).map(({ drawing }) => drawing);
          if (children.length) drawing = { type: 'group', id: String(object.id), frame: place.box, inner: place.box, children };
          i = end - 1;
        }
        if (drawing) found.push({ object, drawing, place });
      }
      return found;
    };
    return read(0, objects.length, 0);
  }

  #drawing({ id, kind, name, flags, look: { frame, ...look }, text, chart, image }: OldObject, box: Frame): Drawing | undefined {
    const common = {
      id: String(id), ...(name && { name }), ...((flags & HIDDEN || !(flags & VISIBLE)) && { hidden: true }),
      frame: { ...box, ...frame },
    };
    if (kind === KIND.chart) return chart && { type: 'chart', ...common, chart: chart.area === NO_BOX ? { ...chart, area: look } : chart };
    if (kind === KIND.picture) {
      return image === undefined ? undefined : { type: 'picture', ...common, ...look, image: { type: 'image', media: image } };
    }
    const shape: Shape = { type: 'shape', ...common, ...(kind === KIND.text && { textBox: true }), ...look };
    return text ? withText(shape, text) : shape;
  }
}

interface Found<P> { readonly object: OldObject; readonly drawing: Drawing; readonly place: P }

// What most kinds say of their box after its colors.
function framed(flags: number): { readonly geometry: Geometry; readonly effects: Pick<ShapeLook, 'effects'> } {
  const shadow = { color: { rgb: '000000' }, distance: 3, direction: 45, blur: 0 };
  return {
    geometry: { preset: (flags >> 2) & 0xff ? 'roundRect' : 'rect' },
    effects: flags & HAS_SHADOW ? { effects: { outerShadow: shadow } } : {},
  };
}

// A quarter of an ellipse that fills the box, by where it is in the whole.
const DEGREE = 60_000;
const QUARTERS = [
  { from: [0, 0], angle: 270, middle: [0, 1] }, { from: [0, 1], angle: 180, middle: [1, 1] },
  { from: [1, 1], angle: 90, middle: [1, 0] }, { from: [1, 0], angle: 0, middle: [0, 0] },
] as const;

function quarter(number: number): Geometry {
  const { from, angle, middle } = QUARTERS[number & 3]!, size = { width: WHOLE, height: WHOLE };
  const at = ([x, y]: readonly [number, number]) => [x * WHOLE, y * WHOLE] as const;
  const arc: readonly GeometryCommand[] = [['moveTo', ...at(from)], ['arcTo', WHOLE, WHOLE, angle * DEGREE, 90 * DEGREE]];
  return {
    custom: {
      paths: [
        { ...size, stroke: false, commands: [...arc, ['lineTo', ...at(middle)], ['close']] },
        { ...size, fill: 'none', commands: arc },
      ],
    },
  };
}

function polygon(points: Reader, isClosed: boolean): Geometry {
  const commands: GeometryCommand[] = [];
  while (points.left >= 4) commands.push([commands.length ? 'lineTo' : 'moveTo', points.u16(), points.u16()]);
  return {
    custom: {
      paths: [
        {
          width: WHOLE, height: WHOLE, ...(!isClosed && { fill: 'none' }),
          commands: isClosed ? [...commands, ['close']] : commands,
        },
      ],
    },
  };
}

// The one for the version of the file.
export const drawingReader = (...parts: ConstructorParameters<typeof DrawingReader>): DrawingReader | OldDrawingReader =>
  (parts[0].biff === 8 ? new DrawingReader(...parts) : new OldDrawingReader(...parts));
