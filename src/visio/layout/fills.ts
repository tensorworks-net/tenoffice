// What a shape is filled with. A pattern is a color, a hatching in two colors, or, from 25 on, the shading from one color to
// another that Visio had before it had gradients with stops.
import { resolveColor, type Color, type Rgba } from '../../core/color.ts';
import type { Fill, GradientFill, Insets } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { placeOf } from '../formula/parse.ts';
import { colorAt } from '../resolve/colors.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { themeStops } from '../resolve/theme.ts';

export const HATCHES = ('upDiag cross diagCross dnDiag horz vert pct75 pct50 pct30 pct10 pct5 narHorz dkVert dkDnDiag dkUpDiag pct60 pct70 ltHorz ltVert ltDnDiag ltUpDiag smGrid trellis').split(' '); // from 2 on

const BLACK: Color = { rgb: '000000' }, WHITE: Color = { rgb: 'FFFFFF' };
const spot = (left: number, top: number): Insets => ({ left, top, right: 1 - left, bottom: 1 - top });
type Shading = Partial<GradientFill> & { readonly both?: true };

const SHADINGS: readonly Shading[] = [      // from 25 on, from the first color to the second. `both`: and back
  { angle: 0 }, { angle: 0, both: true }, { angle: 180 }, { angle: 90 }, { angle: 90, both: true }, { angle: 270 },
  { path: 'rect', focus: spot(0, 0) }, { path: 'rect', focus: spot(1, 0) }, { path: 'rect', focus: spot(0, 1) }, { path: 'rect', focus: spot(1, 1) }, { path: 'rect', focus: spot(0.5, 0.5) },
  { path: 'circle', focus: spot(0, 0) }, { path: 'circle', focus: spot(1, 0) }, { path: 'circle', focus: spot(0, 1) }, { path: 'circle', focus: spot(1, 1) }, { path: 'circle', focus: spot(0.5, 0.5) },
];
export const DIRECTIONS: readonly (readonly [path: 'circle' | 'rect', x: number, y: number])[] = [ // from 1 on
  ['circle', 1, 1], ['circle', 0, 1], ['circle', 0.5, 0.5], ['circle', 0.5, 0], ['circle', 0.5, 1], ['circle', 1, 0], ['circle', 0, 0], ['rect', 1, 1], ['rect', 0, 1], ['rect', 0.5, 0.5], ['rect', 1, 0], ['rect', 0, 0],
];

function hasDeletions(view: SheetView, section: string): boolean {
  return view.levels.some((level) => {
    const own = entryOf(level.sections, section);
    return own && (own.deleted || Object.values(own.rows).some((row) => row.deleted));
  });
}

// An explicitly emptied gradient section prevents the whole outline
// from being drawn, including its other paint.
export function emptyGradient(view: SheetView): boolean {
  return (view.is('FillGradientEnabled') && hasDeletions(view, 'FillGradient') && !view.rows('FillGradient').length)
    || (view.is('LineGradientEnabled') && hasDeletions(view, 'LineGradient') && !view.rows('LineGradient').length);
}

export function gradientOf(view: SheetView, kind: 'Fill' | 'Line'): GradientFill | undefined {
  if (!view.is(`${kind}GradientEnabled`)) return undefined;
  const section = `${kind}Gradient`, rows = view.rows(section);
  // With no section Visio takes the stops of the style or theme, falling
  // back to white. Deleting all but one of the rows turns the paint off.
  if (rows.length < 2 && hasDeletions(view, section)) return undefined;
  const theirs = rows.length ? undefined : themeStops(view, kind) ?? [{ at: 0, color: WHITE }];
  const stops = theirs ?? rows.flatMap((row) => { const color = colorAt(view, placeOf('GradientStopColor', section, row), placeOf('GradientStopColorTrans', section, row)); return color ? [{ at: view.number(placeOf('GradientStopPosition', section, row)), color }] : []; });
  if (!stops.length) return undefined;
  const code = view.number(`${kind}GradientDir`), direction = DIRECTIONS[(kind === 'Line' && code === 13 ? 3 : code) - 1];
  const common = { type: 'gradient', stops: [...stops].sort((a, b) => a.at - b.at), rotateWithShape: view.number('RotateGradientWithShape', 1) !== 0 } as const;
  if (direction) return { ...common, path: direction[0], focus: spot(direction[1], direction[2]) };
  if (code === 13) return { ...common, path: 'shape' };
  const degrees = Math.round(view.number(`${kind}GradientAngle`) * 180 / Math.PI * 1e9) / 1e9;
  return { ...common, angle: (degrees % 360 + 360) % 360 };
}

export function fillOf(view: SheetView): Fill | undefined {
  if (view.is('FillGradientEnabled')) return gradientOf(view, 'Fill');
  const pattern = view.number('FillPattern');
  if (!pattern) return undefined;
  const front = colorAt(view, 'FillForegnd', 'FillForegndTrans') ?? WHITE;
  if (pattern === 1) return { type: 'solid', color: front };
  const back = colorAt(view, 'FillBkgnd', 'FillBkgndTrans') ?? WHITE, hatch = HATCHES[pattern - 2], shading = SHADINGS[pattern - 25];
  if (hatch) return { type: 'pattern', preset: hatch, foreground: front, background: back };
  if (!shading) return { type: 'solid', color: front };
  const { both, ...way } = shading;
  return { type: 'gradient', stops: both ? [{ at: 0, color: back }, { at: 0.5, color: front }, { at: 1, color: back }] : [{ at: 0, color: front }, { at: 1, color: back }], rotateWithShape: true, ...way };
}

export const lineColorOf = (view: SheetView): Rgba => resolveColor(colorAt(view, 'LineColor', 'LineColorTrans') ?? BLACK);
