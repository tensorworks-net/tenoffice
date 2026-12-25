// The outline of a VML shape: that of its type, by number, or a path in a small language of its own.
import { entryOf } from '../../entries.ts';
import type { XmlElement } from '../../package/xml.ts';
import { attribute, child, elements } from '../../package/xml.ts';
import { customGeometry, parseOldFormula, parseOldPath, type OldHandle, type OldOutline, type OldValue } from '../../drawing/geometry/old-geometry.ts';
import { readOldShape, type OldShape } from '../../drawing/geometry/old-shapes.ts';
import { attributesOf, partOf, type Source } from './props.ts';
import { degrees, fraction, list, number, pair } from './values.ts';

interface Size { readonly width: number; readonly height: number }

// What elements are that need no type.
const TYPES: Readonly<Record<string, number>> = { 'v:rect': 1, 'v:roundrect': 2, 'v:oval': 3, 'v:arc': 19, 'v:line': 20, 'v:image': 75 };
const ANY = 100; // some programs give all shapes with a path this number

export function typeOf({ element, type }: Source): number {
  const said = attribute(element, 'o:spt') ?? attribute(type, 'o:spt') ?? /^#?_x0000_t(\d+)$/.exec(attribute(element, 'type') ?? '')?.[1];
  return entryOf(TYPES, element.name) ?? Math.trunc(Number(said ?? 0) || 0);
}

export function readGeometry(source: Source, size?: Size): OldShape {
  const type = typeOf(source), own = pathOf(source.element), path = own ?? pathOf(source.type);
  if (source.element.name === 'v:arc') return arc(source);
  const adjust = adjustments(source);
  const known = own === undefined && (type !== ANY || path === undefined) ? readOldShape(type, adjust, size) : undefined;
  if (known) return known;
  return path?.trim() ? { geometry: { custom: customGeometry(outline(source, path, adjust, size)) } } : { geometry: { preset: 'rect' } };
}

const pathOf = (element: XmlElement | undefined): string | undefined => attribute(element, 'path') ?? attribute(child(element, 'v:path'), 'v');

function adjustments(source: Source): (number | undefined)[] {
  const { element, type } = source;
  if (element.name === 'v:roundrect') {
    const size = fraction(attribute(element, 'arcsize'));
    return [size === undefined ? undefined : Math.round(Math.min(0.5, Math.max(0, size)) * 21600)];
  }
  const own = list(attribute(element, 'adj')), usual = list(attribute(type, 'adj'));
  return Array.from({ length: Math.max(own.length, usual.length) }, (_, i) => number(own[i] ?? usual[i]));
}

const operand = (text: string | undefined): OldValue => (text === undefined ? 0 : number(text) ?? text);
const groups = (text: string | undefined): string[] => (text ?? '').split(';').filter((part) => part.trim());

function outline(source: Source, path: string, adjust: OldOutline['adjust'], size: Size | undefined): OldOutline {
  const get = attributesOf(source), way = partOf(source, 'v:path');
  const [width = 1000, height = 1000] = pair(get('coordsize'), number), [x = 0, y = 0] = pair(get('coordorigin'), number);
  const formulas = child(source.element, 'v:formulas') ?? child(source.type, 'v:formulas'), handles = child(source.element, 'v:handles') ?? child(source.type, 'v:handles');
  const [rect] = groups(way('textboxrect')), sides = list(rect), angles = list(way('o:connectangles')).map(degrees), [limoX, limoY] = pair(way('limo'), number);
  return {
    box: { x, y, width: width || 1000, height: height || 1000 }, ...(adjust && { adjust }), path: parseOldPath(path),
    formulas: [...elements(formulas, 'v:f')].map((formula) => parseOldFormula(attribute(formula, 'eqn') ?? 'val 0')),
    ...(sides.length === 4 && { textRect: [operand(sides[0]), operand(sides[1]), operand(sides[2]), operand(sides[3])] }),
    sites: groups(way('o:connectlocs')).map((site, i) => {
      const [left, top] = list(site);
      return { x: operand(left), y: operand(top), ...(angles[i] !== undefined && { angle: angles[i] }) };
    }),
    handles: [...elements(handles, 'v:h')].flatMap(readHandle),
    ...((limoX !== undefined || limoY !== undefined) && size && { limo: [limoX ?? Infinity, limoY ?? Infinity] as const, size }),
  };
}

function readHandle(element: XmlElement): OldHandle[] {
  const position = list(attribute(element, 'position')), range = (name: string): readonly [OldValue, OldValue] | undefined => {
    const [least, most] = list(attribute(element, name));
    return least === undefined || most === undefined ? undefined : [operand(least), operand(most)];
  };
  if (position.length !== 2) return [];
  const center = list(attribute(element, 'polar')), isPolar = center.length === 2, xRange = range(isPolar ? 'radiusrange' : 'xrange'), yRange = isPolar ? undefined : range('yrange');
  return [{ x: operand(position[0]), y: operand(position[1]), ...(isPolar && { center: [operand(center[0]), operand(center[1])] as const }), ...(xRange && { xRange }), ...(yRange && { yRange }) }];
}

// Part of the ellipse in the box, from one angle to another, clockwise from the top. The pie under it is filled.
function arc({ element }: Source): OldShape {
  const from = degrees(attribute(element, 'startangle')) ?? 0, to = degrees(attribute(element, 'endangle')) ?? 90, unit = 65_536;
  const curve: OldValue[] = [500, 500, 500, 500, Math.round((90 - from) * unit), Math.round((from - to) * unit)];
  return { geometry: { custom: customGeometry({ box: { x: 0, y: 0, width: 1000, height: 1000 }, path: [['al', ...curve], ['nf'], ['e'], ['al', ...curve], ['l', 500, 500], ['ns'], ['x'], ['e']] }) } };
}
