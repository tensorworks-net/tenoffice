// References to cells with the values they had, and values typed in: c:numRef, c:strRef, c:multiLvlStrRef, c:numLit,
// c:strLit.
import { attribute, child, elements, xml, type XmlElement, type XmlNode } from '../../package/xml.ts';
import type { ChartData, DataValue } from '../model.ts';
import { simpleText } from '../paint/number.ts';
import { extensions, fieldsOf, parseNumber, type Codec, type Mutable } from './codec.ts';
import { FILTER, type FileData } from './filter.ts';
import type { ReadContext, WriteContext } from '../../drawing/ooxml/context.ts';

const MOST_POINTS = 1 << 20; // the rows of a sheet: a count beyond it is damage

// Points without a value cost nothing to say: a count is enough. Of one file no more than these are believed.
const MOST_BLANKS = 1 << 23;
const blanks = new WeakMap<object, number>();
function filled(values: DataValue[], count: number, file: object): boolean {
  const missing = Math.max(0, count - values.length), left = (blanks.get(file) ?? MOST_BLANKS) - missing;
  if (left < 0) return false;
  if (missing) blanks.set(file, left);
  for (let i = 0; i < missing; i++) values.push(null);
  return true;
}

// What the filter of a chart says besides: where all the cells are, and for series that are hidden, where theirs are at all.
const place: Codec<string> = {
  read: (element) => text(child(element, 'c15:sqref')),
  write: (value, name) => xml(name, null, xml('c15:sqref', null, value)),
};
const f = fieldsOf<FileData>(), FULL = f('c15:fullRef', 'full', place), FORMULA = f('c15:formulaRef', 'formula', place);
const EXTRA = extensions<FileData>({ [FILTER]: [FULL, { ...FORMULA, write: () => [] }] });

function readPoints(cache: XmlElement | undefined, numeric: boolean, { package: file }: ReadContext): { values: DataValue[]; formats: Record<number, string> } {
  const values: DataValue[] = [];
  const formats: Record<number, string> = {};
  for (const point of elements(cache, 'c:pt')) {
    const index = parseNumber(attribute(point, 'idx'));
    const text = child(point, 'c:v')?.children.filter((node) => typeof node === 'string').join('');
    if (index === undefined || index < 0 || index >= MOST_POINTS || text === undefined || !filled(values, index, file)) continue;
    values[index] = numeric ? parseNumber(text) ?? (text.trim() || null) : text;
    const format = attribute(point, 'formatCode');
    if (format !== undefined) formats[index] = format;
  }
  filled(values, Math.min(parseNumber(attribute(child(cache, 'c:ptCount'), 'val')) ?? 0, MOST_POINTS), file);
  return { values, formats };
}

export function readData(source: XmlElement, context: ReadContext): FileData | undefined {
  const kind = /^c:(num|str|multiLvlStr)(Ref|Lit)$/.exec(source.name);
  if (!kind) return undefined;
  const cache = kind[2] === 'Lit' ? source : child(source, `c:${kind[1]}Cache`);
  const said: Mutable<FileData> = kind[2] === 'Ref' ? { formula: text(child(source, 'c:f')) } : {};
  EXTRA.read(source, said, context);
  if (kind[1] === 'multiLvlStr') {
    const [inner, ...outer] = [...elements(cache, 'c:lvl')].map((level) => readPoints(level, false, context).values);
    const count = Math.max(readPoints(cache, false, context).values.length, inner?.length ?? 0);
    const values = Array.from({ length: count }, (_, i) => inner?.[i] ?? null);
    return { ...said, values, ...(outer.length && { levels: outer }) };
  }
  const { values, formats } = readPoints(cache, kind[1] === 'num', context);
  const format = child(cache, 'c:formatCode');
  return {
    ...said, values,
    ...(format && { format: text(format) }),
    ...(Object.keys(formats).length && { formats }),
  };
}

const text = (element: XmlElement | undefined): string => element?.children.filter((node) => typeof node === 'string').join('') ?? '';

// Excel 2021 puts 0 in the numeric cache for text and every cell error except #N/A. The workbook keeps the
// original values. PowerPoint refuses even #DIV/0! in c:numCache and c:numLit. A label like "#Sales" is text.
const isWord = (value: DataValue): boolean => typeof value === 'string' && value !== '#N/A';
export const numbered = (values: readonly DataValue[]): readonly DataValue[] => (values.some(isWord) ? values.map((value) => (isWord(value) ? 0 : value)) : values);

const points = (values: readonly DataValue[], formats?: ChartData['formats']): XmlNode[] =>
  values.flatMap((value, idx) => (value === null ? [] : [xml('c:pt', { idx, formatCode: formats?.[idx] }, xml('c:v', null, String(value)))]));

export const isNumeric = (data: ChartData): boolean =>
  !data.levels && !data.values.some(isWord) && (data.format !== undefined || data.values.some((value) => typeof value === 'number'));

// Numbers among names are names too, as the cells show them. Excel has '1/2/2025' for a date there.
export const named = (data: ChartData, date1904?: boolean): ChartData => (data.levels || data.format === undefined || isNumeric(data) ? data
  : { ...data, values: data.values.map((value) => (typeof value === 'number' ? simpleText(value, data.format!, date1904) : value)) });

export function writeData(data: ChartData, context: WriteContext, numeric = isNumeric(data)): XmlElement {
  const kind = data.levels ? 'multiLvlStr' : numeric ? 'num' : 'str';
  const count = xml('c:ptCount', { val: data.values.length });
  const cache = data.levels
    ? [count, [data.values, ...data.levels].map((level) => xml('c:lvl', null, points(level)))]
    : [numeric && data.format !== undefined && xml('c:formatCode', null, data.format), count, points(numeric ? numbered(data.values) : data.values, data.formats)];
  if (data.formula === undefined && !data.levels) return xml(`c:${kind}Lit`, null, cache);
  const empty = !data.values.length && data.format === undefined;
  // The schema has extensions last. Excel puts them first, and Excel is who has to read them.
  return xml(`c:${kind}Ref`, null, EXTRA.write(data, context) as XmlNode[], xml('c:f', null, data.formula ?? ''), !empty && xml(`c:${kind}Cache`, null, cache));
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
  read(element, context) {
    const cache = child(element, 'c15:dlblRangeCache');
    return { formula: text(child(element, 'c15:f')), values: readPoints(cache, false, context).values };
  },
  write: (value: FileData, name) => xml(name, null,
    xml('c15:f', null, value.full ?? value.formula ?? ''),
    xml('c15:dlblRangeCache', null, xml('c:ptCount', { val: value.values.length }), points(value.values))),
};
