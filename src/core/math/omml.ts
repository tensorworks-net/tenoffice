// Reads and writes Office Math (OMML, ECMA-376 part 1, 22.1): the elements and their properties are tables, which serve both
// ways. Runs that look the same are read as one, and what is not known is kept in its place.
import { entryOf, setEntry } from '../entries.ts';
import { child, elements, isElement, parseXml, serialize, textContent, xml, type XmlElement } from '../package/xml.ts';
import { equal } from '../equal.ts';
import type { CharacterProps } from '../text/properties.ts';
import { dressed } from './dressed.ts';
import { isTracked, propertiesIn } from './look.ts';
import { isStructure, PARTS, type Equation, type Justify, type LetterScript, type LetterStyle, type MathNode, type MathRun, type Matrix, type MatrixColumns,
  type Row, type Structure } from './model.ts';

// ---- properties ----

interface Value<V> {
  read(attributes: Readonly<Record<string, string>>): V | undefined; // of the element that stands for the property
  write(value: V): Readonly<Record<string, string | undefined>>;
}
const valued = <V>(read: (text: string | undefined) => V | undefined, write: (value: V) => string): Value<V> =>
  ({ read: (attributes) => read(attributes['m:val']), write: (value) => ({ 'm:val': write(value) }) });
const toNumber = (text: string | undefined): number => (text !== undefined && /^-?\d+$/.test(text) ? Number(text) : 0);

const flag = valued<boolean>((text) => !(text !== undefined && /^(0|off|false)$/i.test(text)), (value) => (value ? '1' : '0'));
const text = valued<string>((value) => value ?? '', (value) => value);
const count = valued<number>(toNumber, String);
const place: Value<number> = { read: (attributes) => toNumber(attributes['m:alnAt']), write: (at) => ({ 'm:alnAt': at ? String(at) : undefined }) };
// `otherwise`: what the element means without a value.
const words = <const V extends string>(table: Readonly<Record<string, V>>, otherwise: V): Value<V> =>
  valued((value) => (value === undefined ? otherwise : entryOf(table, value)), (value) => Object.keys(table).find((key) => entryOf(table, key) === value) ?? value);

const PLACE = words({ top: 'top', center: 'center', bot: 'bottom', bottom: 'bottom' }, 'center');
const EDGE = words({ top: 'top', bot: 'bottom' }, 'bottom');
export const JUSTIFY = words<Justify>({ left: 'left', right: 'right', center: 'center', centerGroup: 'centerGroup' }, 'centerGroup');
const STYLE = words<LetterStyle>({ p: 'plain', b: 'bold', i: 'italic', bi: 'boldItalic' }, 'italic');
const SCRIPT = words<LetterScript>({ roman: 'roman', script: 'script', fraktur: 'fraktur', 'double-struck': 'doubleStruck', 'sans-serif': 'sansSerif', monospace: 'monospace' }, 'roman');

type Property<T> = { [K in keyof T]-?: readonly [element: string, key: K, value: Value<NonNullable<T[K]>>] }[keyof T];
type Known = Readonly<Record<string, unknown>>;

// The properties in an element such as m:fPr, which are elements with a value. Those that say nothing known are kept.
function readProperties<T>(element: XmlElement | undefined, properties: readonly Property<T>[], own: readonly string[] = []): Partial<T> & { kept?: readonly XmlElement[] } {
  const result: Record<string, unknown> = {}, kept: XmlElement[] = [];
  for (const inner of elements(element)) {
    const property = properties.find(([name]) => name === inner.name);
    const value = property && (property[2] as Value<unknown>).read(inner.attributes);
    if (property && value !== undefined) setEntry(result, property[1] as string, value);
    else if (!own.includes(inner.name)) kept.push(inner);
  }
  return { ...result, ...(kept.length && { kept }) } as Partial<T> & { kept?: readonly XmlElement[] };
}
const writeProperties = <T>(from: T, properties: readonly Property<T>[]): (XmlElement | undefined)[] => properties.map(([name, key, value]) => {
  const own = entryOf(from as Known, key as string);
  return own === undefined ? undefined : xml(name, (value as Value<unknown>).write(own));
});

// ---- structures ----

type Kind<T extends Structure['type']> = Extract<Structure, { type: T }>;
interface Description<T extends Structure['type']> {
  readonly type: T;
  readonly properties: readonly Property<Kind<T>>[]; // in the order of the schema
  readonly fixed?: Partial<Kind<T>>;       // what the name of the element says
}
const describe = <T extends Structure['type']>(type: T, properties: readonly Property<Kind<T>>[] = [], fixed?: Partial<Kind<T>>): Description<T> => ({ type, properties, ...(fixed && { fixed }) });

const STRUCTURES = {
  'm:acc': describe('accent', [['m:chr', 'mark', text]]),
  'm:bar': describe('bar', [['m:pos', 'position', EDGE]]),
  'm:box': describe('box', [['m:opEmu', 'operator', flag], ['m:noBreak', 'noBreak', flag], ['m:diff', 'differential', flag], ['m:brk', 'break', place], ['m:aln', 'align', flag]]),
  'm:borderBox': describe('borderBox', [['m:hideTop', 'hideTop', flag], ['m:hideBot', 'hideBottom', flag], ['m:hideLeft', 'hideLeft', flag], ['m:hideRight', 'hideRight', flag],
    ['m:strikeH', 'strikeHorizontal', flag], ['m:strikeV', 'strikeVertical', flag], ['m:strikeBLTR', 'strikeUp', flag], ['m:strikeTLBR', 'strikeDown', flag]]),
  'm:d': describe('delimiter', [['m:begChr', 'open', text], ['m:sepChr', 'separator', text], ['m:endChr', 'close', text], ['m:grow', 'grow', flag],
    ['m:shp', 'shape', words({ centered: 'centered', match: 'match' }, 'centered')]]),
  'm:eqArr': describe('array', [['m:baseJc', 'align', PLACE], ['m:maxDist', 'fillLine', flag], ['m:objDist', 'spread', flag], ['m:rSpRule', 'rowRule', count], ['m:rSp', 'rowSpacing', count]]),
  'm:f': describe('fraction', [['m:type', 'kind', words({ bar: 'bar', noBar: 'noBar', skw: 'skewed', lin: 'linear' }, 'bar')]]),
  'm:func': describe('function'),
  'm:groupChr': describe('group', [['m:chr', 'mark', text], ['m:pos', 'position', EDGE], ['m:vertJc', 'align', EDGE]]),
  'm:limLow': describe('limit', [], { position: 'below' }),
  'm:limUpp': describe('limit', [], { position: 'above' }),
  'm:m': describe('matrix', [['m:baseJc', 'align', PLACE], ['m:plcHide', 'hidePlaceholders', flag], ['m:rSpRule', 'rowRule', count], ['m:cGpRule', 'columnRule', count],
    ['m:rSp', 'rowSpacing', count], ['m:cSp', 'columnWidth', count], ['m:cGp', 'columnSpacing', count]]),
  'm:nary': describe('nary', [['m:chr', 'operator', text], ['m:limLoc', 'limits', words({ undOvr: 'stacked', subSup: 'beside' }, 'stacked')], ['m:grow', 'grow', flag],
    ['m:subHide', 'hideSub', flag], ['m:supHide', 'hideSup', flag]]),
  'm:phant': describe('phantom', [['m:show', 'show', flag], ['m:zeroWid', 'zeroWidth', flag], ['m:zeroAsc', 'zeroAscent', flag], ['m:zeroDesc', 'zeroDescent', flag], ['m:transp', 'transparent', flag]]),
  'm:rad': describe('radical', [['m:degHide', 'hideDegree', flag]]),
  'm:sPre': describe('preScript'),
  'm:sSubSup': describe('script', [['m:alnScr', 'alignScripts', flag]]),
  'm:sSub': describe('script'),
  'm:sSup': describe('script'),
};
type ElementName = keyof typeof STRUCTURES;
const isKnown = (name: string): name is ElementName => Object.hasOwn(STRUCTURES, name);

const PART_ELEMENTS = { numerator: 'm:num', denominator: 'm:den', degree: 'm:deg', base: 'm:e', sub: 'm:sub', sup: 'm:sup', name: 'm:fName', limit: 'm:lim' } as const;
const PARTS_OF_SCRIPTS: Readonly<Partial<Record<ElementName, readonly string[]>>> = { 'm:sSub': ['base', 'sub'], 'm:sSup': ['base', 'sup'] };

const columnProperties: readonly Property<MatrixColumns>[] = [['m:count', 'count', count], ['m:mcJc', 'align', words({ left: 'left', center: 'center', right: 'right' }, 'center')]];

function elementNameOf(structure: Structure): ElementName {
  switch (structure.type) {
    case 'script': return !structure.sup ? 'm:sSub' : !structure.sub ? 'm:sSup' : 'm:sSubSup';
    case 'limit': return structure.position === 'below' ? 'm:limLow' : 'm:limUpp';
    default: return NAMES.get(structure.type)!;
  }
}
const NAMES = new Map(Object.entries(STRUCTURES).map(([name, { type }]) => [type, name as ElementName]));

function readStructure(element: XmlElement, name: ElementName): Structure {
  const { type, properties, fixed } = STRUCTURES[name] as Description<Structure['type']>, props = child(element, `${name}Pr`);
  const control = child(props, 'm:ctrlPr'), columns = type === 'matrix' ? child(props, 'm:mcs') : undefined;
  const common = {
    type, ...fixed, ...readProperties(props, properties as readonly Property<object>[], ['m:ctrlPr', ...(columns ? ['m:mcs'] : [])]),
    ...(control && { control }),
  };
  const part = (part: string): Row => readRow(child(element, part));
  const list = (): Row[] => Array.from(elements(element, 'm:e'), (inner) => readRow(inner));
  // The table says which properties a type has, and what follows which parts.
  const built = (parts: object): Structure => ({ ...common, ...parts }) as Structure;
  if (type === 'delimiter') return built({ parts: list() });
  if (type === 'array') return built({ rows: list() });
  if (type === 'matrix') {
    return built({
      ...(columns && { columns: Array.from(elements(columns, 'm:mc'), (column) => readProperties(child(column, 'm:mcPr'), columnProperties)) }),
      rows: Array.from(elements(element, 'm:mr'), (row) => Array.from(elements(row, 'm:e'), (cell) => readRow(cell))),
    });
  }
  return built(Object.fromEntries((PARTS_OF_SCRIPTS[name] ?? PARTS[type]).map((key) => [key, part(PART_ELEMENTS[key as keyof typeof PART_ELEMENTS])])));
}

function writeStructure(structure: Structure): XmlElement {
  const name = elementNameOf(structure), { properties } = STRUCTURES[name] as Description<Structure['type']>;
  const values = writeProperties<object>(structure, properties as readonly Property<object>[]);
  if (structure.type === 'matrix' && structure.columns) values.push(xml('m:mcs', null, structure.columns.map((column) => xml('m:mc', null, xml('m:mcPr', null, writeProperties(column, columnProperties))))));
  const inside = [...values, structure.kept, structure.control].filter((value) => value !== undefined);
  return xml(name, null, inside.length ? xml(`${name}Pr`, null, inside) : undefined, writeParts(structure));
}

const argument = (name: string, row: Row): XmlElement => xml(name, null, writeRow(row));

function writeParts(structure: Structure): XmlElement[] {
  switch (structure.type) {
    case 'delimiter': return structure.parts.map((part) => argument('m:e', part));
    case 'array': return structure.rows.map((row) => argument('m:e', row));
    case 'matrix': return writeMatrix(structure);
    default: return PARTS[structure.type].flatMap((key) => {
      const part = (structure as Partial<Record<typeof key, Row>>)[key];
      return part ? [argument(PART_ELEMENTS[key], part)] : [];
    });
  }
}
const writeMatrix = ({ rows }: Matrix): XmlElement[] => rows.map((row) => xml('m:mr', null, row.map((cell) => argument('m:e', cell))));

// ---- runs ----

const RUN: readonly Property<MathRun>[] = [['m:lit', 'literal', flag], ['m:nor', 'normal', flag], ['m:scr', 'script', SCRIPT], ['m:sty', 'style', STYLE],
  ['m:brk', 'break', place], ['m:aln', 'align', flag]];

// What stands in a run beside its text and is a character here.
const CHARACTERS: Readonly<Record<string, string>> = { 'w:br': '\v', 'w:cr': '\v', 'a:br': '\v', 'w:tab': '\t', 'w:noBreakHyphen': '\u2011', 'w:softHyphen': '\u00ad' };
const OF_CHARACTERS: Readonly<Record<string, string>> = { '\v': 'w:br', '\t': 'w:tab' };
const IGNORED = new Set(['w:lastRenderedPageBreak']);

// Pieces of text, with what is not text between them.
function readRun(element: XmlElement): MathNode[] {
  const props = child(element, 'm:rPr'), look = propertiesIn(element);
  const own = { ...readProperties(props, RUN), ...(look && { look }) };
  const normal = element.name === 'w:r' ? { normal: true } : undefined; // text that Word has put there without making it mathematics
  const nodes: MathNode[] = [];
  let said = '';
  const end = (): void => {
    if (said) nodes.push({ type: 'run', text: said, ...own, ...normal });
    said = '';
  };
  for (const inner of elements(element)) {
    if (inner === props || inner === look || IGNORED.has(inner.name)) continue;
    if (isTracked(inner)) {
      end();
      const shell = xml(inner.name, inner.attributes), content = readRun({ ...element, children: [...(props ? [props] : []), ...(look ? [look] : []), ...inner.children] });
      if (content.length) {
        nodes.push(...content.map((node) => ({ ...node, inside: [shell, ...node.inside ?? []] })));
        continue;
      }
    }
    if (/^(m|w|a):(t|delText)$/.test(inner.name)) said += textContent(inner).replace(/[\0-\x08\x0c-\x1f\x7f]/g, '').replace(/\n/g, ' ');
    else if (Object.hasOwn(CHARACTERS, inner.name)) said += entryOf(CHARACTERS, inner.name)!;
    else {
      end();
      nodes.push({ type: 'kept', xml: xml(element.name, element.attributes, props, look, inner) });
    }
  }
  end();
  return nodes;
}

function writeRun(run: MathRun): XmlElement {
  const { text, look, kept = [], inside = [] } = run, props = [...writeProperties(run, RUN), ...kept].filter((value) => value !== undefined);
  const letters = text.split(/([\v\t])/).filter(Boolean).map((piece) => (
    Object.hasOwn(OF_CHARACTERS, piece) ? xml(entryOf(OF_CHARACTERS, piece)!) : xml('m:t', /^\s|\s$/.test(piece) ? { 'xml:space': 'preserve' } : null, piece)));
  const content = [...(props.length ? [xml('m:rPr', null, props)] : []), ...(look ? [look] : []), ...letters];
  return xml('m:r', null, inside.reduceRight<XmlElement[]>((children, shell) => [{ ...shell, children }], content));
}

// Runs that only their text tells apart. Those that begin a line or line up do so where they begin.
const joins = (a: MathNode | undefined, b: MathNode): a is MathRun => a?.type === 'run' && b.type === 'run' && !b.align && b.break === undefined
  && !a.align && a.break === undefined && equal({ ...a, text: '' }, { ...b, text: '' });

export function joined(row: Row): Row {
  const result: MathNode[] = [];
  for (const node of row) {
    const last = result.at(-1);
    if (node.type === 'run' && joins(last, node)) result[result.length - 1] = { ...last, text: last.text + node.text };
    else if (node.type !== 'run' || node.text) result.push(node);
  }
  return result.length === row.length && result.every((node, i) => node === row[i]) ? row : result;
}

// ---- rows ----

// Elements of the document around parts of an equation. What they hold is part of the row.
const AROUND = /^w:(ins|del|moveFrom|moveTo|sdt|smartTag|hyperlink|customXml|fldSimple|dir|bdo)$/;

function readRow(element: XmlElement | undefined): Row {
  return joined(readNodes(element, undefined));
}

function readNodes(parent: XmlElement | undefined, within: readonly XmlElement[] | undefined): MathNode[] {
  return [...elements(parent)].flatMap((element): MathNode[] => {
    const { name } = element;
    if (name === 'm:oMath') return readNodes(element, within); // one in another means nothing
    if (AROUND.test(name)) {
      const holder = name === 'w:sdt' ? child(element, 'w:sdtContent') : element, isProperty = (inner: XmlElement): boolean => /Pr$/.test(inner.name);
      const shell = xml(name, element.attributes, [...elements(element)].filter((inner) => (name === 'w:sdt' ? inner !== holder : isProperty(inner))));
      const content = holder ? readNodes({ ...holder, children: holder.children.filter((inner) => isElement(inner) && !isProperty(inner)) }, [...within ?? [], shell]) : [];
      if (content.length) return content;
    }
    const nodes: MathNode[] = name === 'm:r' || name === 'w:r' ? readRun(element) : isKnown(name) ? [readStructure(element, name)] : [{ type: 'kept', xml: element }];
    return within ? nodes.map((node) => ({ ...node, within })) : nodes;
  });
}

export function writeRow(row: Row, depth = 0): XmlElement[] {
  const result: XmlElement[] = [];
  for (let i = 0; i < row.length; ) {
    const node = row[i]!, around = node.within?.[depth];
    if (!around) {
      result.push(node.type === 'run' ? writeRun(node) : isStructure(node) ? writeStructure(node) : node.xml);
      i++;
      continue;
    }
    let end = i + 1;
    while (end < row.length && equal(row[end]!.within?.[depth], around)) end++;
    const content = writeRow(row.slice(i, end), depth + 1);
    result.push({ ...around, children: [...around.children, ...(around.name === 'w:sdt' ? [xml('w:sdtContent', null, content)] : content)] });
    i = end;
  }
  return result;
}

// The look of a run as that of a structure.
export const controlOf = (look: XmlElement): XmlElement => xml('m:ctrlPr', null, look);

// ---- equations ----

const NOTHING: Equation = { lines: [[]] };

// An m:oMath, or an m:oMathPara around some, as an element or as text. What is damaged is an equation without anything.
export function readEquation(source: XmlElement | string): Equation {
  let root: XmlElement;
  try {
    root = typeof source === 'string' ? parseXml(source) : source;
  } catch {
    return NOTHING;
  }
  if (root.name !== 'm:oMathPara') return { lines: [root.name === 'm:oMath' ? readRow(root) : readRow(xml('m:oMath', null, root))] };
  const { justify, kept } = readProperties<{ justify?: Justify }>(child(root, 'm:oMathParaPr'), [['m:jc', 'justify', JUSTIFY]]);
  const lines = Array.from(elements(root, 'm:oMath'), readRow);
  return { lines: lines.length ? lines : [[]], paragraph: { ...(justify && { justify }), ...(kept && { kept }) } };
}

export function writeEquation({ lines, paragraph }: Equation): XmlElement {
  const maths = lines.map((line) => argument('m:oMath', line));
  if (!paragraph) return maths[0]!;
  const { justify, kept = [] } = paragraph;
  return xml('m:oMathPara', null, (justify || kept.length > 0) && xml('m:oMathParaPr', null, justify && xml('m:jc', { 'm:val': justify }), kept), maths);
}

export const equationText = (equation: Equation): string => serialize(writeEquation(equation));

// The equation of an object in a document, read once. `look`: what has been given to all of it (slides), see `dressed`.
const known = new WeakMap<object, Equation>();
export function equationIn(embed: { readonly omml: string; readonly look?: CharacterProps }): Equation {
  let equation = known.get(embed);
  if (!equation) known.set(embed, (equation = readEquation(embed.look ? dressed(embed.omml, embed.look) : embed.omml)));
  return equation;
}
