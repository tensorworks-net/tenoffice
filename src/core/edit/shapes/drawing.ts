// What shapes, pictures and tables have to be like: core/drawing/model.ts and theme.ts.
import type { Chart } from '../../chart/model.ts';
import type {
  AdjustHandle, AdjustRange, Backdrop, CellBorders, Connector, Coordinate, CustomGeometry, DiagramContent, DiagramDrawn, DiagramPoint, Drawing, DrawingTable, DrawingTableCell, DrawingTableRow, DrawingTableStyle, Effects, Fill, Frame, Geometry,
  GeometryCommand, GeometryPath, GradientFill, ImageChange, ImageFill, Insets, Line, LineEnd, ListStyle, MediaPlayback, PictureEffect, Placeholder, Reflection, Shadow, ShapeLook, ShapeStyle, StyleReference, TextBody, TextField, TextLevel,
} from '../../drawing/model.ts';
import { ARTISTIC_EFFECTS, type ArtisticName } from '../../drawing/picture-effects.ts';
import type { ColorMap, EffectStyle, Theme, ThemeFont } from '../../drawing/theme.ts';
import type { CharacterProps, ParagraphProps } from '../../text/properties.ts';
import type { RichText } from '../../text/text.ts';
import { byType, either, ELEMENT, later, listOf, objectOf, oneOf, only, recordOf, TEXT, tupleOf, WORD, XML, type OfType, type Shape } from './shape.ts';
import { COLOR, COUNT, FONT_LOOKS, INTEGER, LEVEL, LINK, NUMBER } from './text.ts';

// ---- fills and lines ----

export const INSETS = objectOf<Insets>({ left: NUMBER, top: NUMBER, right: NUMBER, bottom: NUMBER }, {});
const NOTHING = objectOf<object>({}, {}), HIDDEN = { hidden: only(true) }, MARK = tupleOf(NUMBER, NUMBER, NUMBER, NUMBER);
// What is computed into pictures.
const PICTURE_EFFECT = byType<PictureEffect>({
  light: objectOf<OfType<PictureEffect, 'light'>>({ brightness: NUMBER, contrast: NUMBER }, HIDDEN),
  temperature: objectOf<OfType<PictureEffect, 'temperature'>>({ kelvin: NUMBER }, HIDDEN),
  saturation: objectOf<OfType<PictureEffect, 'saturation'>>({ amount: NUMBER }, HIDDEN),
  sharpness: objectOf<OfType<PictureEffect, 'sharpness'>>({ amount: NUMBER }, HIDDEN),
  artistic: objectOf<OfType<PictureEffect, 'artistic'>>({ name: only(...Object.keys(ARTISTIC_EFFECTS) as ArtisticName[]) }, { amount: NUMBER, transparency: NUMBER, ...HIDDEN }),
  background: objectOf<OfType<PictureEffect, 'background'>>({ box: INSETS }, { keep: listOf(MARK), drop: listOf(MARK), ...HIDDEN }),
  other: objectOf<OfType<PictureEffect, 'other'>>({ extra: XML }, HIDDEN),
});
export const IMAGE = objectOf<Omit<ImageFill, 'type'>>({}, {
  media: TEXT, url: TEXT, svg: TEXT, crop: INSETS, stretch: INSETS, opacity: NUMBER, dpi: NUMBER, extra: XML,
  layer: objectOf<Exclude<ImageFill['layer'], undefined>>({ effects: listOf(PICTURE_EFFECT) }, { media: TEXT }),
  tile: objectOf<Exclude<ImageFill['tile'], undefined>>({}, { x: NUMBER, y: NUMBER, scaleX: NUMBER, scaleY: NUMBER, align: WORD, flip: WORD }),
  changes: listOf(byType<ImageChange>({
    grayscale: NOTHING, threshold: objectOf<{ at: number }>({ at: NUMBER }, {}), duotone: objectOf<OfType<ImageChange, 'duotone'>>({ colors: listOf(COLOR) }, {}),
    luminance: objectOf<{ brightness: number; contrast: number }>({ brightness: NUMBER, contrast: NUMBER }, {}), recolor: objectOf<OfType<ImageChange, 'recolor'>>({ from: COLOR, to: COLOR }, {}),
  })),
});
export const FILL = byType<Fill>({
  none: NOTHING, group: NOTHING, image: IMAGE,
  solid: objectOf<OfType<Fill, 'solid'>>({ color: COLOR }, {}),
  pattern: objectOf<OfType<Fill, 'pattern'>>({ preset: WORD, foreground: COLOR, background: COLOR }, {}),
  gradient: objectOf<Omit<GradientFill, 'type'>>({ stops: listOf(objectOf<GradientFill['stops'][number]>({ at: NUMBER, color: COLOR }, {})) }, { angle: NUMBER, path: WORD, focus: INSETS, tile: INSETS, flip: WORD }),
});
const LINE_END = objectOf<LineEnd>({ type: only('none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow') }, { width: WORD, length: WORD });
export const LINE = objectOf<Line>({}, {
  fill: FILL, width: NUMBER, dash: either(WORD, listOf(NUMBER)), cap: WORD, join: only('miter', 'round', 'bevel'), miterLimit: NUMBER, compound: WORD, align: WORD, head: LINE_END, tail: LINE_END, extra: XML,
});

const SHADE = { blur: NUMBER, distance: NUMBER, direction: NUMBER }, SKEW = { scaleX: NUMBER, scaleY: NUMBER, skewX: NUMBER, skewY: NUMBER, align: WORD };
const SHADOW = objectOf<Shadow>({ color: COLOR, ...SHADE }, { ...SKEW, preset: NUMBER });
const EFFECT = {
  outerShadow: SHADOW, innerShadow: SHADOW, glow: objectOf<Exclude<Effects['glow'], undefined>>({ radius: NUMBER, color: COLOR }, {}), softEdge: objectOf<{ radius: number }>({ radius: NUMBER }, {}),
  blur: objectOf<Exclude<Effects['blur'], undefined>>({ radius: NUMBER }, {}), overlay: objectOf<Exclude<Effects['overlay'], undefined>>({ fill: FILL }, { blend: WORD }), extra: XML,
  reflection: objectOf<Reflection>({ ...SHADE, startOpacity: NUMBER, endOpacity: NUMBER, startAt: NUMBER, endAt: NUMBER, fadeDirection: NUMBER }, SKEW),
};
export const EFFECTS = objectOf<Effects>({}, EFFECT);

export const REFERENCE = objectOf<StyleReference>({ index: COUNT }, { color: COLOR });
const SHAPE_STYLE = objectOf<ShapeStyle>({}, { line: REFERENCE, fill: REFERENCE, effect: REFERENCE, font: objectOf<Exclude<ShapeStyle['font'], undefined>>({ role: WORD }, { color: COLOR }) });

// ---- geometry ----

export const FRAME = objectOf<Frame>({ x: NUMBER, y: NUMBER, width: NUMBER, height: NUMBER }, { rotation: NUMBER });
const PLACE: Shape<Coordinate> = either(NUMBER, TEXT), ADJUST = recordOf(NUMBER);
const RANGE = objectOf<AdjustRange>({ adjust: TEXT }, { min: PLACE, max: PLACE });
const COMMAND: Shape<GeometryCommand> = either(
  tupleOf(only('moveTo', 'lineTo'), PLACE, PLACE), tupleOf(only('arcTo', 'quadTo'), PLACE, PLACE, PLACE, PLACE), tupleOf(only('cubicTo'), PLACE, PLACE, PLACE, PLACE, PLACE, PLACE), tupleOf(only('close')),
);
const GEOMETRY = oneOf<Geometry>({
  preset: WORD,
  custom: objectOf<CustomGeometry>({
    paths: listOf(objectOf<GeometryPath>({ commands: listOf(COMMAND) }, { width: NUMBER, height: NUMBER, fill: WORD, rule: WORD })),
  }, {
    adjust: ADJUST, guides: listOf(tupleOf(TEXT, TEXT)),
    handles: listOf(byType<AdjustHandle>({
      xy: objectOf<OfType<AdjustHandle, 'xy'>>({ x: PLACE, y: PLACE }, { horizontal: RANGE, vertical: RANGE }),
      polar: objectOf<OfType<AdjustHandle, 'polar'>>({ x: PLACE, y: PLACE }, { radius: RANGE, angle: RANGE }),
    })),
    sites: listOf(objectOf<Exclude<CustomGeometry['sites'], undefined>[number]>({ angle: PLACE, x: PLACE, y: PLACE }, {})),
    textRect: objectOf<Exclude<CustomGeometry['textRect'], undefined>>({ left: PLACE, top: PLACE, right: PLACE, bottom: PLACE }, {}),
  }),
}, { adjust: ADJUST });

export const LOOK = { geometry: GEOMETRY, fill: FILL, line: LINE, effects: EFFECTS, scene3d: XML, blackWhite: WORD };
export const STYLED = { ...LOOK, style: SHAPE_STYLE };

// ---- themes ----

const THEME_FONT = objectOf<ThemeFont>({ latin: TEXT, eastAsian: TEXT, complex: TEXT }, { scripts: recordOf(TEXT), looks: FONT_LOOKS });
const COLORS = objectOf<Theme['colors']>({
  dk1: COLOR, lt1: COLOR, dk2: COLOR, lt2: COLOR, accent1: COLOR, accent2: COLOR, accent3: COLOR, accent4: COLOR, accent5: COLOR, accent6: COLOR, hlink: COLOR, folHlink: COLOR,
}, {});
const THEME = {
  name: TEXT, colors: COLORS, major: THEME_FONT, minor: THEME_FONT, fills: listOf(FILL), lines: listOf(LINE),
  effects: listOf(objectOf<EffectStyle>({}, { ...EFFECT, scene3d: XML })), backgrounds: listOf(FILL),
};
const NAMES = { colorsName: TEXT, fontsName: TEXT, formatsName: TEXT, extra: XML };
export const THEMED = objectOf<Theme>(THEME, NAMES), PART_THEMED = objectOf<Partial<Theme>>({}, { ...THEME, ...NAMES });
export const COLOR_MAP = recordOf(WORD);

// ---- text in shapes ----

export const BODY = objectOf<TextBody>({}, {
  insetLeft: NUMBER, insetTop: NUMBER, insetRight: NUMBER, insetBottom: NUMBER, anchor: WORD, direction: WORD, rotation: NUMBER, columns: COUNT, columnGap: NUMBER, horizontalOverflow: WORD, verticalOverflow: WORD,
  anchorSide: WORD, fit: byType<Exclude<TextBody['fit'], undefined>>({ none: NOTHING, shape: NOTHING, text: objectOf<{ scale?: number; spacing?: number }>({}, { scale: NUMBER, spacing: NUMBER }) }),
  warp: objectOf<Exclude<TextBody['warp'], undefined>>({ preset: WORD }, { adjust: ADJUST }), scene3d: XML, extra: XML,
});

// ---- drawings ----

// What stands among the letters in drawings.
export const EMBEDS = byType<Omit<TextField, 'block'> | { type: 'math'; omml: string; display?: unknown }>({
  field: objectOf<Omit<TextField, 'type' | 'block'>>({ field: TEXT, text: TEXT }, { id: TEXT }), math: objectOf<{ omml: string; display?: unknown }>({ omml: ELEMENT }, { display: either(TEXT, only(true, false)) }),
});
export interface Texts { readonly characters: Shape<CharacterProps>; readonly paragraphs: Shape<ParagraphProps>; readonly text: Shape<RichText> }

export const listStyleOf = ({ characters, paragraphs }: Omit<Texts, 'text'>): Shape<ListStyle> => {
  const level = objectOf<TextLevel>({}, { paragraph: paragraphs, character: characters });
  return objectOf<ListStyle>({ levels: listOf(level) }, { base: level, extra: XML });
};

const BORDERS = objectOf<CellBorders>({}, { left: LINE, right: LINE, top: LINE, bottom: LINE, insideHorizontal: LINE, insideVertical: LINE, diagonalDown: LINE, diagonalUp: LINE });
const tableStyle = (characters: Shape<CharacterProps>) => [
  { name: TEXT, parts: recordOf(objectOf<Exclude<DrawingTableStyle['parts']['whole'], undefined>>({}, {
    text: characters, fontRole: WORD, fill: FILL, fillStyle: REFERENCE, borders: BORDERS, borderStyles: recordOf(REFERENCE),
  })) },
  { background: objectOf<Exclude<DrawingTableStyle['background'], undefined>>({}, { fill: FILL, effects: EFFECTS, style: SHAPE_STYLE }) },
] as const;
export const tableStyleOf = ({ characters }: Pick<Texts, 'characters'>): Shape<DrawingTableStyle> => objectOf<DrawingTableStyle>(...tableStyle(characters));

export function drawingsOf(texts: Texts, charts: (drawings: Shape<Drawing>) => Shape<Chart>): Shape<Drawing> {
  const { characters, text } = texts, listStyle = listStyleOf(texts), [style, others] = tableStyle(characters);
  const cell = objectOf<DrawingTableCell>({ text }, { listStyle, body: BODY, fill: FILL, borders: BORDERS, rowSpan: COUNT, columnSpan: COUNT, merged: WORD, extra: XML });
  const table = objectOf<DrawingTable>({
    columns: listOf(objectOf<DrawingTable['columns'][number]>({ id: TEXT, width: NUMBER }, {})),
    rows: listOf(objectOf<DrawingTableRow>({ id: TEXT, height: NUMBER, cells: listOf(cell) }, {})),
  }, { style: TEXT, ownStyle: objectOf<Exclude<DrawingTable['ownStyle'], undefined>>({ ...style, id: TEXT }, others), parts: NOTHING, fill: FILL, effects: EFFECTS, extra: XML });

  const BASE = {
    name: TEXT, title: TEXT, description: TEXT, frame: FRAME, link: LINK, hoverLink: LINK, locks: listOf(TEXT), extra: XML,
    placeholder: objectOf<Placeholder>({ type: WORD }, { index: INTEGER, size: WORD }),
  };
  const id = { id: TEXT }, site = objectOf<{ shape: string; site: number }>({ shape: TEXT, site: COUNT }, {}), backdrop = objectOf<Backdrop>({}, { fill: FILL, line: LINE, effects: EFFECTS });
  type Of<K> = OfType<Drawing, K>;
  const plain = objectOf<Of<'shape'>>(id, {
    ...BASE, ...STYLED, connector: objectOf<Connector>({}, { start: site, end: site }), text, body: BODY, listStyle, textFlow: objectOf<Exclude<Of<'shape'>['textFlow'], undefined>>({ id: TEXT, part: COUNT }, {}),
    formula: TEXT, textFrame: FRAME,
  });
  const drawings: Shape<Drawing> = later(() => all), list = listOf(drawings), chart = charts(drawings), look = objectOf<ShapeLook>({}, STYLED);
  const parts = objectOf<Of<'diagram'>['parts']>({}, { data: TEXT, layout: TEXT, style: TEXT, colors: TEXT, drawing: TEXT });
  const all = byType<Drawing>({
    shape: plain,
    picture: objectOf<Of<'picture'>>({ ...id, image: IMAGE }, {
      ...BASE, ...STYLED, media: objectOf<MediaPlayback>({ kind: WORD }, {
        media: TEXT, url: TEXT, start: NUMBER, end: NUMBER, fadeIn: NUMBER, fadeOut: NUMBER, bookmarks: listOf(objectOf<{ name: string; at: number }>({ name: TEXT, at: NUMBER }, {})), extra: XML,
      }),
    }),
    group: objectOf<Of<'group'>>({ ...id, inner: FRAME, children: list }, { ...BASE, fill: FILL, effects: EFFECTS, scene3d: XML, background: backdrop }),
    chart: objectOf<Of<'chart'>>({ ...id, chart }, { ...BASE, standIn: objectOf<Exclude<Of<'chart'>['standIn'], undefined>>({ image: IMAGE, of: TEXT }, {}) }),
    table: objectOf<Of<'table'>>({ ...id, table }, BASE),
    diagram: objectOf<Of<'diagram'>>({ ...id, parts }, {
      ...BASE, shapes: list, background: backdrop, drawn: objectOf<DiagramDrawn>({ parts, content: TEXT }, { shapes: TEXT, size: objectOf<{ width: number; height: number }>({ width: NUMBER, height: NUMBER }, {}) }),
      content: objectOf<DiagramContent>({ points: listOf(objectOf<DiagramPoint>({ id: TEXT, level: LEVEL, text }, { branch: WORD, look })) }, {}),
    }),
    object: objectOf<Of<'object'>>(id, { ...BASE, program: TEXT, label: TEXT, data: TEXT, url: TEXT, image: IMAGE, instead: plain, look, chart, chartMark: TEXT, follows: WORD }),
    ink: objectOf<Of<'ink'>>({ ...id, data: TEXT }, { ...BASE, image: IMAGE }),
  });
  return drawings;
}
