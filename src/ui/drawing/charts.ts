// Charts: which kind, what is shown of it, and the numbers in it.
import type { ChartKind } from '../../core/chart/create.ts';
import { chartIn } from '../../core/chart/edit/context.ts';
import { insertCategories, newChart, removeCategories, setCells, switchRowsAndColumns } from '../../core/chart/edit/data.ts';
import { CHART_COLORS } from '../../core/chart/edit/colors.ts';
import { kindOf, setKind } from '../../core/chart/edit/kind.ts';
import { setElements, type Elements } from '../../core/chart/edit/parts.ts';
import { removeSeries, addSeries } from '../../core/chart/edit/series.ts';
import { CHART_STYLES, setColors, setStyle } from '../../core/chart/edit/styles.ts';
import { resolveColor } from '../../core/color.ts';
import { chart as chartDrawing } from '../../core/drawing/edit/insert.ts';
import type { Entries } from '../kit/control.ts';
import { h, icon, onPress, setAttribute } from '../kit/dom.ts';
import * as icons from '../kit/icons/sheet.ts';
import { openDialog } from '../kit/form.ts';
import type { DrawingUi } from './ui.ts';

const KINDS: readonly (readonly [string, readonly (readonly [ChartKind, string])[]])[] = [
  ['Columns and bars', [['column', 'Columns'], ['columnStacked', 'Stacked columns'], ['columnPercent', 'Columns to 100%'], ['bar', 'Bars'], ['barStacked', 'Stacked bars'], ['barPercent', 'Bars to 100%']]],
  ['Lines and areas', [['line', 'Lines'], ['lineMarkers', 'Lines with markers'], ['lineStacked', 'Stacked lines'], ['area', 'Areas'], ['areaStacked', 'Stacked areas'], ['areaPercent', 'Areas to 100%']]],
  ['Shares', [['pie', 'Pie'], ['doughnut', 'Doughnut'], ['treemap', 'Treemap'], ['sunburst', 'Sunburst'], ['funnel', 'Funnel']]],
  ['Points', [['scatter', 'Points'], ['scatterSmooth', 'Smooth curves'], ['scatterLines', 'Points joined by lines'], ['bubble', 'Bubbles'], ['radar', 'Radar'], ['radarFilled', 'Filled radar']]],
  ['Statistics', [['histogram', 'Histogram'], ['pareto', 'Pareto'], ['boxWhisker', 'Boxes and whiskers'], ['waterfall', 'Waterfall'], ['stockOpenHighLowClose', 'Stock']]],
];

const PICTURES: Readonly<Record<string, string>> = {
  bar: 'M4 5h9M4 10h15M4 15h6M4 20h12', line: icons.chartLine, area: icons.chartArea, pie: icons.chartPie, doughnut: 'M12 3a9 9 0 1 0 9 9h-5a4 4 0 1 1-4-4zM16 4a9 9 0 0 1 4 5', scatter: icons.chartScatter, radar: 'M12 3l8 6l-3 10h-10l-3-10zM12 8l4 3l-2 5h-4l-2-5z',
};
const pictureOf = (kind: string): string => Object.entries(PICTURES).find(([name]) => kind.toLowerCase().includes(name))?.[1] ?? icons.chart;

export const kindPanel = (pick: (kind: ChartKind) => void, now?: ChartKind): Node => h('div', {}, ...KINDS.flatMap(([group, all]) => [h('div', { class: 'to-heading' }, group), h('div', { class: 'to-gallery', style: { '--columns': '6' } }, ...all.map(([kind, label]) => {
  const tile = h('button', { class: 'to-tile', type: 'button', 'aria-label': label, title: label, 'aria-checked': kind === now ? 'true' : undefined }, icon(pictureOf(kind), 22));
  onPress(tile, () => { pick(kind); }, 'touch');
  return tile;
}))]));

export const newChartPanel = (ui: DrawingUi, close: () => void): Node => kindPanel((kind) => {
  close();
  if (ui.putChart) ui.kit.track(ui.putChart(kind));
  else ui.kit.track(ui.tool({ make: (frame) => chartDrawing(newChart(kind), frame), size: [360, 216] }));
});

export function chartKindPanel(ui: DrawingUi, close: () => void): Node {
  const { chart } = ui, now = chart && chartIn(ui.root, chart);
  return kindPanel((kind) => { close(); ui.onChart((document, at) => setKind(document, at, kind)); }, now && kindOf(now));
}

const PARTS: readonly (readonly [keyof Elements, string, Elements[keyof Elements]])[] = [
  ['title', 'Title', true], ['axisTitles', 'Titles of the axes', true], ['axes', 'Axes', true], ['majorGridlines', 'Gridlines', true], ['minorGridlines', 'Fine gridlines', true], ['labels', 'Values', true], ['dataTable', 'Table of the data', true], ['trendline', 'Trendline', true], ['errorBars', 'Error bars', true],
];

export function partEntries(ui: DrawingUi): Entries<DrawingUi> {
  const chart = ui.chart && chartIn(ui.root, ui.chart), first = chart?.series[0];
  const has: Partial<Record<keyof Elements, boolean>> = {
    title: chart?.title !== undefined, axisTitles: chart?.axes.some(({ title }) => title) ?? false, axes: chart?.axes.some(({ hidden }) => !hidden) ?? false, majorGridlines: chart?.axes.some(({ majorGridlines }) => majorGridlines) ?? false, minorGridlines: chart?.axes.some(({ minorGridlines }) => minorGridlines) ?? false,
    labels: first?.labels !== undefined || chart?.plots.some(({ labels }) => labels) || false, dataTable: chart?.dataTable !== undefined, trendline: (first?.trendlines?.length ?? 0) > 0, errorBars: (first?.errorBars?.length ?? 0) > 0,
  };
  return [
    ...PARTS.map(([part, label, on]) => ({ label, on: has[part] ?? false, run: () => { ui.onChart((document, at) => setElements(document, at, { [part]: has[part] ? false : on })); } })), '-',
    { label: 'Legend', menu: ([['right', 'To the right'], ['top', 'Above'], ['left', 'To the left'], ['bottom', 'Below'], [false, 'None']] as const).map(([legend, label]) => ({ label, on: (chart?.legend?.position ?? false) === legend, one: true, run: () => { ui.onChart((document, at) => setElements(document, at, { legend })); } })) },
  ];
}

export function lookPanel(ui: DrawingUi, close: () => void): Node {
  const tiles = Object.keys(CHART_STYLES).map((name) => {
    const button = h('button', { class: 'to-item', type: 'button' }, h('span', {}, name));
    onPress(button, () => { close(); ui.onChart((document, at) => setStyle(document, at, name)); }, 'touch');
    return button;
  });
  const colors = Object.entries(CHART_COLORS).map(([name, colorAt]) => {
    const button = h('button', { class: 'to-item', type: 'button', 'aria-label': name, style: { gap: '3px' } }, ...[0, 1, 2, 3, 4, 5].map((index) => {
      const [red, green, blue] = resolveColor(colorAt(index, 6), ui.colors);
      return h('i', { style: { width: '22px', height: '18px', 'border-radius': '3px', background: `rgb(${red} ${green} ${blue})` } });
    }));
    onPress(button, () => { close(); ui.onChart((document, at) => setColors(document, at, name)); }, 'touch');
    return button;
  });
  return h('div', {}, h('div', { class: 'to-heading' }, 'Styles'), ...tiles, h('div', { class: 'to-heading' }, 'Colors'), ...colors);
}

// The numbers as a table to type in. What is typed is in the chart at once.
export function dataDialog(ui: DrawingUi): void {
  const table = h('table', { style: { 'border-collapse': 'collapse', width: '100%' } });
  const chartNow = () => (ui.chart ? chartIn(ui.root, ui.chart) : undefined);
  const cell = (value: unknown, label: string, change: (text: string) => void): HTMLElement => {
    const input = h('input', { class: 'to-field', type: 'text', value: value ?? '', 'aria-label': label, style: { 'border-radius': '0', 'min-width': '70px' } });
    input.addEventListener('change', () => { change(input.value); });
    input.addEventListener('keydown', (event) => {
      const by = { Enter: 1, ArrowDown: 1, ArrowUp: -1 }[event.key], { rowIndex } = input.closest('tr')!, { cellIndex } = input.closest('td')!;
      if (!by) return;
      event.preventDefault();
      table.rows[rowIndex + by]?.cells[cellIndex]?.querySelector('input')?.focus();
    });
    return h('td', { style: { padding: '0' } }, input);
  };
  const typed = (text: string): string | number | null => { const number = Number(text.trim().replace(',', '.')); return text.trim() === '' ? null : Number.isFinite(number) ? number : text; };
  const set = (row: number, column: number) => (text: string): void => { ui.onChart((document, at) => setCells(document, at, row, column, [[typed(text)]])); };
  function show(): void {
    const chart = chartNow();
    if (!chart) return;
    const { series } = chart, categories = series[0]?.categories?.values ?? [], count = Math.max(categories.length, ...series.map(({ values }) => values?.values?.length ?? 0));
    table.replaceChildren(
      h('tr', {}, h('td', {}), ...series.map(({ name }, column) => cell(name?.values?.[0], `Name of series ${column + 1}`, set(0, column + 1)))),
      ...Array.from({ length: count }, (_, row) => h('tr', {}, cell(categories[row], `Category ${row + 1}`, set(row + 1, 0)), ...series.map(({ values }, column) => cell(values?.values?.[row], `Series ${column + 1}, category ${row + 1}`, set(row + 1, column + 1))))));
  }
  const button = (label: string, act: () => void): HTMLElement => {
    const one = h('button', { class: 'to-do', type: 'button' }, label);
    onPress(one, () => { act(); show(); });
    return one;
  };
  const count = (): number => chartNow()?.series[0]?.values?.values?.length ?? 0;
  show();
  const buttons = h('div', { class: 'to-actions', style: { 'justify-content': 'flex-start', 'flex-wrap': 'wrap', 'padding-top': '12px' } },
    button('Add row', () => { ui.onChart((document, at) => insertCategories(document, at, count())); }), button('Remove row', () => { ui.onChart((document, at) => removeCategories(document, at, count() - 1)); }),
    button('Add column', () => { const number = (chartNow()?.series.length ?? 0) + 1; ui.onChart((document, at) => addSeries(document, at, { name: { values: [`Series ${number}`] }, values: { values: Array.from({ length: count() }, () => null) } })); }),
    button('Remove column', () => { ui.onChart((document, at) => removeSeries(document, at, [(chartNow()?.series.length ?? 1) - 1])); }), button('Switch rows and columns', () => { ui.onChart((document, at) => switchRowsAndColumns(document, at)); }));
  setAttribute(table, 'aria-label', 'Data of the chart');
  openDialog(ui.kit, 'Data', h('div', { style: { overflow: 'auto', 'max-height': '70dvh', padding: '0 6px 6px' } }, table, buttons), { width: 640 });
}
