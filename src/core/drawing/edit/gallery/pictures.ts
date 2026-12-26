// The 28 styles for pictures that Office's gallery offers, in its order: a frame, a shadow, the form it is cut to and how
// it stands in space. The numbers are those that Word writes when somebody picks one.
import type { Color } from '../../../color.ts';
import type { Effects, Fill, Geometry, Line, Shadow, ShapeLook } from '../../model.ts';
import type { Choice } from './choice.ts';

export interface PictureChoice extends Choice {
  readonly look: Required<Pick<ShapeLook, 'geometry'>> & Pick<ShapeLook, 'fill' | 'line' | 'effects' | 'scene3d'>;
}

const RECT: Geometry = { preset: 'rect' }, OVAL: Geometry = { preset: 'ellipse' };
const rounded = (adj: number): Geometry => ({ preset: 'roundRect', adjust: { adj } });

const solid = (rgb: string, shade?: number): Fill => ({ type: 'solid', color: { rgb, ...(shade !== undefined && { changes: [['shade', shade]] }) } });
const MAT = solid('FFFFFF', 0.85);         // behind a picture that is transparent
const NO_LINE: Line = { fill: { type: 'none' } };
const mitered = (rgb: string, width: number, more: Partial<Line> = {}): Line => ({ fill: solid(rgb), width, cap: 'square', join: 'miter', miterLimit: 8, ...more });
const round = (rgb: string, width: number, more: Partial<Line> = {}): Line => ({ fill: solid(rgb), width, cap: 'round', ...more });
const DASH = { dash: 'solid' } as const;

const color = (rgb: string, alpha: number): Color => ({ rgb, ...(alpha < 1 && { changes: [['alpha', alpha]] }) });
const shadow = (alpha: number, blur: number, distance = 0, direction = 0, more: Partial<Shadow> = {}): Effects =>
  ({ outerShadow: { color: color('000000', alpha), blur, distance, direction, align: 'tl', rotateWithShape: false, ...more } });
const inner = (blur: number): Effects => ({ innerShadow: { color: { rgb: '000000' }, blur, distance: 0, direction: 0 } });
const soft: Effects = { softEdge: { radius: 8.858 } };
const reflected = (startOpacity: number, endAt: number): Effects => ({ reflection: {
  blur: 1, distance: 0.394, direction: 90, startOpacity, startAt: 0, endOpacity: 0, endAt, fadeDirection: 90, scaleY: -1, align: 'bl', rotateWithShape: false,
} });

// Angles in degrees, lengths in points; files count in 60,000ths and in EMU.
type Turn = readonly [lat: number, lon: number, rev: number];
const turned = ([lat, lon, rev]: Turn): string => `<a:rot lat="${lat * 60000}" lon="${lon * 60000}" rev="${rev * 60000}"/>`;
const element = (name: string, inside: string): string => (inside ? `<a:${name}>${inside}</a:${name.split(' ')[0]!}>` : `<a:${name}/>`);
const colored = (name: string, rgb: string | undefined): string => (rgb ? `<a:${name}><a:srgbClr val="${rgb}"/></a:${name}>` : '');
interface Body {
  readonly bevel: readonly [width: number | undefined, height: number, form?: string];
  readonly depth?: number;
  readonly side?: string;                  // the color of its depth
  readonly contour?: number;
  readonly edge?: string;                  // and that of its contour
  readonly material?: string;
}
const space = (camera: string, light: string, { bevel: [width, height, form], depth, side, contour, edge, material }: Body, looks?: Turn, shines?: Turn): string =>
  `<a:scene3d>${element(`camera prst="${camera}"${camera === 'perspectiveFront' ? ' fov="5400000"' : ''}`, looks ? turned(looks) : '')}`
  + `${element(`lightRig rig="${light}" dir="t"`, shines ? turned(shines) : '')}</a:scene3d>`
  + `<a:sp3d${depth ? ` extrusionH="${depth * 12700}"` : ''}${contour ? ` contourW="${contour * 12700}"` : ''}${material ? ` prstMaterial="${material}"` : ''}>`
  + `<a:bevelT${width ? ` w="${width * 12700}"` : ''} h="${height * 12700}"${form ? ` prst="${form}"` : ''}/>${colored('extrusionClr', side)}${colored('contourClr', edge)}</a:sp3d>`;

const FRONT = 'orthographicFront';
const thin = space(FRONT, 'twoPt', { bevel: [2, 1.5], edge: 'FFFFFF' }, undefined, [0, 0, 120]);
const cardboard = space(FRONT, 'twoPt', { bevel: [4, 1.3], contour: 0.5, edge: 'C0C0C0' }, undefined, [0, 0, 130]);
const metal = (side: string, light: number): string => space('perspectiveFront', 'threePt', { bevel: [24, 12, 'hardEdge'], depth: 2, side }, undefined, [0, 0, light]);
const glass = (contour?: number): string => space(FRONT, 'threePt', { bevel: [undefined, 3], edge: 'C0C0C0', ...(contour && { contour }) }, undefined, [0, 0, 45]);

const STYLES: readonly (readonly [name: string, geometry: Geometry, line: Line, effects: Effects, scene3d?: string, fill?: Fill])[] = [
  ['Simple Frame, White', RECT, mitered('FFFFFF', 7), shadow(0.4, 4.331, 1.417, 90), thin, MAT],
  ['Beveled Matte, White', RECT, round('FFFFFF', 15), shadow(0.41, 3.937), cardboard, MAT],
  ['Metal Frame', RECT, mitered('C8C6BD', 15, DASH), shadow(0.43, 20, 0, 0, { align: 'bl' }), metal('000000', 35)],
  ['Drop Shadow Rectangle', RECT, NO_LINE, shadow(0.65, 23, 11, 45, { color: color('333333', 0.65) })],
  ['Reflected Rounded Rectangle', rounded(8594), NO_LINE, reflected(0.38, 0.28), undefined, MAT],
  ['Soft Edge Rectangle', RECT, NO_LINE, soft],
  ['Double Frame, Black', RECT, mitered('000000', 18, { ...DASH, compound: 'thickThin' }), inner(6)],
  ['Thick Matte, Black', RECT, mitered('000000', 35), shadow(0.4, 20, 15, 45, { scaleY: 0.9, align: 'bl' }), undefined, solid('000000', 0.95)],
  ['Simple Frame, Black', RECT, mitered('000000', 3, DASH), shadow(0.43, 4, 3, 45)],
  ['Beveled Oval, Black', OVAL, round('333333', 5), { outerShadow: { color: color('000000', 0.22), blur: 30, distance: 23, direction: 90, scaleX: -0.8, scaleY: -0.18, rotateWithShape: false } },
    space(FRONT, 'contrasting', { bevel: [7.5, 2.5], contour: 0.6, edge: '333333' }, undefined, [0, 0, 50])],
  ['Compound Frame, Black', RECT, mitered('000000', 7, { ...DASH, compound: 'thickThin' }), inner(6)],
  ['Moderate Frame, Black', RECT, mitered('000000', 10), shadow(0.4, 4.5, 4, 45)],
  ['Center Shadow Rectangle', RECT, NO_LINE, shadow(0.7, 15)],
  ['Rounded Diagonal Corner, White', { preset: 'round2DiagRect', adjust: { adj1: 16667, adj2: 0 } }, mitered('FFFFFF', 7), shadow(0.43, 20)],
  ['Snip Diagonal Corner, White', { preset: 'snip2DiagRect' }, mitered('FFFFFF', 7), shadow(0.45, 7), thin, MAT],
  ['Moderate Frame, White', RECT, mitered('FFFFFF', 15), shadow(0.4, 4.331, 1.417, 90), thin, MAT],
  ['Rotated, White', RECT, mitered('FFFFFF', 15), shadow(0.3, 5.118, 4, 215, { skewX: 3.25, skewY: 2.417 }),
    space(FRONT, 'twoPt', { bevel: [2, 1.5], contour: 1, edge: '969696' }, [0, 0, 6], [0, 0, 120]), MAT],
  ['Perspective Shadow, White', RECT, round('FFFFFF', 10), shadow(0.2, 6, 7.5, 175, { scaleX: 0.97, scaleY: 0.23, skewX: 15, align: 'br' }), cardboard],
  ['Relaxed Perspective, White', RECT, mitered('FDFDFD', 8), shadow(0.2, 4.5, 2.953, 126, { scaleY: 0.98, skewX: 1.833, skewY: 3.333 }),
    space('perspectiveRelaxed', 'twoPt', { bevel: [1.8, 1], edge: 'FFFFFF', material: 'matte' }, [316, 0, 0], [0, 0, 120]), MAT],
  ['Soft Edge Oval', OVAL, NO_LINE, soft],
  ['Bevel Rectangle', rounded(16667), NO_LINE, shadow(0.4, 6, 3, 130), space(FRONT, 'contrasting', { bevel: [30, 9, 'relaxedInset'], edge: '969696', material: 'plastic' }, undefined, [0, 0, 70])],
  ['Bevel Perspective', rounded(16667), NO_LINE, shadow(0.3, 12, 0.945, 15, { scaleY: 0.98, skewX: 1.833, skewY: 3.333 }),
    space('perspectiveRelaxed', 'threePt', { bevel: [8, 8], contour: 0.5, edge: '969696', material: 'matte' }, [330, 20, 347])],
  ['Reflected Perspective Right', RECT, NO_LINE, reflected(0.3, 0.3), space('perspectiveContrastingLeftFacing', 'threePt', { bevel: [5, 4] }, [5, 330, 0], [0, 0, 45])],
  ['Bevel Perspective Left, White', RECT, round('FFFFFF', 15), shadow(0.33, 2.85, 1, 190),
    space('perspectiveContrastingLeftFacing', 'soft', { bevel: [5, 4], contour: 1, edge: 'C0C0C0', material: 'matte' }, [9, 35, 0]), MAT],
  ['Reflected Bevel, White', rounded(4167), mitered('EAEAEA', 6), reflected(0.33, 0.28), glass(0.5), solid('FFFFFF')],
  ['Reflected Bevel, Black', rounded(4167), mitered('292929', 6), reflected(0.28, 0.28), glass(), solid('FFFFFF')],
  ['Metal Rounded Rectangle', rounded(11111), round('C8C6BD', 15, DASH), shadow(0.45, 8, 4, 120), metal('FFFFFF', 320)],
  ['Metal Oval', OVAL, round('C8C6BD', 15, DASH), shadow(1, 10, 0, 0, { align: 'bl' }), metal('000000', 320)],
];

export const PICTURE_STYLES: readonly PictureChoice[] = STYLES.map(([name, geometry, line, effects, scene3d, fill]) =>
  ({ name, look: { geometry, line, effects, ...(scene3d && { scene3d }), ...(fill && { fill }) } }));
