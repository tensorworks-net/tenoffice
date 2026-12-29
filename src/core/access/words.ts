// What has to be said and is not in the document. A table, so that an application can bring that of another language.
import type { PlotType } from '../chart/model.ts';
import { entryOf } from '../entries.ts';

export interface AccessWords {
  readonly page: (number: string) => string;
  readonly slide: (number: number, title: string) => string;
  readonly slideRole: string;              // what a slide is called instead of a group
  readonly header: string;
  readonly footer: string;
  readonly footnote: (number: string) => string;
  readonly endnote: (number: string) => string;
  readonly footnotes: string;
  readonly speakerNotes: string;
  readonly comments: string;
  readonly comment: (author: string, about: string) => string;
  readonly resolved: string;
  readonly inserted: (author: string) => string;
  readonly deleted: (author: string) => string;
  readonly moved: (author: string) => string;
  readonly table: string;
  readonly things: Readonly<Record<Thing, string>>;
  readonly unnamed: (thing: string, inside: string) => string; // a diagram, and the first of what it says
  readonly connects: (thing: string, from: string, to: string) => string; // a line of a drawing, and what it holds on to: '' for nothing
  readonly placeholder: (what: string) => string;
  readonly field: string;
  readonly checkbox: string;
  readonly choice: string;
  readonly chart: ChartWords;
  readonly context: ContextWords;
  readonly grid: GridWords;
}

export type Thing = 'picture' | 'video' | 'audio' | 'shape' | 'line' | 'chart' | 'diagram' | 'object' | 'ink' | 'group' | 'art' | 'control' | 'textBox' | 'equation';

export interface ChartWords {
  readonly kinds: Readonly<Record<PlotType, string>>;
  readonly horizontal: string;             // instead of 'bar', for bars that lie
  readonly stacked: (kind: string) => string;
  readonly combined: (kinds: readonly string[]) => string;
  readonly titled: (kind: string, title: string) => string;
  readonly about: (series: readonly string[], more: number) => string;
  readonly along: (first: string, last: string, count: number) => string;
  readonly between: (series: string, lowest: string, highest: string) => string;
  readonly empty: string;
  readonly parts: ChartPartWords;
}

// For the parts of a chart, under the pointer or reached with the arrow keys: core/chart/touch.
export interface ChartPartWords extends Readonly<Record<'chart' | 'plotArea' | 'title' | 'legend' | 'legendEntry' | 'dataTable' | 'floor' | 'sideWall' | 'backWall' | 'axis' | 'shape'
  | 'dropLines' | 'highLowLines' | 'upBars' | 'downBars' | 'seriesLines', string>> {
  readonly axisOf: (direction: 'horizontal' | 'vertical' | 'depth', type: 'category' | 'value' | 'series', isSecond: boolean) => string;
  readonly ofAxis: Readonly<Record<'axisTitle' | 'axisUnits' | 'majorGridlines' | 'minorGridlines', (axis: string) => string>>;
  readonly point: (series: string, category: string) => string;
  readonly range: (lowest: string, highest: string) => string;
  readonly share: (value: string, percent: string) => string;
  readonly xy: (x: string, y: string) => string;
  readonly sized: (point: string, size: string) => string;
  readonly labels: (series: string) => string;
  readonly errorBars: (series: string) => string;
}

// For what changes around the caret, see announce.ts.
export interface ContextWords {
  readonly heading: (level: number) => string;
  readonly list: (count: number) => string;
  readonly item: (level: number, position: number, count: number) => string;
  readonly table: (rows: number, columns: number) => string;
  readonly cell: (row: number, column: number) => string;
  readonly link: string;
  readonly commented: string;
  readonly leaving: (what: string) => string;
  readonly out: Readonly<Record<'table' | 'list' | 'link' | 'header' | 'footer' | 'note' | 'group' | 'marked', string>>;
  readonly selected: (what: string) => string;
  readonly size: (width: number, height: number) => string; // in points
  readonly checked: string;
  readonly unchecked: string;
  readonly blank: string;
}

// For the cells of a sheet.
export interface GridWords {
  readonly used: (first: string, last: string) => string; // the first and the last cell with something in it
  readonly column: (letters: string, title: string) => string; // of a table whose own headings are out of sight
  readonly formula: (formula: string) => string;
  readonly commented: string;
  readonly choice: string;                 // it has a list to choose from
  readonly filter: string;                 // it has a button to filter by,
  readonly filtered: string;               // and that has been done
  readonly ascending: string;
  readonly descending: string;
  readonly sparkline: (cells: string) => string;
  readonly icon: (set: string, number: number) => string; // of a conditional format: '3Arrows', from 0, which is for the lowest values
  readonly none: string;                   // a button of a slicer that nothing is left of
}

const of = (what: string) => (author: string): string => (author ? `${what} by ${author}` : what);
const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const joined = (parts: readonly string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);

// From the one for the lowest values up.
const ICONS: Readonly<Record<string, string>> = {
  '3Arrows': 'Red arrow down, Yellow arrow to the side, Green arrow up', '3ArrowsGray': 'Arrow down, Arrow to the side, Arrow up',
  '4Arrows': 'Red arrow down, Yellow arrow falling, Yellow arrow rising, Green arrow up', '4ArrowsGray': 'Arrow down, Arrow falling, Arrow rising, Arrow up',
  '5Arrows': 'Red arrow down, Yellow arrow falling, Yellow arrow to the side, Yellow arrow rising, Green arrow up',
  '5ArrowsGray': 'Arrow down, Arrow falling, Arrow to the side, Arrow rising, Arrow up',
  '3Triangles': 'Red triangle down, Yellow dash, Green triangle up', '3Flags': 'Red flag, Yellow flag, Green flag',
  '3TrafficLights1': 'Red light, Yellow light, Green light', '3TrafficLights2': 'Red light, Yellow light, Green light',
  '4TrafficLights': 'Black light, Red light, Yellow light, Green light', '4RedToBlack': 'Black circle, Gray circle, Pink circle, Red circle',
  '3Signs': 'Red diamond, Yellow triangle, Green circle', '3Symbols': 'Red cross, Yellow exclamation mark, Green check mark',
  '3Symbols2': 'Red cross, Yellow exclamation mark, Green check mark', '3Stars': 'Empty star, Half a star, Full star',
  '4Rating': '1 of 4 bars, 2 of 4 bars, 3 of 4 bars, 4 of 4 bars', '5Rating': '0 of 4 bars, 1 of 4 bars, 2 of 4 bars, 3 of 4 bars, 4 of 4 bars',
  '5Quarters': 'Empty circle, Circle a quarter full, Circle half full, Circle three quarters full, Full circle',
  '5Boxes': '0 of 4 boxes, 1 of 4 boxes, 2 of 4 boxes, 3 of 4 boxes, 4 of 4 boxes',
};

export const ENGLISH: AccessWords = {
  page: (number) => `Page ${number}`,
  slide: (number, title) => (title ? `Slide ${number}: ${title}` : `Slide ${number}`),
  slideRole: 'slide',
  header: 'Header', footer: 'Footer',
  footnote: (number) => `Footnote ${number}`, endnote: (number) => `Endnote ${number}`, footnotes: 'Footnotes',
  speakerNotes: 'Speaker notes',
  comments: 'Comments',
  comment: (author, about) => `${author ? `Comment by ${author}` : 'Comment'}${about ? ` on “${about}”` : ''}`,
  resolved: 'resolved',
  inserted: of('Inserted'), deleted: of('Deleted'), moved: of('Moved'),
  table: 'Table',
  things: {
    picture: 'Picture', video: 'Video', audio: 'Sound', shape: 'Shape', line: 'Line', chart: 'Chart', diagram: 'Diagram', object: 'Embedded object', ink: 'Drawing by hand', group: 'Group',
    art: 'Decorative text', control: 'Control', textBox: 'Text box', equation: 'Equation',
  },
  unnamed: (thing, inside) => (inside ? `${thing}: ${inside}` : thing),
  connects: (thing, from, to) => `${thing}${from ? ` from ${from}` : ''}${to ? ` to ${to}` : ''}`,
  placeholder: (what) => `Empty placeholder: ${what}`,
  field: 'Text field', checkbox: 'Checkbox', choice: 'List to choose from',
  chart: {
    kinds: {
      bar: 'Column chart', line: 'Line chart', area: 'Area chart', pie: 'Pie chart', doughnut: 'Doughnut chart', ofPie: 'Pie chart with a part taken out', scatter: 'Scatter chart', bubble: 'Bubble chart',
      radar: 'Radar chart', stock: 'Stock chart', surface: 'Surface chart', waterfall: 'Waterfall chart', treemap: 'Treemap', sunburst: 'Sunburst chart', histogram: 'Histogram', paretoLine: 'Pareto chart',
      boxWhisker: 'Box and whisker chart', funnel: 'Funnel chart', map: 'Map',
    },
    horizontal: 'Bar chart',
    stacked: (kind) => `Stacked ${kind.charAt(0).toLowerCase()}${kind.slice(1)}`,
    combined: (kinds) => `Combined chart: ${joined(kinds.map((kind) => kind.toLowerCase()))}`,
    titled: (kind, title) => `${kind}: ${title}`,
    about: (series, more) => joined(more ? [...series, `${more} more`] : series),
    along: (first, last, count) => (count > 1 ? `${first} to ${last}` : first),
    between: (series, lowest, highest) => (lowest === highest ? `${series}: ${lowest}` : `${series}: from ${lowest} to ${highest}`),
    empty: 'without data',
    parts: {
      chart: 'Chart area', plotArea: 'Plot area', title: 'Chart title', legend: 'Legend', legendEntry: 'Legend entry', dataTable: 'Data table', floor: 'Floor', sideWall: 'Side wall', backWall: 'Back wall', axis: 'Axis', shape: 'Shape',
      dropLines: 'Drop lines', highLowLines: 'High-low lines', upBars: 'Up bars', downBars: 'Down bars', seriesLines: 'Series lines',
      axisOf: (direction, type, isSecond) => capital(`${isSecond ? 'secondary ' : ''}${direction} (${type}) axis`),
      ofAxis: { axisTitle: (axis) => `${axis} title`, axisUnits: (axis) => `${axis} units`, majorGridlines: (axis) => `${axis} major gridlines`, minorGridlines: (axis) => `${axis} minor gridlines` },
      point: (series, category) => (category ? `${series}, ${category}` : series),
      range: (lowest, highest) => (lowest === highest ? lowest : `from ${lowest} to ${highest}`),
      share: (value, percent) => `${value} (${percent})`,
      xy: (x, y) => `(${x}, ${y})`,
      sized: (point, size) => `${point}, size ${size}`,
      labels: (series) => `Labels of ${series}`,
      errorBars: (series) => `Error bars of ${series}`,
    },
  },
  context: {
    heading: (level) => `heading level ${level}`,
    list: (count) => `list with ${count} ${count === 1 ? 'item' : 'items'}`,
    item: (level, position, count) => `${position} of ${count}${level > 1 ? `, level ${level}` : ''}`,
    table: (rows, columns) => `table with ${rows} ${rows === 1 ? 'row' : 'rows'} and ${columns} ${columns === 1 ? 'column' : 'columns'}`,
    cell: (row, column) => `row ${row} column ${column}`,
    link: 'link',
    commented: 'has a comment',
    leaving: (what) => `out of ${what}`,
    out: { table: 'table', list: 'list', link: 'link', header: 'header', footer: 'footer', note: 'note', group: 'text box', marked: 'comment' },
    selected: (what) => `${what}, selected`,
    size: (width, height) => `${Math.round(width)} by ${Math.round(height)} points`,
    checked: 'checked', unchecked: 'not checked',
    blank: 'blank',
  },
  grid: {
    used: (first, last) => (first === last ? `Only ${first} is used` : `Used from ${first} to ${last}`),
    column: (letters, title) => `${letters}, ${title}`,
    formula: (formula) => `Formula: ${formula}`,
    commented: 'Has a comment', choice: 'Has a list to choose from',
    filter: 'Can be filtered', filtered: 'Is filtered', ascending: 'Sorted ascending', descending: 'Sorted descending',
    sparkline: (cells) => `Small chart of ${cells}`,
    icon: (set, number) => entryOf(ICONS, set)?.split(', ')[number] ?? '',
    none: 'no data',
  },
};
