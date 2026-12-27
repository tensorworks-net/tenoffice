// A chart as a part of a package, with the parts that belong to it: its workbook, its styles, the shapes drawn on it.
import { forPart, readTarget, relateOwn, relateUrl, type ReadContext, type WriteContext } from '../../drawing/ooxml/context.ts';
import { readSchemes, writeThemeOverride } from '../../drawing/ooxml/theme.ts';
import { entryOf } from '../../entries.ts';
import { equal } from '../../equal.ts';
import { attribute, child, xml, type XmlElement } from '../../package/xml.ts';
import type { Chart } from '../model.ts';
import { isNewer } from '../paint/elements.ts';
import { updateWorkbook, withHidden } from '../workbook.ts';
import { WORKBOOK_TYPE } from '../workbook-cells.ts';
import { isYes } from './codec.ts';
import { named } from './data.ts';
import { readChartSpace, writeChartSpace } from './chart.ts';
import { readExtendedChart, writeExtendedChart } from './extended.ts';
import { readShapes, writeShapes } from './shapes.ts';
import { readStyleSheet } from './style.ts';
import { usualParts } from './usual-style.ts';

const MICROSOFT = 'http://schemas.microsoft.com/office/';

// The parts beside a chart that are kept as they are, and the relationships that lead to them.
const PARTS = [
  { key: 'style', type: 'chartStyle', uri: `${MICROSOFT}2011/relationships/chartStyle` },
  { key: 'colors', type: 'chartColorStyle', uri: `${MICROSOFT}2011/relationships/chartColorStyle` },
] as const;

const CHART = { type: 'chart', uri: undefined, content: 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml', name: 'chart' };
const EXTENDED = { type: 'chartEx', uri: `${MICROSOFT}2014/relationships/chartEx`, content: 'application/vnd.ms-office.chartex+xml', name: 'chartEx' };
const THEME = 'application/vnd.openxmlformats-officedocument.themeOverride+xml';
const SHAPES = 'application/vnd.openxmlformats-officedocument.drawingml.chartshapes+xml';

// Whether the chart is one of the kinds of Office 2016, which are written in a format of their own (cx:chartSpace), and
// referred to in an mc:AlternateContent.
export const isExtended = (chart: Chart): boolean => chart.plots.some(isNewer);

// The chart in a part of the package, or undefined if there is none in it.
export function readChart(part: string, from: ReadContext): Chart | undefined {
  if (from.within?.includes(part)) return undefined;
  const context: ReadContext = { ...forPart(from, part), within: [...(from.within ?? []), part] };
  const root = context.package.xml(part);
  const chart = root?.name === 'c:chartSpace' ? readChartSpace(root, context) : root?.name === 'cx:chartSpace' ? readExtendedChart(root, context) : undefined;
  if (!root || !chart) return undefined;

  const parts: Record<string, string> = {}, styles: (XmlElement | undefined)[] = [];
  for (const { key, type } of PARTS) {
    const found = context.package.related(part, type), target = found && equal(context.package.data(found), usualParts()[key].data) ? undefined : found; // it says nothing
    const media = target && context.media.add(target);
    if (media) parts[key] = media;
    styles.push(target && root.name === 'cx:chartSpace' ? context.package.xml(target) : undefined);
  }
  const styleSheet = readStyleSheet(styles[0], styles[1], context);
  const override = context.package.related(part, 'themeOverride'), themed = override && context.package.xml(override);
  const theme = themed && readSchemes(themed, forPart(context, override));
  const external = child(root, 'c:externalData') ?? child(root, 'cx:chartData', 'cx:externalData');
  const workbook = external && readTarget(attribute(external, 'r:id'), context);
  const autoUpdate = isYes(attribute(child(external, 'c:autoUpdate'), 'val') ?? attribute(external, 'cx:autoUpdate')) === true;
  const drawn = context.package.relationship(part, attribute(child(root, 'c:userShapes'), 'r:id'))?.target;
  const shapes = drawn === undefined ? [] : readShapes(drawn, context);
  return {
    ...withHidden(chart, workbook?.media === undefined ? undefined : entryOf(context.media.media, workbook.media)?.data),
    ...(Object.keys(parts).length && { parts }),
    ...(styleSheet && { styleSheet }),
    ...(theme && { theme }),
    ...(workbook && Object.keys(workbook).length && { workbook: { ...workbook, ...(autoUpdate && { autoUpdate }) } }),
    ...(shapes.length && { shapes }),
  };
}

// Adds the chart to the package, in a directory such as '/xl/charts', and gives the id of the relationship to it from
// the context's part.
export function writeChart(given: Chart, directory: string, from: WriteContext): string {
  const kind = isExtended(given) ? EXTENDED : CHART;
  const free = (name: string, place = directory, ending = 'xml'): string => {
    let i = 1;
    while (from.package.has(`${place}/${name}${i}.${ending}`)) i++;
    return `${place}/${name}${i}.${ending}`;
  };
  const beside = (name: string): string => directory.replace(/[^/]*$/, name);
  const part = free(kind.name);
  const context = forPart(from, part);
  from.package.set(part, kind.content, ''); // takes the name: the chart's own parts are written first
  // Of a chart whose values were edited, the cells in its workbook are written anew.
  const old = given.workbook?.edited && given.workbook.media !== undefined ? from.media.get(given.workbook.media) : undefined;
  const edited = given.workbook?.edited ? updateWorkbook(given, old?.data) : undefined, chart = edited?.chart ?? given;
  let cells: string | undefined;
  if (edited) {
    const type = !edited.isNew && old ? old.type : WORKBOOK_TYPE, file = free('Microsoft_Excel_Sheet', beside('embeddings'), type === WORKBOOK_TYPE ? 'xlsx' : 'xlsm');
    from.package.set(file, type, edited.data);
    cells = from.package.relate(part, 'package', file);
  }
  const workbook = writeWorkbook(chart, context, kind === EXTENDED ? 'cx' : 'c', cells);
  if (kind === EXTENDED) from.package.set(part, kind.content, writeExtendedChart(chart, context, workbook));
  else {
    const shapes = chart.shapes?.length ? free('drawing', beside('drawings')) : undefined;
    if (shapes) {
      from.package.set(shapes, SHAPES, ''); // there may be a chart among them that has shapes too
      from.package.set(shapes, SHAPES, writeShapes(chart.shapes!, forPart(context, shapes)));
    }
    const drawn = shapes && xml('c:userShapes', { 'r:id': from.package.relate(part, 'chartUserShapes', shapes) });
    from.package.set(part, kind.content, writeChartSpace({ ...chart, series: chart.series.map((one) => (one.categories ? { ...one, categories: named(one.categories, chart.date1904) } : one)) }, context, { ...(workbook && { workbook }), ...(drawn && { shapes: drawn }) }));
  }
  for (const { key, type, uri } of PARTS) {
    if (relateOwn(chart.parts?.[key], context, type, uri) !== undefined || kind === CHART) continue;
    const usual = usualParts()[key], file = free(key);
    from.package.set(file, usual.type, usual.data);
    from.package.relate(part, type, file, { uri });
  }
  if (chart.theme) {
    const theme = free('themeOverride', beside('theme'));
    from.package.set(theme, THEME, writeThemeOverride(chart.theme, forPart(context, theme)));
    from.package.relate(part, 'themeOverride', theme);
  }
  return from.package.relate(from.source, kind.type, part, kind.uri ? { uri: kind.uri } : {});
}

function writeWorkbook({ workbook }: Chart, context: WriteContext, prefix: 'c' | 'cx', cells: string | undefined): XmlElement | undefined {
  // Word rejects charts that link to a zero-byte workbook (tdf#143269). The cached data still draws the chart.
  const media = workbook?.media, embedded = media !== undefined && context.media.get(media)?.data.length ? media : undefined;
  const id = cells ?? relateOwn(embedded, context, 'package') ?? relateUrl(workbook?.url, context, 'oleObject');
  if (id === undefined) return undefined;
  const autoUpdate = workbook?.autoUpdate ?? false;
  return prefix === 'c' ? xml('c:externalData', { 'r:id': id }, xml('c:autoUpdate', { val: autoUpdate })) : xml('cx:externalData', { 'r:id': id, 'cx:autoUpdate': autoUpdate });
}
