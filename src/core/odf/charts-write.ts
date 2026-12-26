// `Chart` → a document of its own whose body is <office:chart>. What is automatic in the model is said outright, as the
// styles and the theme it comes from do not go along.
import { withoutHidden } from '../chart/filter.ts';
import { frameOf } from '../chart/paint/shapes.ts';
import { automatic, AUTOMATIC_SYMBOLS, type Automatic } from '../chart/paint/automatic.ts';
import { entriesOf } from '../chart/paint/elements.ts';
import type { Axis, Chart, ChartData, ChartLook, ChartTitle, DataLabel, DataLabels, DataPoint, DataTable, DataValue, ErrorBars, ExtendedPlotType, LabelFit, Legend, ManualLayout, Marker, Plot, PlotType, Series, TextLook } from '../chart/model.ts';
import type { Line, ShapeLook, TextField } from '../drawing/model.ts';
import { OFFICE_THEME } from '../drawing/office-theme.ts';
import type { Theme } from '../drawing/theme.ts';
import { entryOf } from '../entries.ts';
import { secondPoints } from '../chart/split.ts';
import { equal } from '../equal.ts';
import { xml, type XmlElement } from '../package/xml.ts';
import type { CharacterProps, FontNames } from '../text/properties.ts';
import { isParagraph, paragraph, type RichText } from '../text/text.ts';
import { toAddresses } from './addresses.ts';
import { writeCharacter } from './character.ts';
import { writeLabelBox } from './chart-looks.ts';
import { writeView } from './chart-view.ts';
import { CLASSES, ERRORS, MORE_SYMBOLS, MOST_CELLS, MOST_ROWS, PIES, POSITIONS, SHAPES, SYMBOLS, TIME_UNITS, TRENDS, UNITS } from './chart-words.ts';
import type { OdfTarget } from './context.ts';
import { writeDataStyle } from './data-styles.ts';
import { closed, writeText } from './inline.ts';
import { writeGraphicStyle } from './look.ts';
import { OdfOutput, StyleBook, type InnerDocument } from './output.ts';
import { plainLook } from './resolve.ts';
import { writeDrawing } from './shapes-write.ts';
import { themeFonts } from './theme.ts';
import { defined, round, toBoolean, toLength, toPercent } from './values.ts';

type Attributes = Record<string, string | undefined>;
interface Size { readonly width: number; readonly height: number }
const BODY: FontNames = { latin: '+mn-lt', eastAsian: '+mn-ea', complex: '+mn-cs' }; // of the theme, which charts are written in unless they say otherwise

// What a filter hides is not in the file: there is no word for it.
export function writeChart(chart: Chart, size: Size, target: OdfTarget): InnerDocument {
  if (!target.inSheets && (chart.hiddenCategories?.length || chart.series.some(({ hidden }) => hidden))) target.out.warn('What the filter of a chart hides is left out, with its data');
  if (chart.plots.some(({ type, upDownBars }) => upDownBars && type !== 'stock')) target.out.warn('Bars between the lines of a chart are left out');
  if (chart.plots.some(({ type, highLowLines: lines }) => lines && lines.line?.fill?.type !== 'none' && type !== 'stock')) target.out.warn('Lines from the highest to the lowest value of a chart are left out');
  if (chart.plots.some((plot) => plot.type === 'ofPie' && !isEven(plot, chart))) target.out.warn('Slices of a pie that are shown in a second one are the last ones here, not those that were chosen');
  if (chart.roundedCorners) target.out.warn('Charts have no round corners in this format');
  if (chart.series.some(({ effects }) => Object.keys(effects ?? {}).length > 0)) target.out.warn('Shadows and glows in charts are left out');
  if (chart.title?.overlay) target.out.warn('Titles that lie over the plot area of a chart are written as others, which make room');
  return new ChartWriter(withoutHidden(chart), size, target).write();
}

const amounts = ({ id }: Plot, { series }: Chart) => (series.find(({ plot }) => plot === id)?.values?.values ?? []).map((value, index) => ({ index, value: typeof value === 'number' ? value : 0 }));
const isEven = (plot: Plot, chart: Chart): boolean => { const all = amounts(plot, chart), apart = secondPoints(plot, all); return apart.every(({ index }, i) => index === all.length - apart.length + i); };

const NONE = { type: 'none' } as const, NO_LINE = { fill: NONE } as const;
const NEW: ReadonlySet<PlotType> = new Set<ExtendedPlotType>(['waterfall', 'treemap', 'sunburst', 'histogram', 'paretoLine', 'boxWhisker', 'funnel', 'map']);
const XY: ReadonlySet<PlotType> = new Set<PlotType>(['scatter', 'bubble']);
// Excel breaks names into lines, and never lays them on each other.
const writeLabelFit = ({ breaks, overlaps, staggered }: LabelFit = {}, isOwn: boolean): Attributes => ({
  'text:line-break': toBoolean(isOwn ? breaks ?? false : true), 'chart:text-overlap': overlaps ? 'true' : undefined, 'chart:try-staggering-first': staggered === 'auto' ? 'true' : undefined,
  'chart:label-arrangement': staggered === 'even' ? 'stagger-even' : staggered === 'odd' ? 'stagger-odd' : undefined,
});
const NO_LABEL: Attributes = { 'chart:data-label-number': 'none', 'chart:data-label-text': 'false', 'chart:data-label-series': 'false', 'chart:data-label-symbol': 'false' };
const cellName = (column: number, row: number): string => `$${letters(column)}$${row + 1}`;
const letters = (column: number): string => (column >= 26 ? letters(Math.floor(column / 26) - 1) : '') + String.fromCharCode(65 + (column % 26));

// The plot with the axes that are at the usual side: that of the others is at the far end.
const primaryOf = ({ axes }: Chart, plots: readonly Plot[]): Plot => plots.find((plot) => axes.find(({ id }) => id === plot.axes?.[1])?.crossesAt !== 'max') ?? plots[0]!;

class ChartWriter {
  readonly #chart: Chart;
  readonly #size: Size;
  readonly #target: OdfTarget;
  readonly #out: OdfOutput;                // of the document of the chart
  readonly #book = new StyleBook();
  readonly #theme: Theme;
  readonly #auto: Automatic;
  readonly #columns: ChartData[] = [];                  // of the chart's own table
  readonly #headers: (string | undefined)[] = [];
  readonly #known = new Map<string, string>();          // where data went, by what it is
  readonly #hidden: ReadonlySet<number>;                // the series that the legend leaves out

  constructor(chart: Chart, size: Size, target: OdfTarget) {
    this.#chart = chart;
    const names = entriesOf(chart);
    this.#hidden = new Set(Object.entries(chart.legend?.entries ?? {}).flatMap(([entry, { hidden }]) => (hidden && /^\d+$/.test(names[Number(entry)] ?? '') ? [Number(names[Number(entry)])] : [])));
    this.#size = size.width && size.height ? size : { width: 400, height: 300 };
    this.#target = target;
    const { colors, minor } = chart.theme ?? {}, { out } = target;
    this.#theme = { ...(target.theme ?? OFFICE_THEME), ...chart.theme };
    this.#out = new OdfOutput({
      media: out.media.all, colors: { ...out.colors, ...(colors && { theme: colors }), ...(chart.colorMap && { map: chart.colorMap }) }, themeFonts: minor ? themeFonts(this.#theme) : out.themeFonts, flat: out.flat, hasOwnTheme: colors !== undefined,
      onWarning: ({ message }) => { out.warn(message); },
    });
    this.#auto = automatic(chart.style, this.#theme, !target.inSheets); // only sheets have a background behind charts that say nothing of it
  }

  // ---- styles ----

  #style(properties: Attributes, automaticLook: ShapeLook | undefined, look: ChartLook | undefined, text?: { readonly look: TextLook | undefined; readonly base: CharacterProps }, more: { readonly format?: string | undefined; readonly children?: readonly XmlElement[] } = {}): string | undefined {
    const base = automaticLook ? plainLook(automaticLook, this.#theme) : undefined, { extra: _, ...own } = look ?? {};
    const line = own.line ? defined<Line>({ fill: base?.line?.fill, width: base?.line?.width, ...own.line }) : base?.line;
    // What is said nowhere is not painted, but LibreOffice has outlines of its own for that.
    const shown = automaticLook || look ? defined<ShapeLook>({ fill: own.fill ?? base?.fill, line: line ?? (automaticLook && NO_LINE), effects: own.effects }) : {};
    const { graphic } = writeGraphicStyle(shown, this.#out), rotation = text?.look?.body?.rotation;
    if (rotation !== undefined && rotation !== -1000) properties['style:rotation-angle'] = String(round((360 - rotation) % 360, 2));
    const font = text && this.#font(text.look, text.base);
    const data = more.format === undefined || more.format === '' ? undefined : this.#book.add('N', (name) => writeDataStyle(more.format!, name));
    const given = Object.values(properties).some((value) => value !== undefined) || Boolean(more.children?.length);
    return this.#book.style('chart', [
      given && xml('style:chart-properties', properties, more.children ?? []), graphic, font && this.#character(font),
    ], { 'style:data-style-name': data });
  }
  #font = (look: TextLook | undefined, base: CharacterProps): CharacterProps => ({ font: BODY, ...this.#chart.font, ...base, ...look?.font, color: look?.font?.color ?? this.#chart.font?.color ?? this.#auto.text });
  #character(props: CharacterProps): XmlElement | undefined {
    return writeCharacter(props, { font: (family) => this.#out.font(family), rgb: this.#out.rgb.bind(this.#out) });
  }

  // ---- data ----

  #cells(data: ChartData | undefined, header?: string): string | undefined {
    if (!data) return undefined;
    const sheet = this.#target.inSheets ? toAddresses(data.formula) : undefined;
    if (sheet) return sheet;
    if (!data.values.length) return undefined;
    const key = JSON.stringify([data.values, data.levels]), known = this.#known.get(key);
    if (known && header === undefined) return known;
    const column = this.#columns.length, address = `local-table.${cellName(column, 1)}:.${cellName(column, data.values.length)}`;
    this.#columns.push(data);
    this.#headers.push(header);
    this.#known.set(key, address);
    return address;
  }

  #table(): XmlElement | undefined {
    if (!this.#columns.length) return undefined;
    const cell = (value: DataValue | undefined): XmlElement => {
      if (typeof value === 'number') return xml('table:table-cell', { 'office:value-type': 'float', 'office:value': value }, xml('text:p', null, String(value)));
      if (value === null || value === undefined) return xml('table:table-cell', { 'office:value-type': 'float', 'office:value': 'NaN' }, xml('text:p', null, 'NaN'));
      return xml('table:table-cell', { 'office:value-type': 'string' }, xml('text:p', null, value));
    };
    const count = this.#columns.length, rows = Math.min(Math.max(...this.#columns.map(({ values }) => values.length)), MOST_ROWS, Math.ceil(MOST_CELLS / count));
    const columns = this.#columns.map(({ values, levels }) => {
      const words = values.some((value) => typeof value === 'string');
      return levels?.length ? inGroups(values, levels) : (row: number): XmlElement => (words && (values[row] ?? null) === null ? xml('table:table-cell', { 'office:value-type': 'string' }, xml('text:p')) : cell(values[row]));
    });
    return xml('table:table', { 'table:name': 'local-table' },
      xml('table:table-header-columns', null, xml('table:table-column')), count > 1 ? xml('table:table-columns', null, xml('table:table-column', { 'table:number-columns-repeated': count - 1 || undefined })) : undefined,
      xml('table:table-header-rows', null, xml('table:table-row', null, this.#headers.map((header) => (header === undefined ? xml('table:table-cell', null, xml('text:p')) : cell(header))))),
      xml('table:table-rows', null, Array.from({ length: rows }, (_, row) => xml('table:table-row', null, columns.map((column) => column(row))))));
  }

  // ---- all of it ----

  write(): InnerDocument {
    const chart = this.#chart, plots = chart.plots.length ? chart.plots : [{ id: '', type: 'bar' } as const satisfies Plot], main = plots[0]!, { type } = main, stock = plots.find((plot) => plot.type === 'stock');
    const threeD = main.threeD === true, stacked = main.grouping === 'stacked', percentage = main.grouping === 'percentStacked', { layout } = chart.plotArea ?? {};
    const properties: Attributes = {
      'chart:three-dimensional': toBoolean(threeD || undefined), 'chart:deep': toBoolean((threeD && main.type === 'bar' && main.grouping === 'standard') || undefined), 'chart:right-angled-axes': threeD ? toBoolean(chart.view?.rightAngles ?? false) : undefined,
      'chart:stacked': toBoolean((stacked || percentage) || undefined), 'chart:percentage': toBoolean(percentage || undefined), 'chart:vertical': toBoolean(plots.some(({ horizontal }) => horizontal) || undefined),
      'chart:treat-empty-cells': { gap: 'leave-gap', zero: 'use-zero', span: 'ignore' }[chart.blanks ?? 'zero'], 'chart:include-hidden-cells': toBoolean(chart.visibleOnly === false), 'chart:auto-position': toBoolean(!layout), 'chart:auto-size': toBoolean(!layout),
      'chart:solid-type': threeD && main.shape ? SHAPES.write(main.shape === 'coneToMax' ? 'cone' : main.shape === 'pyramidToMax' ? 'pyramid' : main.shape) : undefined,
      'chart:angle-offset': PIES.has(type) ? String(round((450 - ((threeD ? chart.view?.rotationY : undefined) ?? main.firstAngle ?? 0)) % 360, 2)) : undefined, 'chart:hole-size': type === 'doughnut' ? toPercent((main.holeSize ?? 50) / 100) : undefined,
      'chart:japanese-candle-stick': stock ? toBoolean(Boolean(stock.upDownBars)) : undefined,
    };
    const place = layout && !layout.inner ? this.#place(layout) : {}, region = layout?.inner ? xml('chart:coordinate-region', this.#place(layout)) : undefined;
    const base = { size: chart.font?.size ?? 10 }, named = this.#named(plots), titled = this.#title(chart.title ?? (named && !chart.noAutoTitle ? {} : undefined), named || 'Chart Title', { bold: true, size: chart.font?.size ? round(chart.font.size * 1.2, 1) : 18 });
    const axes = this.#axes(plots), series = chart.series.filter(({ hidden }) => !hidden).map((one) => this.#series(one, plots.find(({ id }) => id === one.plot) ?? main, primaryOf(chart, plots)));
    const wall = this.#style({}, threeD ? this.#auto.walls : this.#auto.plotArea, threeD ? chart.backWall : chart.plotArea);
    const area = xml('chart:plot-area', { 'chart:style-name': this.#style(properties, undefined, undefined), ...(region ? this.#place(layout!) : place), ...(threeD && writeView(chart.view ?? {}, PIES.has(type))) }, region, axes, series,
      stock?.upDownBars && [xml('chart:stock-gain-marker', { 'chart:style-name': this.#style({}, this.#auto.upBars, stock.upDownBars.up) }), xml('chart:stock-loss-marker', { 'chart:style-name': this.#style({}, this.#auto.downBars, stock.upDownBars.down) })],
      stock?.highLowLines && xml('chart:stock-range-line', { 'chart:style-name': this.#style({}, this.#auto.lines, stock.highLowLines) }),
      xml('chart:wall', { 'chart:style-name': wall }), threeD && xml('chart:floor', { 'chart:style-name': this.#style({}, this.#auto.floor, chart.floor) }));
    const legend = chart.legend && this.#legend(chart.legend, base);
    const body = xml('office:body', null, xml('office:chart', null, xml('chart:chart', {
      'svg:width': toLength(this.#size.width), 'svg:height': toLength(this.#size.height), 'xlink:href': this.#target.inSheets ? '..' : '.', 'xlink:type': 'simple', 'chart:class': this.#class(main), ...(type === 'ofPie' && {
        [main.second === 'bar' ? 'loext:sub-bar' : 'loext:sub-pie']: 'true', 'loext:split-position': String(secondPoints(main, amounts(main, chart)).length),
      }),
      'chart:style-name': this.#style({}, this.#auto.area, chart.area, { look: chart, base }),
    }, titled, legend, chart.dataTable && this.#dataTable(chart.dataTable, base), area, this.#shapes(), this.#table())));
    return this.#out.document(this.#book, body);
  }

  #dataTable(table: DataTable, base: CharacterProps): XmlElement {
    const shown = (value: boolean | undefined): string => toBoolean(value ?? false)!;
    return xml('loext:data-table', { 'chart:style-name': this.#style({
      'loext:show-horizontal-border': shown(table.horizontalBorder), 'loext:show-vertical-border': shown(table.verticalBorder), 'loext:show-outline': shown(table.outline), 'loext:show-keys': shown(table.keys),
    }, {}, table, { look: table, base }) });
  }

  #shapes(): (XmlElement | undefined)[] {
    return (this.#chart.shapes ?? []).map((shape) => writeDrawing({ ...shape.drawing, frame: frameOf(shape, this.#size) }, { ...this.#inside, inText: false, inSheets: false }));
  }
  get #inside(): OdfTarget {
    return { ...this.#target, theme: this.#theme, out: this.#out, book: this.#book };
  }

  #class({ type, radarStyle }: Plot): string {
    if (type === 'radar') return radarStyle === 'filled' ? 'chart:filled-radar' : 'chart:radar';
    if (NEW.has(type)) this.#target.out.warn('Charts of kinds that Office has had since 2016, such as funnels and waterfalls, are written as columns');
    return CLASSES.write(type)?.replace(/^loext:.*/, type === 'ofPie' ? 'chart:circle' : 'chart:bar') ?? 'chart:bar';
  }

  #place({ x, y, width, height }: ManualLayout): Attributes {
    const { width: w, height: h } = this.#size, part = (share: number | undefined, of: number): string | undefined => (share === undefined ? undefined : toLength(share * of));
    return { 'svg:x': part(x, w), 'svg:y': part(y, h), 'svg:width': part(width, w), 'svg:height': part(height, h) };
  }

  // A chart with one series is titled with its name.
  // The series that a chart is titled with if it shows no other, unless it was told not to be. Pies show one only.
  #named(plots: readonly Plot[]): string | undefined {
    const { series } = this.#chart, isAlone = series.length === 1 || (plots.length === 1 && (plots[0]!.type === 'pie' || plots[0]!.type === 'ofPie')), name = isAlone ? series[0]?.name?.values[0] : undefined;
    return name === undefined || name === null || plots.some(({ type }) => NEW.has(type)) ? undefined : String(name);
  }

  // `automatic`: what one says that has a look, but no words of its own
  #title(title: ChartTitle | undefined, automatic: string, base: CharacterProps, name = 'chart:title'): XmlElement | undefined {
    if (title === undefined) return undefined;
    const own = title.text?.blocks.some((block) => isParagraph(block) && block.content.some(({ text: words, embed }) => words || embed)) ? title.text : undefined, words = own ? '' : title.source?.values.filter((value) => value !== null).join(' ') || automatic, text = own ?? { blocks: [paragraph([{ text: words, props: {} }])] };
    const placed = title.layout?.x !== undefined && title.layout.xEdge ? this.#place({ x: title.layout.x, y: title.layout.y ?? 0 }) : {};
    const properties: Attributes = { 'chart:auto-position': toBoolean(!placed['svg:x']) };
    // What all of its words are like is the look of the title, for LibreOffice knows no style of a paragraph here.
    const pieces = piecesOf(text), [first] = pieces, isEven = pieces.every(({ props }) => equal(props, first?.props)), look = isEven ? { ...title, font: { ...title.font, ...first?.props } } : title;
    return xml(name, { ...placed, 'chart:style-name': this.#style(properties, {}, title, { look, base }) }, xml('text:p', null, pieces.length <= 1 ? closed(writeText(first?.text ?? '')) : this.#spans(pieces, this.#font(look, base))));
  }

  #legend(legend: Legend, base: CharacterProps): XmlElement {
    const { position = 'right', layout, align } = legend, side = { left: 'start', right: 'end', top: 'top', bottom: 'bottom', topRight: 'top-end' }[position];
    const placed = layout?.x !== undefined && layout.xEdge ? this.#place(layout) : {};
    return xml('chart:legend', {
      'chart:legend-position': side, 'chart:legend-align': position === 'topRight' ? undefined : align, ...placed, 'svg:width': undefined, 'svg:height': undefined, 'style:legend-expansion': position === 'top' || position === 'bottom' ? 'wide' : 'high',
      'loext:overlay': legend.overlay ? 'true' : undefined, 'chart:style-name': this.#style({ 'chart:auto-position': toBoolean(!placed['svg:x']) }, {}, legend, { look: legend, base }),
    });
  }

  // ---- axes ----

  #axes(plots: readonly Plot[]): XmlElement[] {
    const { axes, series } = this.#chart, used = new Set<string>(), elements: XmlElement[] = [], categories = series.map((one) => one.categories).find((data) => data !== undefined);
    if (PIES.has(plots[0]!.type)) {
      const address = this.#cells(categories);
      // The amounts go around, and it is their axis that says which way. LibreOffice writes the opposite of the other one.
      const around = plots[0]!.counterclockwise ?? false, axis = (dimension: string, reversed: boolean, inside?: XmlElement): XmlElement =>
        xml('chart:axis', { 'chart:dimension': dimension, 'chart:name': `primary-${dimension}`, 'chart:style-name': this.#style({ 'chart:reverse-direction': toBoolean(reversed) }, {}, undefined) }, inside);
      return [axis('x', around, address === undefined ? undefined : xml('chart:categories', { 'table:cell-range-address': address })), axis('y', !around)];
    }
    [primaryOf(this.#chart, plots), ...plots].forEach((plot) => plot.axes?.forEach((id, i) => {
      const axis = axes.find((one) => one.id === id), dimension = (['x', 'y', 'z'] as const)[i] ?? 'z';
      if (!axis || used.has(id)) return;
      used.add(id);
      const secondary = elements.some((element) => element.attributes['chart:dimension'] === dimension);
      const address = dimension === 'x' && !XY.has(plot.type) && !secondary ? this.#cells(categories) : undefined;
      elements.push(this.#axis(axis, `${secondary ? 'secondary' : 'primary'}-${dimension}`, dimension, plot, address));
    }));
    const order = (element: XmlElement): number => 'xyz'.indexOf(element.attributes['chart:dimension']!) * 2 + Number(element.attributes['chart:name']!.startsWith('secondary'));
    return elements.sort((a, b) => order(a) - order(b));
  }

  // In a text or on a slide there are no cells whose format numbers could have, so that of the data is said here.
  #format({ format, formatLinked = format === undefined }: Pick<DataLabel, 'format' | 'formatLinked'>, data: ChartData | undefined): { readonly format: string | undefined; readonly isLinked: boolean } {
    const own = formatLinked && !this.#target.inSheets && data?.format !== 'General' ? data?.format : undefined, shown = own ?? format;
    return { format: shown === 'General' ? undefined : shown, isLinked: formatLinked && own === undefined };
  }

  #axis(axis: Axis, name: string, dimension: string, plot: Plot, categories: string | undefined): XmlElement {
    const ticks = (level: 'major' | 'minor', mark: Axis['majorTicks'] = level === 'major' ? 'cross' : 'none'): Attributes =>
      ({ [`chart:tick-marks-${level}-inner`]: toBoolean(mark === 'inside' || mark === 'cross'), [`chart:tick-marks-${level}-outer`]: toBoolean(mark === 'outside' || mark === 'cross') });
    const first = this.#chart.series.find((series) => series.plot === plot.id), { format, isLinked } = this.#format(axis, dimension === 'x' ? first?.categories : plot.grouping === 'percentStacked' ? undefined : first?.values);
    const dates = axis.baseTimeUnit !== undefined || axis.majorTimeUnit !== undefined || axis.minorTimeUnit !== undefined, at = axis.crossesAt, [majorUnit, minorUnit] = dates ? [] : [axis.majorUnit, axis.minorUnit], bars = plot.type === 'bar';
    const properties: Attributes = {
      'chart:display-label': toBoolean(axis.labels !== 'none' && !axis.hidden), 'chart:logarithmic': toBoolean(axis.logBase !== undefined), 'chart:reverse-direction': toBoolean(plot.type === 'radar' && dimension === 'x' ? !plot.counterclockwise : axis.reversed ?? false),
      'chart:minimum': text(axis.min), 'chart:maximum': text(axis.max), 'chart:interval-major': text(majorUnit), 'chart:interval-minor-divisor': majorUnit && minorUnit ? String(Math.max(1, Math.round(majorUnit / minorUnit))) : undefined,
      ...ticks('major', axis.majorTicks), ...ticks('minor', axis.minorTicks), 'chart:axis-position': at === 'min' ? 'start' : at === 'max' ? 'end' : typeof at === 'number' ? String(at) : name === 'secondary-y' ? 'end' : '0',
      'chart:axis-label-position': axis.labels === 'low' ? 'outside-start' : axis.labels === 'high' ? 'outside-end' : 'near-axis', 'chart:visible': axis.hidden ? 'false' : 'true', 'chart:link-data-style-to-source': toBoolean(isLinked),
      'chart:gap-width': dimension === 'y' && bars ? String(plot.gapWidth ?? 150) : undefined, 'chart:overlap': dimension === 'y' && bars ? String(plot.overlap ?? (plot.grouping === 'stacked' || plot.grouping === 'percentStacked' ? 100 : 0)) : undefined,
      // The axis of the values says in the model where it crosses, between two categories or in the middle of one.
      'loext:major-origin': dimension === 'x' && axis.type !== 'value' ? (this.#chart.axes.find(({ id }) => id === axis.crosses)?.betweenCategories ? '0.5' : '0') : undefined,
      ...(axis.displayUnits && typeof axis.displayUnits.unit === 'string' && { 'loext:display-units': 'true', 'loext:display-units-built-in-unit': UNITS.write(axis.displayUnits.unit) }),
      'chart:tick-mark-position': dimension === 'x' ? 'at-axis' : undefined, ...(dimension === 'x' && axis.type !== 'value' && writeLabelFit(axis.labelFit, this.#chart.rules === 'libreOffice')),
    };
    const grid = (level: 'major' | 'minor', look: ChartLook | undefined): XmlElement | undefined => look &&
      xml('chart:grid', { 'chart:style-name': this.#style({}, level === 'major' ? this.#auto.axis : this.#auto.minorGridlines, look), 'chart:class': level });
    return xml('chart:axis', {
      'chart:dimension': dimension, 'chart:name': name, 'chart:style-name': this.#style(properties, this.#auto.axis, axis, { look: axis, base: { size: this.#chart.font?.size ?? 10 } }, { format }),
      'chartooo:axis-type': dimension === 'x' && axis.type !== 'value' ? (axis.type === 'date' ? 'date' : axis.auto ? 'auto' : 'text') : undefined,
    }, this.#title(axis.title, 'Axis Title', { bold: true, size: this.#chart.font?.size ?? 10 }), dates && xml('chartooo:date-scale', {
      'chart:base-time-unit': TIME_UNITS.write(axis.baseTimeUnit), 'chart:major-interval-value': text(axis.majorUnit), 'chart:major-interval-unit': TIME_UNITS.write(axis.majorTimeUnit),
      'chart:minor-interval-value': text(axis.minorUnit), 'chart:minor-interval-unit': TIME_UNITS.write(axis.minorTimeUnit),
    }), categories && xml('chart:categories', { 'table:cell-range-address': categories }), grid('major', axis.majorGridlines), grid('minor', axis.minorGridlines));
  }

  // ---- series ----

  #series(series: Series, plot: Plot, primary: Plot): XmlElement {
    const { type } = plot, { series: all, axes } = this.#chart, count = Math.max(...all.map(({ index }) => index)) + 1, isLine = type === 'line' || type === 'scatter' || (type === 'radar' && plot.radarStyle !== 'filled'), pie = PIES.has(type);
    const name = series.name?.values[0], header = name === null || name === undefined ? undefined : String(name);
    const x = XY.has(type) ? this.#cells(series.categories) : undefined, values = this.#cells(type === 'bubble' ? series.sizes : series.values, header);
    // The name stands above the values.
    const label = this.#target.inSheets && series.name?.formula ? toAddresses(series.name.formula) : header === undefined || !values ? undefined : `local-table.${/\$[A-Z]+/.exec(/[^:]*$/.exec(values)?.[0] ?? '')?.[0]}$1`;
    const lineless = type === 'stock' || plot.scatterStyle === 'none' || plot.scatterStyle === 'marker', automaticLook = lineless ? { line: NO_LINE } : isLine ? this.#auto.line(series.index, count) : this.#auto.filled(series.index, count, plot.threeD);
    const smooth = series.smooth ?? plot.smooth ?? /^smooth/.test(plot.scatterStyle ?? ''), marker = this.#marker(series.marker, plot, series, count), line = { ...automaticLook.line, ...series.line };
    const labels = this.#labels(series.labels ?? plot.labels, series, pie), secondary = plot.axes?.[1] !== undefined && plot.axes[1] !== primary.axes?.[1] && axes.some(({ id }) => id === plot.axes![1]);
    const properties: Attributes = {
      ...(isLine && marker.properties), ...(type === 'scatter' && { 'chart:lines': toBoolean(line.fill?.type !== 'none') }), ...(isLine && { 'chart:interpolation': smooth ? 'cubic-spline' : 'none' }),
      'chart:pie-offset': pie && series.explosion ? String(series.explosion) : undefined, ...labels?.properties, 'chart:solid-type': plot.threeD && series.shape ? SHAPES.write(series.shape) : undefined,
    };
    const { extra: _, ...look } = series, own: ChartLook = isLine && marker.fill ? { ...look, fill: marker.fill } : look;
    const style = this.#style(properties, automaticLook, defined<ChartLook>({ fill: own.fill, line: own.line, effects: own.effects }), labels && { look: labels.text, base: { size: this.#chart.font?.size ?? 10 } }, { format: labels?.format, ...(labels && { children: labels.children }) });
    const errors = series.errorBars?.map((bars) => xml('chart:error-indicator', { 'chart:style-name': this.#style(this.#errors(bars), this.#auto.lines, bars), 'chart:dimension': bars.direction ?? 'y' }));
    const curves = series.trendlines?.map((trend) => xml('chart:regression-curve', {
      'chart:style-name': this.#style({
        'chart:regression-type': TRENDS.write(trend.type), 'chart:regression-name': trend.name, 'chart:regression-max-degree': text(trend.order), 'chart:regression-period': text(trend.period), 'loext:regression-extrapolate-forward': text(trend.forward),
        'loext:regression-extrapolate-backward': text(trend.backward), 'chart:regression-force-intercept': trend.intercept === undefined ? undefined : 'true', 'chart:regression-intercept-value': text(trend.intercept),
      }, this.#auto.lines, trend),
    }, trend.showEquation || trend.showRSquared ? xml('chart:equation', { ...this.#equation(trend.label), 'chart:display-equation': toBoolean(trend.showEquation ?? false), 'chart:display-r-square': toBoolean(trend.showRSquared ?? false) }) : undefined));
    return xml('chart:series', {
      'chart:style-name': style, 'chart:values-cell-range-address': values, 'chart:label-cell-address': label, 'loext:label-string': label === undefined && header !== undefined ? `"${header.replaceAll('"', '""')}"` : undefined, 'loext:hide-legend': this.#hidden.has(series.index) ? 'true' : undefined, 'chart:class': type === 'doughnut' ? 'chart:circle' : this.#class(plot), 'chart:attached-axis': secondary ? 'secondary-y' : axes.length ? 'primary-y' : undefined,
    }, type === 'bubble' ? [this.#cells(series.values), x].map((address) => address && xml('chart:domain', { 'table:cell-range-address': address })) : x && xml('chart:domain', { 'table:cell-range-address': x }), curves, errors, this.#points(series, plot, isLine));
  }

  #equation(label: ChartTitle | undefined): Attributes {
    if (!label) return {};
    return {
      ...(label.layout?.xEdge && this.#place({ x: label.layout.x, y: label.layout.y })), 'chart:style-name': this.#style({}, {}, label, { look: label, base: { size: this.#chart.font?.size ?? 10 } }, { format: label.format }),
    };
  }

  #points(series: Series, plot: Plot, isLine: boolean): XmlElement[] {
    // The amounts may be in the cells of a sheet only
    const length = Math.max(series.values?.values.length ?? 0, ...[series.points, series.labels?.points].flatMap((points) => Object.keys(points ?? {}).map((i) => Number(i) + 1))), pie = PIES.has(plot.type), varied = plot.varyColors === true && (pie || this.#chart.series.filter((one) => one.plot === plot.id).length === 1);
    const elements = Array.from({ length: Math.min(length, MOST_ROWS) }, (_, i): XmlElement => {
      const point: DataPoint | undefined = series.points?.[i], labels = series.labels?.points?.[i] ?? (series.labels?.showRange ? {} : undefined), words = this.#words(series, i);
      if (!point && !varied && !labels) return xml('chart:data-point');
      const look: ChartLook = varied ? (isLine ? this.#auto.line(i, length) : this.#auto.filled(i, length, plot.threeD)) : {}, shown = labels && this.#labels({ ...series.labels, ...labels }, series, pie, words !== undefined), marker = point?.marker && this.#marker({ ...series.marker, ...point.marker }, plot, series, length);
      const { extra: __, ...own } = point ?? {}, { x, y, xEdge } = labels?.layout ?? {};
      const style = this.#style({ ...marker?.properties, 'chart:pie-offset': pie ? text(point?.explosion) : undefined, ...(labels?.hidden ? NO_LABEL : shown?.properties) }, varied ? look : undefined,
        defined<ChartLook>({ fill: isLine ? point?.marker?.fill ?? own.fill ?? (varied ? look.line?.fill : undefined) : own.fill ?? (varied ? series.fill : undefined), line: own.line ?? (varied ? series.line : undefined), effects: own.effects }), shown && { look: shown.text, base: { size: this.#chart.font?.size ?? 10 } }, { format: shown?.format, ...(shown && { children: shown.children }) });
      return xml('chart:data-point', { 'chart:style-name': style, ...((x || y) && !xEdge && { 'loext:custom-label-pos-x': String(x ?? 0), 'loext:custom-label-pos-y': String(y ?? 0) }) }, words && xml('chart:data-label', null, this.#labelText(words, series, i, shown?.text)));
    });
    const points: { readonly key: string; readonly element: XmlElement; count: number }[] = [];
    for (const element of elements) {
      const key = JSON.stringify(element), last = points.at(-1);
      if (last?.key === key) last.count++;
      else points.push({ key, element, count: 1 });
    }
    return points.map(({ element, count }) => (count > 1 ? { ...element, attributes: { ...element.attributes, 'chart:repeated': String(count) } } : element));
  }

  // What a label says that no word of the format stands for: its own text, or that of a cell.
  #words({ labels, name, categories, values }: Series, index: number): RichText | undefined {
    const { points, range, ...all } = labels ?? {}, own = points?.[index];
    if ((own ?? all).hidden) return undefined;
    if (own?.text?.blocks.some((block) => isParagraph(block) && block.content.length > 0)) return own.text;
    const look = own && (['showRange', 'showSeries', 'showCategory', 'showValue'] as const).some((key) => own[key] !== undefined) ? own : { ...all, ...own }, linked = own?.source?.values.find((value) => value !== null);
    const said = linked !== undefined ? [linked] : look.showRange ? [range?.values[index], look.showSeries && name?.values[0], look.showCategory && categories?.values[index], look.showValue && values?.values[index]] : [];
    const text = said.filter((part) => part !== undefined && part !== null && part !== false).join(look.separator ?? ', ');
    return text ? { blocks: [paragraph([{ text, props: {} }])] } : undefined;
  }

  #labelText(text: RichText, series: Series, index: number, look: TextLook | undefined): XmlElement {
    const { values, categories, name, labels } = series, value = values?.values[index], category = categories?.values[index], ofRange = labels?.range && (labels.range.values[index] ?? '');
    const known: Readonly<Record<string, DataValue | undefined>> = { VALUE: value, YVALUE: value, XVALUE: category, CATEGORYNAME: category, SERIESNAME: name?.values[0], CELLRANGE: ofRange };
    return xml('text:p', null, this.#spans(piecesOf(text, (field) => entryOf(known, field)), this.#font(look, { size: this.#chart.font?.size ?? 10 }), true));
  }

  // LibreOffice wants each piece of it in a span whose style says all that its letters are like, and a new line of a label too.
  #spans(pieces: readonly Piece[], font: CharacterProps, isLabel = false): XmlElement[] {
    return pieces.map(({ text, props }) => (text === '\n' ? isLabel ? xml('text:span', null, text) : xml('text:line-break') : xml('text:span', { 'text:style-name': this.#book.style('text', [this.#character({ ...font, ...props })]) }, text)));
  }

  #marker(marker: Marker | undefined, plot: Plot, series: Series, count: number): { readonly properties: Attributes; readonly fill?: ChartLook['fill'] } {
    const has = plot.type === 'scatter' ? !['line', 'smooth', 'none'].includes(plot.scatterStyle ?? '') : plot.type === 'radar' ? plot.radarStyle === 'marker' : plot.markers ?? false;
    const wanted = marker?.symbol ?? (has ? 'auto' : 'none');
    if (wanted === 'none') return { properties: { 'chart:symbol-type': 'none' } };
    const symbol = wanted === 'auto' || wanted === 'picture' ? AUTOMATIC_SYMBOLS[series.index % AUTOMATIC_SYMBOLS.length]! : wanted, size = toLength(marker?.size ?? 7);
    const look = plainLook({ ...this.#auto.marker(series.index, count) }, this.#theme), fill = marker?.fill ?? look.fill;
    return { properties: { 'chart:symbol-type': 'named-symbol', 'chart:symbol-name': MORE_SYMBOLS.write(marker?.shape) ?? SYMBOLS.write(symbol), 'chart:symbol-width': size, 'chart:symbol-height': size }, ...(fill && { fill }) };
  }

  #labels(labels: DataLabel | undefined, { values: amounts, sizes }: Series, pie: boolean, hasWords = false): { readonly properties: Attributes; readonly children: readonly XmlElement[]; readonly text: TextLook; readonly format: string | undefined } | undefined {
    if (!labels || labels.hidden) return undefined;
    // The value of a bubble is its size here.
    const { showPercent, showCategory, showSeries, showLegendKey, separator, position } = labels, showValue = sizes ? labels.showSize : labels.showValue, values = sizes ?? amounts, { format, isLinked } = this.#format(labels, showValue && !showPercent ? values : undefined);
    if (!showValue && !showPercent && !showCategory && !showSeries && !hasWords) return undefined;
    const between = separator ?? (pie ? '\n' : ', ');
    return {
      properties: {
        'chart:data-label-number': showValue && showPercent ? 'value-and-percentage' : showPercent ? 'percentage' : showValue ? 'value' : 'none', 'chart:data-label-text': toBoolean(showCategory ?? false), 'chart:data-label-series': toBoolean(showSeries ?? false),
        'chart:data-label-symbol': toBoolean(showLegendKey ?? false), 'chart:label-position': POSITIONS.write(position), 'chart:link-data-style-to-source': toBoolean(isLinked), ...writeLabelBox(labels, this.#out.rgb.bind(this.#out)),
      },
      children: [xml('chart:label-separator', null, xml('text:p', null, between === '\n' ? xml('text:line-break') : between))], text: labels, format,
    };
  }

  #errors({ type, amount, value, plus, minus }: ErrorBars): Attributes {
    const limit = amount === 'fixed' ? text(value) : undefined;
    return {
      'chart:error-category': amount === 'percentage' ? 'percentage' : ERRORS.write(amount), 'chart:error-upper-indicator': toBoolean(type !== 'minus'), 'chart:error-lower-indicator': toBoolean(type !== 'plus'),
      'chart:error-percentage': amount === 'percentage' ? text(value) : undefined, 'chart:error-upper-limit': limit, 'chart:error-lower-limit': limit, 'chart:error-upper-range': this.#cells(plus), 'chart:error-lower-range': this.#cells(minus),
    };
  }
}
const text = (value: number | undefined): string | undefined => (value === undefined ? undefined : String(value));

// The words of a title or a label, cut where the letters change. '\n' alone is a new line.
interface Piece { readonly text: string; readonly props: CharacterProps }
function piecesOf({ blocks }: RichText, valueOf: (field: string) => DataValue | undefined = () => undefined): Piece[] {
  const pieces: Piece[] = [];
  const add = (words: string, props: CharacterProps): void => {
    const last = pieces.at(-1);
    if (last && last.text !== '\n' && words !== '\n' && equal(last.props, props)) pieces[pieces.length - 1] = { text: last.text + words, props };
    else if (words) pieces.push({ text: words, props });
  };
  for (const [i, { content }] of blocks.filter(isParagraph).entries()) {
    if (i) add('\n', pieces.at(-1)?.props ?? content[0]?.props ?? {});
    for (const { text: own, embed, props } of content) {
      const field = embed?.type === 'field' ? (embed as TextField) : undefined, said = own ?? (field ? String(valueOf(field.field) ?? field.text) : '');
      for (const part of said.split(/(\v)/)) add(part === '\v' ? '\n' : part, props);
    }
  }
  return pieces;
}

// Categories in groups are in one cell: as a list of the names of the groups that begin with it and its own, and together.
function inGroups(values: readonly DataValue[], levels: readonly (readonly DataValue[])[]): (row: number) => XmlElement {
  const all = [...levels.toReversed(), values], now: string[] = [], word = (value: DataValue | undefined): string => String(value ?? '');
  return (row) => {
    const names = all.map((level) => word(level[row]));
    names.forEach((name, i) => { if (name || i === all.length - 1) now[i] = name; });
    return xml('table:table-cell', { 'office:value-type': 'string' }, xml('text:p', null, now.filter(Boolean).join(' ')), xml('text:list', null, names.map((name) => xml('text:list-item', null, xml('text:p', null, name)))));
  };
}
