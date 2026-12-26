// A short way to say how a kind of diagram is laid out. A definition is a small program (ECMA-376 part 1, 21.4.2) that every
// Office carries out by itself, and here core/drawing/diagram; in XML it is long, and most of that is the same every time.
import { xml, writeXml, type XmlElement } from '../../../package/xml.ts';

type Settings = Readonly<Record<string, string | number | undefined>>;

// ---- what boxes are to be ----

// 'h ch:node = w ch:node * 0.6': the height of the boxes in it that are called so is that part of their width. `des` is for
// those further in, @node for all that stand for a point of that type, and without either it is the box's own. 'equ' for =
// makes it the same for all of them, 'lte' and 'gte' say how large or small at most, and 'primFontSz des:text equ 65' is a number.
// 'h des:text equ' makes them as high as the highest, and 'connDist' alone asks for what it turns out to be.
const SAYS = /^(\w+)(?: (self|ch|des)(?::([\w ]+?))?(?:@(\w+))?)?(?: (=|equ|gte|lte)(?: (-?[\d.]+)| (\w+)(?: (self|ch|des)(?::(\w+))?(?:@(\w+))?)?(?: \* (-?[\d.]+))?)?)?$/;

export function says(...all: readonly string[]): XmlElement {
  return xml('dgm:constrLst', null, all.map((one) => {
    const found = SAYS.exec(one);
    if (!found) throw new Error(`Not a constraint: ${one}`);
    const [, type, who, name, points, op, value, from, fromWho, fromName, fromPoints, factor] = found;
    return xml('dgm:constr', {
      type, for: who, forName: name, ptType: points, refType: from, refFor: from && fromWho, refForName: fromName, refPtType: fromPoints, op: op === '=' ? undefined : op, val: value, fact: factor,
    });
  }));
}

// What may give way when there is not enough room, in this order: 'primFontSz 5' down to that size, 'h INF' as high as needed.
export const yields = (...all: readonly string[]): XmlElement => xml('dgm:ruleLst', null, all.map((one) => {
  const [, type, who, name, value] = /^(\w+)(?: (ch|des)(?::(\w+))?)? (INF|NaN|[\d.]+)$/.exec(one)!;
  return xml('dgm:rule', { type, for: who, forName: name, val: value, fact: 'NaN', max: 'NaN' });
}));

// ---- boxes ----

export interface BoxOptions {
  readonly label?: string;                 // of its looks, in the colors and the style
  readonly shape?: string;                 // 'rect'; absent: it is not seen
  readonly adjust?: Readonly<Record<number, number>>; // of the shape, as shares of its size
  readonly turn?: number;
  readonly unseen?: boolean;               // the shape is only the room for the text
  readonly behind?: number;                // so many places
  readonly shows?: string;                 // whose text: 'self', 'des', 'desOrSelf'; absent: none
  readonly variables?: Settings;
  readonly from?: 'top';                   // the first box in it is in front
}

export function box(name: string, algorithm: XmlElement, { label, shape, adjust, turn, unseen, behind, shows, variables, from }: BoxOptions, ...content: readonly XmlElement[]): XmlElement {
  return xml('dgm:layoutNode', { name, styleLbl: label, chOrder: from && 't' },
    variables && xml('dgm:varLst', null, Object.entries(variables).map(([key, val]) => xml(`dgm:${key}`, { val }))),
    algorithm,
    xml('dgm:shape', { type: shape, rot: turn, 'r:blip': '', hideGeom: unseen, zOrderOff: behind },
      xml('dgm:adjLst', null, Object.entries(adjust ?? {}).map(([idx, val]) => xml('dgm:adj', { idx, val })))),
    shows ? xml('dgm:presOf', { axis: shows, ptType: shows === 'self' ? undefined : 'node' }) : xml('dgm:presOf'),
    content);
}

export const by = (type: string, parameters: Settings = {}): XmlElement => xml('dgm:alg', { type }, Object.entries(parameters).map(([name, val]) => xml('dgm:param', { type: name, val })));

export const space = (name: string): XmlElement => box(name, by('sp'), {});

// ---- loops and choices ----

let count = 0;
const nameOf = (): string => `Name${count++}`;

export const each = (axis: string, ptType: string, options: Settings, ...content: readonly XmlElement[]): XmlElement => xml('dgm:forEach', { name: nameOf(), axis, ptType, ...options }, content);

// What is made of the transition after a point: a space, an arrow. None after the last, unless it goes round.
export const next = (...content: readonly XmlElement[]): XmlElement => each('followSib', 'sibTrans', { cnt: 1 }, ...content);
export const nextAround = (...content: readonly XmlElement[]): XmlElement => each('followSib', 'sibTrans', { cnt: 1, hideLastTrans: 0 }, ...content);

// 'var dir = norm', 'cnt ch node >= 1', or with several steps 'cnt ch,ch node,node >= 1'.
export function when(condition: string, yes: readonly XmlElement[], no: readonly XmlElement[] = []): XmlElement {
  const [func = '', ...rest] = condition.split(' ').map((word) => word.replaceAll(',', ' ')), [axis, ptType, sign, value] = func === 'var' ? [undefined, undefined, rest[1], rest[2]] : rest;
  const op = ({ '=': 'equ', '>=': 'gte', '>': 'gt', '<=': 'lte', '<': 'lt' } as const)[sign ?? '='];
  return xml('dgm:choose', { name: nameOf() },
    xml('dgm:if', { name: nameOf(), axis, ptType, func, arg: func === 'var' ? rest[0] : undefined, op, val: value }, yes),
    xml('dgm:else', { name: nameOf() }, no));
}

// The one from left to right, or its mirror image.
export const eitherWay = (type: string, forwards: Settings, backwards: Settings): XmlElement =>
  when('var dir = norm', [by(type, forwards)], [by(type, { ...forwards, ...backwards })]);

// ---- all of it ----

export interface Definition {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly urn?: string;                   // of the year that it came in. Default: that of the first
  readonly root: () => XmlElement;
}

const URN = 'urn:microsoft.com/office/officeart/2005/8/';

export function writeDefinition({ id, title, category, urn = URN, root }: Definition): Uint8Array {
  count = 0;
  return new TextEncoder().encode(writeXml(xml('dgm:layoutDef', { uniqueId: `${urn}layout/${id}` },
    xml('dgm:title', { val: title }), xml('dgm:desc', { val: '' }), xml('dgm:catLst', null, xml('dgm:cat', { type: category, pri: 1000 })), root())));
}
