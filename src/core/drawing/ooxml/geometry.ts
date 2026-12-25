// Outlines: a:prstGeom, a shape by its name, and a:custGeom, one drawn out. Also a:xfrm, the box that they fill.
import { entryOf } from '../../entries.ts';
import type { AdjustHandle, AdjustRange, Coordinate, CustomGeometry, Frame, Geometry, GeometryCommand, GeometryPath } from '../model.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../package/xml.ts';
import { angle, bool, defined, length, localName, number, toAngle, toLength, unlessEmpty } from './values.ts';

// ---- the box ----

// Some programs leave out the size of a table, which has that of its columns and rows.
export const readFrame = (element: XmlElement | undefined): Frame | undefined => element && (child(element, 'a:ext') ?? child(element, 'a:off')) && defined<Frame>({
  ...readBox(element, 'a:off', 'a:ext'),
  rotation: angle(attribute(element, 'rot')) || undefined,
  flipH: bool(attribute(element, 'flipH')) || undefined,
  flipV: bool(attribute(element, 'flipV')) || undefined,
});

// The inner coordinates of a group.
export const readInnerFrame = (element: XmlElement | undefined): Frame | undefined =>
  child(element, 'a:chExt') && readBox(element!, 'a:chOff', 'a:chExt');

const readBox = (element: XmlElement, offset: string, extent: string): Frame => ({
  x: length(attribute(child(element, offset), 'x')) ?? 0,
  y: length(attribute(child(element, offset), 'y')) ?? 0,
  width: length(attribute(child(element, extent), 'cx')) ?? 0,
  height: length(attribute(child(element, extent), 'cy')) ?? 0,
});

export function writeFrame(frame: Frame, name = 'a:xfrm', inner?: Frame): XmlElement {
  return xml(name, { rot: toAngle(frame.rotation), flipH: frame.flipH, flipV: frame.flipV },
    xml('a:off', { x: toLength(frame.x), y: toLength(frame.y) }),
    xml('a:ext', { cx: toLength(Math.max(0, frame.width)), cy: toLength(Math.max(0, frame.height)) }),
    inner && [xml('a:chOff', { x: toLength(inner.x), y: toLength(inner.y) }), xml('a:chExt', { cx: toLength(inner.width), cy: toLength(inner.height) })]);
}

// ---- the outline ----

export function readGeometry(parent: XmlElement | undefined): Geometry | undefined {
  const preset = child(parent, 'a:prstGeom');
  if (preset) return defined<Geometry>({ preset: attribute(preset, 'prst') ?? 'rect', adjust: readAdjustments(child(preset, 'a:avLst')) });
  const custom = child(parent, 'a:custGeom');
  return custom && { custom: readCustom(custom) };
}

export const writeGeometry = (geometry: Geometry): XmlElement => ('preset' in geometry
  ? xml('a:prstGeom', { prst: geometry.preset }, writeAdjustments(geometry.adjust))
  : writeCustom(geometry.custom));

export function readAdjustments(list: XmlElement | undefined): Record<string, number> | undefined {
  const found = [...elements(list, 'a:gd')].flatMap((guide): [string, number][] => {
    const value = number(attribute(guide, 'fmla')?.replace(/^\s*val\s+/, ''));
    return value === undefined ? [] : [[attribute(guide, 'name') ?? '', value]];
  });
  return found.length ? Object.fromEntries(found) : undefined;
}

export const writeAdjustments = (adjust: Readonly<Record<string, number>> | undefined): XmlElement =>
  xml('a:avLst', null, Object.entries(adjust ?? {}).map(([name, value]) => xml('a:gd', { name, fmla: `val ${Math.round(value)}` })));

const coordinate = (element: XmlElement | undefined, name: string): Coordinate => {
  const text = attribute(element, name)?.trim() ?? '0';
  return number(text) ?? text;
};

const POINTS: Readonly<Record<string, 'moveTo' | 'lineTo' | 'quadTo' | 'cubicTo'>> = { moveTo: 'moveTo', lnTo: 'lineTo', quadBezTo: 'quadTo', cubicBezTo: 'cubicTo' };
const COUNT = { moveTo: 1, lineTo: 1, quadTo: 2, cubicTo: 3 } as const;
const ELEMENT = { moveTo: 'a:moveTo', lineTo: 'a:lnTo', quadTo: 'a:quadBezTo', cubicTo: 'a:cubicBezTo' } as const;

function readCommand(element: XmlElement): GeometryCommand[] {
  const name = localName(element);
  if (name === 'close') return [['close']];
  if (name === 'arcTo') return [['arcTo', coordinate(element, 'wR'), coordinate(element, 'hR'), coordinate(element, 'stAng'), coordinate(element, 'swAng')]];
  const kind = entryOf(POINTS, name);
  if (!kind) return [];
  const points = [...elements(element, 'a:pt')].flatMap((point) => [coordinate(point, 'x'), coordinate(point, 'y')]);
  return points.length === COUNT[kind] * 2 ? [[kind, ...points] as unknown as GeometryCommand] : [];
}

const FILL_MODES: ReadonlySet<string | undefined> = new Set(['none', 'lighten', 'lightenLess', 'darken', 'darkenLess']);

function readCustom(element: XmlElement): CustomGeometry {
  const guides = [...elements(child(element, 'a:gdLst'), 'a:gd')].map((guide) => [attribute(guide, 'name') ?? '', attribute(guide, 'fmla') ?? ''] as const);
  const handles = [...elements(child(element, 'a:ahLst'))].map(readHandle);
  const sites = [...elements(child(element, 'a:cxnLst'), 'a:cxn')].map((site) => {
    const position = child(site, 'a:pos');
    return { angle: coordinate(site, 'ang'), x: coordinate(position, 'x'), y: coordinate(position, 'y') };
  });
  const rect = child(element, 'a:rect');
  return defined<CustomGeometry>({
    adjust: readAdjustments(child(element, 'a:avLst')),
    guides: unlessEmpty(guides),
    handles: unlessEmpty(handles),
    sites: unlessEmpty(sites),
    textRect: rect && { left: coordinate(rect, 'l'), top: coordinate(rect, 't'), right: coordinate(rect, 'r'), bottom: coordinate(rect, 'b') },
    paths: [...elements(child(element, 'a:pathLst'), 'a:path')].map((path) => {
      const fill = attribute(path, 'fill');
      return defined<GeometryPath>({
        width: number(attribute(path, 'w')) || undefined,
        height: number(attribute(path, 'h')) || undefined,
        fill: FILL_MODES.has(fill) ? (fill as GeometryPath['fill']) : undefined,
        stroke: bool(attribute(path, 'stroke')) === false ? false : undefined,
        commands: [...elements(path)].flatMap(readCommand),
      });
    }),
  });
}

function readHandle(element: XmlElement): AdjustHandle {
  const position = child(element, 'a:pos');
  const range = (which: string): AdjustRange | undefined => {
    const adjust = attribute(element, `gdRef${which}`);
    return adjust === undefined ? undefined : defined<AdjustRange>({
      adjust,
      min: attribute(element, `min${which}`) === undefined ? undefined : coordinate(element, `min${which}`),
      max: attribute(element, `max${which}`) === undefined ? undefined : coordinate(element, `max${which}`),
    });
  };
  const at = { x: coordinate(position, 'x'), y: coordinate(position, 'y') };
  return defined<AdjustHandle>(localName(element) === 'ahPolar'
    ? { ...at, type: 'polar', radius: range('R'), angle: range('Ang') }
    : { ...at, type: 'xy', horizontal: range('X'), vertical: range('Y') });
}

// Coordinates are whole numbers in a file. Those of a path with a size of its own may be small, and are made larger first.
function wholePath(path: GeometryPath): GeometryPath {
  const { width, height, commands } = path, numbers = commands.flatMap((command) => command.slice(1)) as Coordinate[];
  if (numbers.every((one) => typeof one !== 'number' || Number.isInteger(one)) && Number.isInteger(width ?? 0) && Number.isInteger(height ?? 0)) return path;
  const larger = width && height && numbers.every((one) => typeof one === 'number') ? Math.max(1, Math.ceil(100_000 / Math.min(width, height))) : 1;
  const whole = <T>(value: T): T | number => (typeof value === 'number' ? Math.round(value * larger) : value);
  return {
    ...path, ...(width !== undefined && { width: whole(width) }), ...(height !== undefined && { height: whole(height) }),
    commands: commands.map((command) => (command[0] === 'arcTo' ? ['arcTo', whole(command[1]), whole(command[2]), roundAngle(command[3]), roundAngle(command[4])] : command.map(whole)) as unknown as typeof command),
  };
}
const roundAngle = (angle: Coordinate): Coordinate => (typeof angle === 'number' ? Math.round(angle) : angle);

function writeCustom(geometry: CustomGeometry): XmlElement {
  const point = (name: string, x: Coordinate, y: Coordinate): XmlElement => xml(name, { x, y });
  const range = (which: string, value: AdjustRange | undefined) =>
    value && { [`gdRef${which}`]: value.adjust, [`min${which}`]: value.min, [`max${which}`]: value.max };
  const { textRect } = geometry;
  return xml('a:custGeom', null,
    writeAdjustments(geometry.adjust),
    xml('a:gdLst', null, geometry.guides?.map(([name, fmla]) => xml('a:gd', { name, fmla }))),
    xml('a:ahLst', null, geometry.handles?.map((handle) => (handle.type === 'xy'
      ? xml('a:ahXY', { ...range('X', handle.horizontal), ...range('Y', handle.vertical) }, point('a:pos', handle.x, handle.y))
      : xml('a:ahPolar', { ...range('R', handle.radius), ...range('Ang', handle.angle) }, point('a:pos', handle.x, handle.y))))),
    xml('a:cxnLst', null, geometry.sites?.map((site) => xml('a:cxn', { ang: site.angle }, point('a:pos', site.x, site.y)))),
    textRect && xml('a:rect', { l: textRect.left, t: textRect.top, r: textRect.right, b: textRect.bottom }),
    xml('a:pathLst', null, geometry.paths.map(wholePath).map((path) => xml('a:path', { w: path.width, h: path.height, fill: path.fill, stroke: path.stroke },
      path.commands.map((command) => {
        if (command[0] === 'close') return xml('a:close');
        if (command[0] === 'arcTo') return xml('a:arcTo', { wR: command[1], hR: command[2], stAng: command[3], swAng: command[4] });
        const points = command.slice(1) as Coordinate[], name = entryOf(ELEMENT, command[0]);
        return name && xml(name, null, points.flatMap((x, i) => (i % 2 ? [] : [point('a:pt', x, points[i + 1]!)])));
      })))));
}
