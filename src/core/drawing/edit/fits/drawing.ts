// Drawings, as schemas (core/document/schema.ts): what `fits` of an application asks of those in its documents.
import { each, either, flag, later, list, must, one, shape, text, yes, type Props, type Schema } from '../../../document/schema.ts';
import type {
  CellBorders, ChartFrame, Connector, DiagramContent, DiagramDrawn, DiagramFrame, DiagramPoint, Drawing, DrawingTable, DrawingTableCell, DrawingTableRow, DrawingTableStyle, Group, InkDrawing, MediaPlayback, ObjectFrame, Picture,
  Placeholder, Shape, TableFrame, TablePart,
} from '../../model.ts';
import { chart as aChart } from './chart.ts';
import { backdrop, color, effects, fill, frame, image, line, LOOK, look, reference, role, style } from './look.ts';
import { body, font, link, listStyle, plain } from './text.ts';
import { count, level, markup, number } from './values.ts';

const NUMBER = must(number), TEXT = must(text), FRAME = must(frame), COUNT = must(count);

type Base = Omit<InkDrawing, 'type' | 'data' | 'image'>;
const BASE: Props<Base> = {
  id: TEXT, name: text, title: text, description: text, hidden: flag, decorative: flag, frame, link, hoverLink: link, locks: list(text), extra: markup,
  placeholder: shape<Placeholder>({
    type: must(one(
      'title', 'centeredTitle', 'subtitle', 'body', 'object', 'chart', 'table', 'clipArt', 'diagram', 'media', 'picture', 'slideImage', 'date', 'footer', 'header', 'slideNumber',
    )),
    index: number, size: one('full', 'half', 'quarter'), vertical: flag, customPrompt: flag,
  }),
};

const joint = shape<NonNullable<Connector['start']>>({ shape: TEXT, site: COUNT });
const aShape = shape<Shape>({
  type: must(one('shape')), ...BASE, ...LOOK, connector: shape<Connector>({ start: joint, end: joint }), textBox: flag, text: plain, body, listStyle, textFlow: shape<NonNullable<Shape['textFlow']>>({ id: TEXT, part: COUNT }), formula: text,
  backgroundFill: flag, textFrame: frame,
});
const playback = shape<MediaPlayback>({
  kind: must(one('video', 'audio')), media: text, url: text, start: number, end: number, fadeIn: number, fadeOut: number, bookmarks: list(shape<{ readonly name: string; readonly at: number }>({ name: TEXT, at: NUMBER })), extra: markup,
});

// ---- tables ----

const borders = shape<CellBorders>({ left: line, right: line, top: line, bottom: line, insideHorizontal: line, insideVertical: line, diagonalDown: line, diagonalUp: line });
type Look = NonNullable<DrawingTableStyle['parts'][TablePart]>;
const tablePart = shape<Look>({
  text: shape<NonNullable<Look['text']>>({ bold: flag, italic: flag, color, font }), fontRole: role, fill, fillStyle: reference, borders,
  borderStyles: shape<NonNullable<Look['borderStyles']>>(each(['left', 'right', 'top', 'bottom', 'insideHorizontal', 'insideVertical', 'diagonalDown', 'diagonalUp'], reference)),
});
const TABLE_STYLE: Props<DrawingTableStyle> = {
  name: TEXT, background: shape<NonNullable<DrawingTableStyle['background']>>({ fill, effects, style }),
  parts: must(shape<DrawingTableStyle['parts']>(each([
    'whole', 'band1Horizontal', 'band2Horizontal', 'band1Vertical', 'band2Vertical', 'firstRow', 'lastRow', 'firstColumn', 'lastColumn', 'northWest', 'northEast', 'southWest', 'southEast',
  ], tablePart))),
};
export const tableStyle = shape(TABLE_STYLE);
const cell = shape<DrawingTableCell>({ text: must(plain), listStyle, body, fill, borders, rowSpan: count, columnSpan: count, merged: one('across', 'down', 'both'), extra: markup });
const table = shape<DrawingTable>({
  style: text, ownStyle: shape<NonNullable<DrawingTable['ownStyle']>>({ ...TABLE_STYLE, id: TEXT }), rtl: flag, fill, effects, extra: markup,
  parts: shape<NonNullable<DrawingTable['parts']>>({ firstRow: flag, lastRow: flag, firstColumn: flag, lastColumn: flag, bandedRows: flag, bandedColumns: flag }),
  columns: must(list(shape<DrawingTable['columns'][number]>({ id: TEXT, width: NUMBER }))), rows: must(list(shape<DrawingTableRow>({ id: TEXT, height: NUMBER, cells: must(list(cell)) }))),
});

// ---- SmartArt ----

const making = shape<DiagramDrawn['parts']>({ layout: text, style: text, colors: text });
const content = shape<DiagramContent>({
  reversed: flag,
  points: must(list(shape<DiagramPoint>({ id: TEXT, level: must(level), text: must(plain), assistant: yes, branch: one('standard', 'both', 'left', 'right'), look }))),
});

// ---- all of them ----

const drawings = list(later(() => drawing)), chart = later(() => aChart); // which has drawings in it, too
export const drawing: Schema<Drawing> = either(
  aShape,
  shape<Picture>({ type: must(one('picture')), ...BASE, ...LOOK, image: must(image), media: playback }),
  shape<Group>({ type: must(one('group')), ...BASE, fill, effects, inner: FRAME, children: must(drawings), background: backdrop }),
  shape<ChartFrame>({ type: must(one('chart')), ...BASE, chart: must(chart) }),
  shape<TableFrame>({ type: must(one('table')), ...BASE, table: must(table) }),
  shape<DiagramFrame>({
    type: must(one('diagram')), ...BASE, shapes: drawings, content, background: backdrop, parts: must(shape<DiagramFrame['parts']>({ data: text, layout: text, style: text, colors: text, drawing: text })),
    drawn: shape<DiagramDrawn>({ size: shape<NonNullable<DiagramDrawn['size']>>({ width: NUMBER, height: NUMBER }), parts: must(making), content: TEXT }),
  }),
  shape<ObjectFrame>({ type: must(one('object')), ...BASE, program: text, label: text, data: text, url: text, icon: flag, image, instead: aShape, look, chart }),
  shape<InkDrawing>({ type: must(one('ink')), ...BASE, data: TEXT, image }),
);
