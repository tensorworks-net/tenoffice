// References to cells with the values they had, and values typed in: c:numRef, c:strRef, c:multiLvlStrRef, c:numLit,
// c:strLit.
import { attribute, child, elements, xml, type XmlElement, type XmlNode } from '../../package/xml.ts';
import type { ChartData, DataValue } from '../model.ts';
import { extensions, parseNumber, type Codec } from './codec.ts';
import type { ReadContext, WriteContext } from '../../drawing/ooxml/context.ts';

const MOST_POINTS = 1 << 20; // the rows of a sheet: a count beyond it is damage

const EXTRA = extensions<ChartData>();

function readPoints(cache: XmlElement | undefined, numeric: boolean): { values: DataValue[]; formats: Record<number, string> } {
  const values: DataValue[] = [];
  const formats: Record<number, string> = {};
  for (const point of elements(cache, 'c:pt')) {
    const index = parseNumber(attribute(point, 'idx'));
    const text = child(point, 'c:v')?.children.filter((node) => typeof node === 'string').join('');
    if (index === undefined || index < 0 || index >= MOST_POINTS || text === undefined) continue;
    while (values.length < index) values.push(null);
    values[index] = numeric ? parseNumber(text) ?? (text.trim() || null) : text;
    const format = attribute(point, 'formatCode');
    if (format !== undefined) formats[index] = format;
  }
  const count = Math.min(parseNumber(attribute(child(cache, 'c:ptCount'), 'val')) ?? 0, MOST_POINTS);
  while (values.length < count) values.push(null);
  return { values, formats };
}

export function readData(source: XmlElement, context: ReadContext): ChartData | undefined {
  const kind = /^c:(num|str|multiLvlStr)(Ref|Lit)$/.exec(source.name);
  if (!kind) return undefined;
  const cache = kind[2] === 'Lit' ? source : child(source, `c:${kind[1]}Cache`);
  const formula = kind[2] === 'Ref' ? { formula: text(child(source, 'c:f')) } : {};
  const extra: { extra?: ChartData['extra'] } = {};
  EXTRA.read(source, extra, context);
  if (kind[1] === 'multiLvlStr') {
    const [inner, ...outer] = [...elements(cache, 'c:lvl')].map((level) => readPoints(level, false).values);
    const count = Math.max(readPoints(cache, false).values.length, inner?.length ?? 0);
    const values = Array.from({ length: count }, (_, i) => inner?.[i] ?? null);
    return { ...formula, values, ...(outer.length && { levels: outer }), ...extra };
  }
  const { values, formats } = readPoints(cache, kind[1] === 'num');
  const format = child(cache, 'c:formatCode');
  return {
    ...formula, values,
    ...(format && { format: text(format) }),
    ...(Object.keys(formats).length && { formats }),
    ...extra,
  };
}

const text = (element: XmlElement | undefined): string => element?.children.filter((node) => typeof node === 'string').join('') ?? '';

const points = (values: readonly DataValue[], formats?: ChartData['formats']): XmlNode[] =>
  values.flatMap((value, idx) => (value === null ? [] : [xml('c:pt', { idx, formatCode: formats?.[idx] }, xml('c:v', null, String(value)))]));

export const isNumeric = (data: ChartData): boolean =>
  !data.levels && (data.format !== undefined || data.values.some((value) => typeof value === 'number'));

export function writeData(data: ChartData, context: WriteContext, numeric = isNumeric(data)): XmlElement {
  const kind = data.levels ? 'multiLvlStr' : numeric ? 'num' : 'str';
  const count = xml('c:ptCount', { val: data.values.length });
  const cache = data.levels
    ? [count, [data.values, ...data.levels].map((level) => xml('c:lvl', null, points(level)))]
    : [numeric && data.format !== undefined && xml('c:formatCode', null, data.format), count, points(data.values, data.formats)];
  if (data.formula === undefined && !data.levels) return xml(`c:${kind}Lit`, null, cache);
  const empty = !data.values.length && data.format === undefined;
  return xml(`c:${kind}Ref`, null, xml('c:f', null, data.formula ?? ''), !empty && xml(`c:${kind}Cache`, null, cache), EXTRA.write(data, context) as XmlNode[]);
}

// An element with one of them inside: c:cat, c:val, c:plus…
export const data = (numeric?: boolean): Codec<ChartData> => ({
  read: (element, context) => {
    for (const source of elements(element)) {
      const found = readData(source, context);
      if (found) return found;
    }
    return undefined;
  },
  write: (value, name, context) => xml(name, null, writeData(value, context, numeric)),
});

// A series' name: a reference, or c:v with the name itself.
export const nameData: Codec<ChartData> = {
  read: (element, context) => {
    const typed = child(element, 'c:v');
    return typed ? { values: [text(typed)] } : data().read(element, context);
  },
  write: (value, name, context) =>
    xml(name, null, value.formula === undefined ? xml('c:v', null, String(value.values[0] ?? '')) : writeData(value, context, false)),
};

// c15:datalabelsRange, which has its own words for the same.
export const pointsOfLabels: Codec<ChartData> = {
  read(element) {
    const cache = child(element, 'c15:dlblRangeCache');
    return { formula: text(child(element, 'c15:f')), values: readPoints(cache, false).values };
  },
  write: (value, name) => xml(name, null,
    xml('c15:f', null, value.formula ?? ''),
    xml('c15:dlblRangeCache', null, xml('c:ptCount', { val: value.values.length }), points(value.values))),
};
