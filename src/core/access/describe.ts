// What drawings are called. Their author may have said it; where nobody has, it is made from what they are: "Column chart: Sales,
// 2024 to 2026". Pictures say no more than that they are one, for there is nothing to make it from.
import type { Chart, Plot, Series } from '../chart/model.ts';
import { numberText } from '../chart/paint/number.ts';
import { mainsOf, nameOfSeries, sharedCategories } from '../chart/table.ts';
import type { DiagramFrame, Drawing } from '../drawing/model.ts';
import { drawingTag } from '../paint/tags.ts';
import { plainText, type RichText } from '../text/text.ts';
import { withLists, type ListedNode } from './lists.ts';
import { plainParagraphs } from './plain.ts';
import type { AccessNode } from './tree.ts';
import type { AccessWords, Thing } from './words.ts';

type Described = Pick<AccessNode, 'name' | 'description'>;
export type FormatNumber = (value: number, code: string, date1904?: boolean) => string;

const SHORT = 80;                          // letters of a text that a thing is called by
const MOST_SERIES = 5;                     // that are told about one by one

export const inShort = (text: string, most = SHORT): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > most ? `${line.slice(0, line.lastIndexOf(' ', most) > most / 2 ? line.lastIndexOf(' ', most) : most)}…` : line;
};
const said = (text: RichText | undefined): string => (text ? plainText(text).replace(/\s+/g, ' ').trim() : '');

// ---- drawings ----

const THINGS: Readonly<Record<Exclude<Drawing['type'], 'picture' | 'shape'>, Thing>> = { group: 'group', chart: 'chart', table: 'object', diagram: 'diagram', object: 'object', ink: 'ink' };

export function thingOf(drawing: Drawing): Thing {
  if (drawing.type === 'picture') return drawing.media?.kind ?? 'picture';
  if (drawing.type === 'shape') return drawing.connector ? 'line' : drawing.textBox ? 'textBox' : 'shape';
  return THINGS[drawing.type];
}

export function describeDrawing(drawing: Drawing, words: AccessWords, format?: FormatNumber): Described {
  const { title = '', description = '' } = drawing, own = description.trim() || title.trim(), thing = words.things[thingOf(drawing)];
  if (drawing.type === 'chart' || (drawing.type === 'object' && drawing.chart)) {
    const made = describeChart(drawing.type === 'chart' ? drawing.chart : drawing.chart!, words, format);
    // What the author says counts, and the numbers behind it are good to know all the same.
    return own ? { name: own, description: [made.name, made.description].filter(Boolean).join('. ') } : made;
  }
  const written = drawing.type === 'object' ? inShort(said(drawing.instead?.text)) : '';
  if (own) return { name: own, ...(written && { description: written }) };
  switch (drawing.type) {
    case 'diagram': return { name: words.unnamed(thing, inShort((drawing.content?.points ?? []).filter(({ level }) => level === 0).map(({ text }) => said(text)).filter(Boolean).join(', '))) };
    // The controls of a form in an OpenDocument are objects, shown as shapes that look like them.
    case 'object': return { name: words.unnamed(drawing.extra?.startsWith('<draw:control') ? words.things.control : thing, drawing.label ?? (written || (drawing.program ?? ''))) };
    case 'shape': return { name: drawing.name?.trim() || thing }; // 'Rectangle 5', as the applications call it too
    default: return { name: thing };
  }
}

// What a diagram says, as lists in lists. Where on it is not told.
export const outlineOf = ({ content }: DiagramFrame): AccessNode[] =>
  withLists((content?.points ?? []).flatMap(({ level, text }, i): ListedNode[] => (said(text)
    ? [{ node: { role: 'group', path: ['content', 'points', i, 'text'], children: plainParagraphs(text) }, place: { list: '', level } }] : [])));

// A drawing that is there to be read, as a picture or with what it says in it. One that leads somewhere is a link as a whole.
export function thingNode(drawing: Drawing, place: Pick<AccessNode, 'box' | 'turn' | 'start' | 'path'>, words: AccessWords, format?: FormatNumber): AccessNode | undefined {
  if (drawing.hidden || drawing.decorative) return undefined;
  const points = drawing.type === 'diagram' ? outlineOf(drawing) : [];
  return linked(drawing, { role: points.length ? 'group' : 'picture', ...describeDrawing(drawing, words, format), ...place, tag: drawingTag(drawing), ...(points.length && { children: points }) });
}

export function linked({ link }: Drawing, node: AccessNode): AccessNode {
  if (!link || (link.url ?? link.anchor) === undefined || !node.box) return node;
  const { box: { x, y, width, height }, turn, start, path, ...inside } = node, name = node.name ?? link.tooltip;
  return {
    role: 'link', ...(name && { name }), box: { x, y, width, height }, ...(turn && { turn }), ...(start !== undefined && { start }), ...(path && { path }),
    ...(link.url && { url: link.url }), ...(link.anchor && { anchor: link.anchor }), children: [{ ...inside, box: { x: 0, y: 0, width, height } }],
  };
}

export const saysAnything = ({ children = [], text, role }: AccessNode): boolean => text !== undefined || role === 'math' || children.some(saysAnything);

// ---- charts ----

export function describeChart(chart: Chart, words: AccessWords, format?: FormatNumber): Described {
  const { chart: say } = words, mains = mainsOf(chart).map(([, series]) => series).filter(({ hidden }) => !hidden), names = mains.map(nameIn(chart, format));
  const kinds = [...new Set(chart.plots.filter(({ id }) => mains.some(({ plot }) => plot === id)).map((plot) => kindOf(plot, words)))];
  const kind = kinds.length > 1 ? say.combined(kinds) : kinds[0] ?? (chart.plots[0] ? kindOf(chart.plots[0], words) : words.things.chart);
  if (!mains.some(({ values }) => values?.values.length)) return { name: say.titled(kind, titleOf(chart) || say.empty) };
  const title = titleOf(chart) || say.about(names.slice(0, MOST_SERIES).filter(Boolean), Math.max(0, names.length - MOST_SERIES));
  const along = alongOf(chart, words, format), ranges = mains.slice(0, MOST_SERIES).flatMap((series, i) => rangeOf(series, names[i]!, chart, words, format));
  const name = [title, along].filter(Boolean).join(', ');
  return { name: name ? say.titled(kind, name) : kind, ...(ranges.length && { description: ranges.join('; ') }) };
}

function kindOf({ type, horizontal, grouping }: Plot, { chart: { kinds, horizontal: lying, stacked } }: AccessWords): string {
  const kind = type === 'bar' && horizontal ? lying : kinds[type];
  return grouping === 'stacked' || grouping === 'percentStacked' ? stacked(kind) : kind;
}

function titleOf({ title }: Chart): string {
  return said(title?.text) || (title?.source?.values ?? []).filter((value) => value !== null).join(' ').trim();
}

const nameIn = (chart: Chart, format?: FormatNumber) => (series: Series): string => {
  const name = nameOfSeries(series);
  return typeof name === 'number' ? numberText(name, series.name?.format, environmentOf(format), chart.date1904) : name ?? '';
};
const environmentOf = (format: FormatNumber | undefined): { readonly formatNumber?: FormatNumber } => (format ? { formatNumber: format } : {});

// The first category and the last. Two that are the same say nothing.
function alongOf(chart: Chart, { chart: { along } }: AccessWords, format?: FormatNumber): string {
  const shared = sharedCategories(chart), data = shared === 'none' ? undefined : shared, { values = [] } = data ?? {};
  const text = (value: number | string | null | undefined): string => (typeof value === 'number' ? numberText(value, data?.format, environmentOf(format), chart.date1904) : value ?? '');
  const all = values.map(text).map((name) => name.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return all.length ? along(inShort(all[0]!, 40), inShort(all.at(-1)!, 40), all.length) : '';
}

function rangeOf({ values }: Series, name: string, chart: Chart, { chart: { between } }: AccessWords, format?: FormatNumber): string[] {
  let low = Infinity, high = -Infinity;
  for (const value of values?.values ?? []) if (typeof value === 'number') { low = Math.min(low, value); high = Math.max(high, value); }
  const text = (value: number): string => numberText(value, values?.format, environmentOf(format), chart.date1904);
  return low > high ? [] : [between(name, text(low), text(high))];
}
