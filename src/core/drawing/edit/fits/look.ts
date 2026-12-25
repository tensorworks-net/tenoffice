// What drawings look like, as schemas (core/document/schema.ts).
import type { Color, ColorChange, ThemeColorName } from '../../../color.ts';
import { either, flag, list, must, named, one, shape, text, tuple, yes, type Props, type Schema } from '../../../document/schema.ts';
import type { Blend } from '../../../paint/scene.ts';
import type {
  AdjustHandle, AdjustRange, Backdrop, Coordinate, CustomGeometry, Effects, Fill, Frame, Geometry, GeometryPath, GradientFill, ImageChange, ImageFill, Insets, Line, LineEnd, Reflection, Shadow, ShapeLook, ShapeStyle,
  StyleReference,
} from '../../model.ts';
import { count, markup, number } from './values.ts';

const NUMBER = must(number), TEXT = must(text);

// ---- colors ----

export const SLOTS = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'] as const;
export const COLOR_NAMES = [...SLOTS, 'tx1', 'bg1', 'tx2', 'bg2', 'phClr'] as const;

interface Changed { readonly changes?: readonly ColorChange[] }
export const changes: Schema<readonly ColorChange[]> = list(tuple(text, number));
export const color: Schema<Color> = either(
  shape<{ readonly rgb: string } & Changed>({ rgb: TEXT, changes }), shape<{ readonly theme: ThemeColorName } & Changed>({ theme: must(one(...COLOR_NAMES)), changes }),
  shape<{ readonly system: string; readonly rgb: string } & Changed>({ system: TEXT, rgb: TEXT, changes }), shape<{ readonly preset: string } & Changed>({ preset: TEXT, changes }),
  shape<{ readonly indexed: number } & Changed>({ indexed: NUMBER, changes }), shape<{ readonly auto: true } & Changed>({ auto: must(yes), changes }),
);
const COLOR = must(color);

// ---- places and outlines ----

const FRAME: Props<Frame> = { x: NUMBER, y: NUMBER, width: NUMBER, height: NUMBER, rotation: number, flipH: flag, flipV: flag };
export const frame = shape(FRAME);
const insets = shape<Insets>({ left: NUMBER, top: NUMBER, right: NUMBER, bottom: NUMBER });

const coordinate: Schema<Coordinate> = either(number, text), COORDINATE = must(coordinate), range = shape<AdjustRange>({ adjust: TEXT, min: coordinate, max: coordinate });
export const adjust = named(number);
const path = shape<GeometryPath>({
  width: number, height: number, fill: one('norm', 'none', 'lighten', 'lightenLess', 'darken', 'darkenLess'), stroke: flag,
  commands: must(list(either(
    tuple(one('moveTo', 'lineTo'), coordinate, coordinate), tuple(one('arcTo'), coordinate, coordinate, coordinate, coordinate), tuple(one('quadTo'), coordinate, coordinate, coordinate, coordinate),
    tuple(one('cubicTo'), coordinate, coordinate, coordinate, coordinate, coordinate, coordinate), tuple(one('close')),
  ))),
});
const custom = shape<CustomGeometry>({
  adjust, guides: list(tuple(text, text)), paths: must(list(path)),
  handles: list<AdjustHandle>(either(
    shape<Extract<AdjustHandle, { type: 'xy' }>>({ type: must(one('xy')), x: COORDINATE, y: COORDINATE, horizontal: range, vertical: range }),
    shape<Extract<AdjustHandle, { type: 'polar' }>>({ type: must(one('polar')), x: COORDINATE, y: COORDINATE, radius: range, angle: range }),
  )),
  sites: list(shape<NonNullable<CustomGeometry['sites']>[number]>({ angle: COORDINATE, x: COORDINATE, y: COORDINATE })),
  textRect: shape<NonNullable<CustomGeometry['textRect']>>({ left: COORDINATE, top: COORDINATE, right: COORDINATE, bottom: COORDINATE }),
});
export const geometry: Schema<Geometry> = either(shape<Extract<Geometry, { preset: string }>>({ preset: TEXT, adjust }), shape<Extract<Geometry, { custom: CustomGeometry }>>({ custom: must(custom) }));

// ---- fills and lines ----

const imageChange: Schema<ImageChange> = either(
  shape<Extract<ImageChange, { type: 'grayscale' }>>({ type: must(one('grayscale')) }),
  shape<Extract<ImageChange, { type: 'threshold' }>>({ type: must(one('threshold')), at: NUMBER }),
  shape<Extract<ImageChange, { type: 'duotone' }>>({ type: must(one('duotone')), colors: must(tuple(color, color)) }),
  shape<Extract<ImageChange, { type: 'luminance' }>>({ type: must(one('luminance')), brightness: NUMBER, contrast: NUMBER }),
  shape<Extract<ImageChange, { type: 'recolor' }>>({ type: must(one('recolor')), from: COLOR, to: COLOR }),
);
const flip = one('none', 'x', 'y', 'xy');
export const image = shape<ImageFill>({
  type: must(one('image')), media: text, url: text, svg: text, crop: insets, stretch: insets, rotateWithShape: flag, opacity: number, changes: list(imageChange), dpi: number, extra: markup,
  tile: shape<NonNullable<ImageFill['tile']>>({ x: number, y: number, scaleX: number, scaleY: number, align: text, flip }),
});
export const fill: Schema<Fill> = either(
  shape<Extract<Fill, { type: 'none' }>>({ type: must(one('none')) }), shape<Extract<Fill, { type: 'solid' }>>({ type: must(one('solid')), color: COLOR }),
  shape<GradientFill>({
    type: must(one('gradient')), stops: must(list(shape<GradientFill['stops'][number]>({ at: NUMBER, color: COLOR }))), angle: number, scaled: flag, path: one('circle', 'rect', 'shape'), focus: insets, rotateWithShape: flag,
    tile: insets, flip,
  }),
  shape<Extract<Fill, { type: 'pattern' }>>({ type: must(one('pattern')), preset: TEXT, foreground: COLOR, background: COLOR }), image, shape<Extract<Fill, { type: 'group' }>>({ type: must(one('group')) }),
);
const size = one('small', 'medium', 'large'), end = shape<LineEnd>({ type: must(one('none', 'triangle', 'stealth', 'diamond', 'oval', 'arrow')), width: size, length: size });
export const line = shape<Line>({
  fill, width: number, dash: either(text, list(number)), cap: one('flat', 'round', 'square'), join: one('miter', 'round', 'bevel'), miterLimit: number, compound: one('single', 'double', 'thickThin', 'thinThick', 'triple'),
  align: one('center', 'inside'), head: end, tail: end, extra: markup,
});

// ---- effects and styles ----

const SHADE: Props<Omit<Shadow, 'color'>> = { blur: NUMBER, distance: NUMBER, direction: NUMBER, scaleX: number, scaleY: number, skewX: number, skewY: number, align: text, rotateWithShape: flag };
const shadow = shape<Shadow>({ color: COLOR, ...SHADE });
export const EFFECTS: Props<Effects> = {
  outerShadow: shadow, innerShadow: shadow, glow: shape<NonNullable<Effects['glow']>>({ radius: NUMBER, color: COLOR }), softEdge: shape<NonNullable<Effects['softEdge']>>({ radius: NUMBER }),
  blur: shape<NonNullable<Effects['blur']>>({ radius: NUMBER, grow: flag }), extra: markup,
  reflection: shape<Reflection>({ ...SHADE, startOpacity: NUMBER, endOpacity: NUMBER, startAt: NUMBER, endAt: NUMBER, fadeDirection: NUMBER }),
  overlay: shape<NonNullable<Effects['overlay']>>({ fill: must(fill), blend: one<Blend>('multiply', 'screen', 'darken', 'lighten') }),
};
export const effects = shape(EFFECTS);
export const role = one('major', 'minor', 'none');
export const reference = shape<StyleReference>({ index: must(count), color });
export const style = shape<ShapeStyle>({ line: reference, fill: reference, effect: reference, font: shape<NonNullable<ShapeStyle['font']>>({ role: must(role), color }) });
export const LOOK: Props<ShapeLook> = { geometry, fill, line, effects, style, scene3d: markup, blackWhite: text };
export const look = shape(LOOK);
export const backdrop = shape<Backdrop>({ fill, line, effects });
