// What a shape is filled with. A pattern is a color, a hatching in two colors, or, from 25 on, the shading from one color to
// another that Visio had before it had gradients with stops.
import { resolveColor, type Color, type Rgba } from '../../core/color.ts';
import type { Fill, GradientFill, Insets } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { placeOf } from '../formula/parse.ts';
import { THEMED } from '../model.ts';
import { gradientLevels } from '../resolve/cascade.ts';
import { colorAt, plainColor } from '../resolve/colors.ts';
import { CUSTOM } from '../resolve/patterns.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { themeStops } from '../resolve/theme.ts';
import type { LayerPaint } from './layers.ts';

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

type Kind = 'Fill' | 'Line';
interface Stops {
  readonly keys: readonly string[];
  readonly themed?: GradientFill['stops'];
  readonly deleted: boolean;
}

// A style can keep ten THEMEVAL rows ready for use even when the
// selected format has only two stops. Merge by index, leaving unused
// placeholders out, and respect explicit deletions on the way down.
const selections = new WeakMap<SheetView, Partial<Record<Kind, Stops>>>();
export function gradientRows(view: SheetView, kind: Kind): Stops {
  let saved = selections.get(view);
  if (!saved) selections.set(view, saved = {});
  if (saved[kind]) return saved[kind];
  const section = `${kind}Gradient`, levels = gradientLevels(view.levels, view.page.common.styles, kind === 'Fill' ? 'fillStyle' : 'lineStyle');
  const themed = themeStops(view, kind), keys = new Set<string>(themed?.map((_, i) => String(i)));
  let deleted = false;
  for (let i = levels.length - 1; i >= 0; i--) {
    const own = entryOf(levels[i]!.sections, section);
    if (!own) continue;
    if (own.deleted) {
      keys.clear();
      deleted = true;
      continue;
    }
    for (const [key, row] of Object.entries(own.rows)) {
      if (row.deleted) {
        keys.delete(key);
        deleted = true;
      } else if (entryOf(row.cells, 'GradientStopColor')?.value === THEMED && !themed?.[Number(key)]) {
        keys.delete(key);
      } else keys.add(key);
    }
  }
  const result = { keys: [...keys].sort((a, b) => Number(a) - Number(b)), ...(themed && { themed }), deleted };
  saved[kind] = result;
  return result;
}

// An explicitly emptied gradient section prevents the whole outline
// from being drawn, including its other paint.
export function emptyGradient(view: SheetView): boolean {
  for (const kind of ['Fill', 'Line'] as const) if (view.is(`${kind}GradientEnabled`)) {
    const { keys, deleted } = gradientRows(view, kind);
    if (deleted && !keys.length) return true;
  }
  return false;
}

export function gradientOf(view: SheetView, kind: Kind): GradientFill | undefined {
  if (!view.is(`${kind}GradientEnabled`)) return undefined;
  const section = `${kind}Gradient`, { keys, themed, deleted } = gradientRows(view, kind);
  // With no section Visio takes the stops of the style or theme, falling
  // back to white. Deleting all but one of the rows turns the paint off.
  if (keys.length < 2 && deleted) return undefined;
  const stops: GradientFill['stops'][number][] = [];
  if (!keys.length) stops.push({ at: 0, color: WHITE });
  for (const row of keys) {
    const fallback = themed?.[Number(row)], through = placeOf('GradientStopColorTrans', section, row);
    const own = colorAt(view, placeOf('GradientStopColor', section, row));
    const base = own ?? fallback?.color;
    if (!base) continue;
    const clear = view.number(through, fallback?.color.changes ? 1 - resolveColor(fallback.color)[3] : 0);
    const color: Color = clear > 0 ? { ...base, changes: [['alpha', Math.max(0, 1 - clear)]] } : base.changes ? { ...base, changes: [] } : base;
    const at = view.number(placeOf('GradientStopPosition', section, row), fallback?.at ?? 0);
    if (stops.length && at < stops[stops.length - 1]!.at) return undefined;
    stops.push({ at, color });
  }
  if (!stops.length) return undefined;
  const code = view.number(`${kind}GradientDir`), direction = DIRECTIONS[(kind === 'Line' && code === 13 ? 3 : code) - 1];
  const common = { type: 'gradient', stops, rotateWithShape: view.number('RotateGradientWithShape', 1) !== 0 } as const;
  if (direction) return { ...common, path: direction[0], focus: spot(direction[1], direction[2]) };
  if (code === 13) return { ...common, path: 'shape' };
  const degrees = Math.round(view.number(`${kind}GradientAngle`) * 180 / Math.PI * 1e9) / 1e9;
  return { ...common, angle: (degrees % 360 + 360) % 360 };
}

export function fillOf(view: SheetView, layer?: LayerPaint): Fill | undefined {
  const pattern = view.number('FillPattern');
  if (layer) {
    const hatch = HATCHES[pattern - 2], paper = plainColor(layer.paper);
    if (view.is('FillGradientEnabled')) return { type: 'solid', color: paper };
    if (!pattern) return undefined;
    if (hatch) return { type: 'pattern', preset: hatch, foreground: plainColor(layer.ink), background: paper };
    // When a custom pattern cannot be drawn its fallback is the pattern color.
    return { type: 'solid', color: pattern === CUSTOM ? plainColor(layer.ink) : paper };
  }
  if (view.is('FillGradientEnabled')) return gradientOf(view, 'Fill');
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
