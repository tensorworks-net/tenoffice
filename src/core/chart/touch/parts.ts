// The parts of a chart as somebody goes from one to another, with a pointer or with the arrow keys.
import type { Arrow } from '../../drawing/edit/keys.ts';
import { equal } from '../../equal.ts';
import type { Chart } from '../model.ts';
import { entriesOf, type ChartElement } from '../paint/elements.ts';

export type ChartPart = ChartElement | { readonly element: 'labels'; readonly series: number }; // all labels of a series, which nothing is drawn for

// What a part belongs to: a point to its series, an entry to the legend, a title to its axis.
export function ownerOf(part: ChartPart): ChartPart {
  if ('series' in part) return { element: 'series', series: part.series };
  if ('axis' in part) return { element: 'axis', axis: part.axis };
  return part.element === 'legendEntry' ? { element: 'legend' } : part;
}

// What there are many of is taken together first: the points of a series, its labels, the entries of the legend. So it is in Office.
const together = (part: ChartPart): ChartPart => (part.element === 'label' ? { element: 'labels', series: part.series } : part.element === 'series' || part.element === 'legendEntry' ? ownerOf(part) : part);

// Which part a click selects, by what is there (`hitTest`) and what was selected before: the second click takes the one alone.
export function clicked(found: ChartPart, selected?: ChartPart): ChartPart {
  const all = together(found);
  return selected && equal(together(selected), all) ? found : all;
}

// Up and down lead from one to the next of those that belong to none, left and right through everything.
export function nextPart(elements: readonly ChartElement[], from: ChartPart | undefined, direction: Arrow): ChartElement | undefined {
  const groups = [...Map.groupBy(elements, (element) => JSON.stringify(ownerOf(element))).values()].map((members) =>
    members.toSorted((a, b) => Number(!equal(a, ownerOf(a))) - Number(!equal(b, ownerOf(b)))));
  const all = groups.flat(), by = direction === 'down' || direction === 'right' ? 1 : -1, through = direction === 'left' || direction === 'right';
  const at = from ? all.findIndex((element) => equal(element, from)) : -1, group = from ? groups.findIndex((members) => equal(ownerOf(members[0]!), ownerOf(from))) : -1;
  if (group < 0) return through || by > 0 ? all.at(by > 0 ? 0 : -1) : groups.at(-1)?.[0];
  if (through && at >= 0) return all[(at + by + all.length) % all.length];
  const first = groups[group]![0]!;
  return by < 0 && !equal(first, from) ? first : groups[(group + by + groups.length) % groups.length]![0];
}

// What an entry of the legend stands for: a series, a point of one, or a trendline. Everything else stands for itself.
export function meantBy(chart: Chart, part: ChartPart): ChartPart {
  if (part.element !== 'legendEntry') return part;
  const { plots, series } = chart, entry = entriesOf(chart)[part.entry] ?? '', [index, line] = entry.split('/'), at = series.findIndex((one) => `${one.index}` === index);
  if (at >= 0) return line === undefined ? { element: 'series', series: at } : { element: 'trendline', series: at, index: Number(line) };
  const colon = entry.lastIndexOf(':'), first = series.findIndex(({ plot, hidden }) => !hidden && plot === entry.slice(0, colon) && plots.some(({ id }) => id === plot));
  return colon >= 0 && first >= 0 ? { element: 'series', series: first, point: Number(entry.slice(colon + 1)) } : part;
}
