// The shapes and text warps that DrawingML knows by name. Their definitions are large, so they are loaded only where
// something is to be drawn; without them every preset is a rectangle, or a line if it is one.
import { entryOf } from '../../entries.ts';
import type { AdjustHandle, AdjustRange, Coordinate, CustomGeometry, Geometry, GeometryCommand, GeometryPath } from '../model.ts';

export interface Presets {
  shape(name: string): CustomGeometry | undefined;
  warp(name: string): CustomGeometry | undefined;
}

let loading: Promise<Presets> | undefined;

export const loadPresets = (): Promise<Presets> => loading ??= (async () => {
  const [{ PRESET_SHAPES }, { PRESET_WARPS }] = await Promise.all([import('./preset-shapes.ts'), import('./preset-warps.ts')]);
  return { shape: library(PRESET_SHAPES), warp: library(PRESET_WARPS) };
})();

const library = (definitions: Readonly<Record<string, string>>): ((name: string) => CustomGeometry | undefined) => {
  const parsed = new Map<string, CustomGeometry>();
  return (name) => {
    let geometry = parsed.get(name);
    if (!geometry && Object.hasOwn(definitions, name)) parsed.set(name, geometry = parseDefinition(entryOf(definitions, name)!));
    return geometry;
  };
};

const RECTANGLE: CustomGeometry = {
  sites: [{ angle: '3cd4', x: 'hc', y: 't' }, { angle: 'cd2', x: 'l', y: 'vc' }, { angle: 'cd4', x: 'hc', y: 'b' }, { angle: 0, x: 'r', y: 'vc' }],
  paths: [{ commands: [['moveTo', 'l', 't'], ['lineTo', 'r', 't'], ['lineTo', 'r', 'b'], ['lineTo', 'l', 'b'], ['close']] }],
};
const LINE: CustomGeometry = { paths: [{ fill: 'none', commands: [['moveTo', 'l', 't'], ['lineTo', 'r', 'b']] }] };

const customized = new WeakMap<Geometry, CustomGeometry>();

// Any geometry as it is drawn out, with its own adjustments in place of the preset's: also what editing the points of a
// preset starts from.
export function toCustom(geometry: Geometry | undefined, presets?: Presets): CustomGeometry {
  if (!geometry) return RECTANGLE;
  if ('custom' in geometry) return geometry.custom;
  const { preset, adjust } = geometry;
  const definition = presets?.shape(preset) ?? (/^line$|^\w+Connector\d$/.test(preset) ? LINE : RECTANGLE);
  if (!adjust) return definition;
  let custom = customized.get(geometry);
  if (!custom) customized.set(geometry, custom = { ...definition, adjust: { ...definition.adjust, ...adjust } });
  return custom;
}

// The corners of these are never rounded in PowerPoint, whatever their lines say (all presets were asked, with thick lines).
const POINTED: ReadonlySet<string> = new Set([
  'bentUpArrow', 'chevron', 'cube', 'downArrow', 'ellipseRibbon', 'ellipseRibbon2', 'leftArrowCallout', 'leftRightArrowCallout', 'leftUpArrow',
  'mathEqual', 'mathMinus', 'mathMultiply', 'mathNotEqual', 'mathPlus', 'moon', 'notchedRightArrow', 'plus', 'quadArrowCallout', 'rightArrow',
  'star4', 'star5', 'star8', 'star10', 'star12', 'star16', 'star24', 'star32', 'stripedRightArrow', 'upArrow', 'upDownArrow', 'upDownArrowCallout',
]);
export const isPointed = (geometry: Geometry | undefined): boolean => geometry !== undefined && 'preset' in geometry && POINTED.has(geometry.preset);

// ---- the short form that tools/geometry/presets.ts writes ----

const split = (text: string, by: string): string[] => (text ? text.split(by) : []);
const coordinate = (text: string): Coordinate => (/^-?\d+$/.test(text) ? Number(text) : text);

const LETTERS: Readonly<Record<string, readonly [name: GeometryCommand[0], operands: number]>> = {
  M: ['moveTo', 2], L: ['lineTo', 2], A: ['arcTo', 4], Q: ['quadTo', 4], C: ['cubicTo', 6], Z: ['close', 0],
};

export function parseDefinition(text: string): CustomGeometry {
  const [adjust = '', guides = '', handles = '', sites = '', rect = '', paths = ''] = text.split('|');
  const [left, top, right, bottom] = split(rect, ' ').map(coordinate);
  return {
    adjust: Object.fromEntries(split(adjust, ';').map((guide) => guide.split(' ')).map(([name, value]) => [name, Number(value)])),
    guides: split(guides, ';').map((guide) => [guide.slice(0, guide.indexOf(' ')), guide.slice(guide.indexOf(' ') + 1)]),
    handles: split(handles, ';').map(parseHandle),
    sites: split(sites, ';').map((site) => site.split(' ').map(coordinate)).map(([angle, x, y]) => ({ angle: angle!, x: x!, y: y! })),
    ...(bottom !== undefined && { textRect: { left: left!, top: top!, right: right!, bottom } }),
    paths: split(paths, ';').map(parsePath),
  };
}

function parseHandle(text: string): AdjustHandle {
  const [x, y, type, first, firstMin, firstMax, second, secondMin, secondMax] = text.split(' ') as [string, string, ...string[]];
  const range = (adjust = '-', min = '-', max = '-'): AdjustRange | undefined => (adjust === '-' ? undefined : { adjust, min: coordinate(min), max: coordinate(max) });
  const one = range(first, firstMin, firstMax), other = range(second, secondMin, secondMax);
  const at = { x: coordinate(x), y: coordinate(y) };
  return type === 'polar'
    ? { ...at, type, ...(one && { radius: one }), ...(other && { angle: other }) }
    : { ...at, type: 'xy', ...(one && { horizontal: one }), ...(other && { vertical: other }) };
}

function parsePath(text: string): GeometryPath {
  const [fill, stroke, width, height, ...words] = text.split(' ');
  const commands: GeometryCommand[] = [];
  for (let i = 0; i < words.length;) {
    const [name, operands] = entryOf(LETTERS, words[i++]!)!;
    commands.push([name, ...words.slice(i, i += operands).map(coordinate)] as unknown as GeometryCommand);
  }
  return {
    ...(width !== '-' && { width: Number(width) }),
    ...(height !== '-' && { height: Number(height) }),
    ...(fill !== 'norm' && { fill: fill as NonNullable<GeometryPath['fill']> }),
    ...(stroke === '0' && { stroke: false }),
    commands,
  };
}
