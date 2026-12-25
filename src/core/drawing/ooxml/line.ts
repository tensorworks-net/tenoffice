// Lines: a:ln, and what is like it under other names (a:lnL of table cells, a:uLn of underlines).
import type { Line, LineEnd } from '../model.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../package/xml.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { leftover, withExtra } from './extra.ts';
import { readFill, writeFill } from './fill.ts';
import { defined, fraction, length, toFraction, toLength, words } from './values.ts';

const CAP = words({ flat: 'flat', rnd: 'round', sq: 'square' });
const COMPOUND = words({ sng: 'single', dbl: 'double', thickThin: 'thickThin', thinThick: 'thinThick', tri: 'triple' });
const ALIGN = words({ ctr: 'center', in: 'inside' });
const END = words({ none: 'none', triangle: 'triangle', stealth: 'stealth', diamond: 'diamond', oval: 'oval', arrow: 'arrow' });
const END_SIZE = words({ sm: 'small', med: 'medium', lg: 'large' });

export function readLine(element: XmlElement, context: ReadContext): Line {
  const custom = child(element, 'a:custDash'), miter = child(element, 'a:miter');
  return defined<Line>({
    fill: readFill(element, context),
    width: length(attribute(element, 'w')),
    dash: custom
      ? [...elements(custom, 'a:ds')].flatMap((dash) => [fraction(attribute(dash, 'd')) ?? 1, fraction(attribute(dash, 'sp')) ?? 1])
      : attribute(child(element, 'a:prstDash'), 'val'),
    cap: CAP.read(attribute(element, 'cap')),
    join: miter ? 'miter' : child(element, 'a:round') ? 'round' : child(element, 'a:bevel') ? 'bevel' : undefined,
    miterLimit: fraction(attribute(miter, 'lim')),
    compound: COMPOUND.read(attribute(element, 'cmpd')),
    align: ALIGN.read(attribute(element, 'algn')),
    head: readEnd(child(element, 'a:headEnd')),
    tail: readEnd(child(element, 'a:tailEnd')),
    extra: leftover({ ...element, name: 'a:ln' }, context),
  });
}

const readEnd = (element: XmlElement | undefined): LineEnd | undefined => element && defined<LineEnd>({
  type: END.read(attribute(element, 'type')) ?? 'none',
  width: END_SIZE.read(attribute(element, 'w')),
  length: END_SIZE.read(attribute(element, 'len')),
});

export function writeLine(line: Line, name: string, context: WriteContext): XmlElement {
  const written = xml('a:ln', { w: toLength(line.width), cap: CAP.write(line.cap), cmpd: COMPOUND.write(line.compound), algn: ALIGN.write(line.align) },
    line.fill && writeFill(line.fill, context),
    typeof line.dash === 'string' ? xml('a:prstDash', { val: line.dash })
      : line.dash && xml('a:custDash', null, pairs(line.dash).map(([d, sp]) => xml('a:ds', { d: toFraction(d), sp: toFraction(sp) }))),
    line.join && xml(`a:${line.join}`, { lim: line.join === 'miter' ? toFraction(line.miterLimit) : undefined }),
    line.head && writeEnd('a:headEnd', line.head),
    line.tail && writeEnd('a:tailEnd', line.tail));
  return { ...withExtra(written, line.extra, context), name };
}

const writeEnd = (name: string, end: LineEnd): XmlElement => xml(name, { type: end.type, w: END_SIZE.write(end.width), len: END_SIZE.write(end.length) });

const pairs = (dash: readonly number[]): [number, number][] =>
  Array.from({ length: Math.ceil(dash.length / 2) }, (_, i) => [dash[i * 2]!, dash[i * 2 + 1] ?? dash[i * 2]!]);
