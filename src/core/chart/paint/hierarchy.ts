// Treemaps and sunbursts: values of categories in groups of groups, as areas in areas or rings around rings.
import type { CharacterProps } from '../../text/properties.ts';
import type { ShapeLook } from '../../drawing/model.ts';
import { rectPath, type Item, type Rect } from '../../paint/scene.ts';
import type { DataValue } from '../model.ts';
import { largest } from '../scale.ts';
import { nameOf, valueText, type PlotView, type SeriesView } from './data.ts';
import type { ChartElement } from './elements.ts';
import { labelsOf } from './labels.ts';
import { combine, draw, tagged, type Kit } from './look.ts';
import { onCircle, ringPath } from './round.ts';
import { asNumber } from './statistics.ts';
import { fontOf, layoutLabel, paintTurned, textWidth } from './text.ts';

export interface Branch {
  readonly name: string;
  readonly index: number;                  // by which its look and its label are found: branches and leaves are counted as they come
  readonly row: number;                    // of its value, or of the first of those in it
  readonly size: number;
  readonly children: readonly Branch[];    // the largest first
}

// Groups are named at their first member, or at each. A row whose inner names are missing ends further out. Where there are
// no names at all, the rows are numbered.
export function branchesOf({ series: { categories, values } }: SeriesView): Branch[] {
  const levels: readonly (readonly DataValue[])[] = categories ? [...(categories.levels ?? []).toReversed(), categories.values ?? []] : [(values?.values ?? []).map((_, row) => row + 1)];
  const rows = (values?.values ?? []).map((value, index) => ({ index, size: Math.max(asNumber(value), 0) }));
  let count = 0;
  const inside = (members: typeof rows, level: number): Branch[] => {
    const names = levels[level];
    if (!names) return [];
    const groups: { name: string; members: typeof rows }[] = [], innermost = level === levels.length - 1;
    for (const row of members) {
      const name = names[row.index], text = name === null || name === undefined ? '' : String(name), last = groups.at(-1);
      if (!innermost && last && (!text || text === last.name)) last.members.push(row);
      else groups.push({ name: text, members: [row] });
    }
    return groups.map(({ name, members: own }): Branch => {
      const index = name ? count++ : -1, children = inside(own, level + 1).filter((child) => child.name !== '');
      return { name, index, row: own[0]!.index, size: own.reduce((sum, { size }) => sum + size, 0), children };
    }).filter(({ size }) => size > 0).toSorted((a, b) => b.size - a.size);
  };
  return inside(rows, 0);
}

const lookOf = (view: SeriesView, top: number, count: number, branch: Branch, kit: Kit): ShapeLook =>
  combine(combine(combine(kit.auto.filled(top, count), { line: { width: 1, fill: { type: 'solid', color: { theme: 'bg1' } } } }), view.series), view.series.points?.[branch.index]);

export const topLooks = (view: SeriesView, kit: Kit): { readonly name: string; readonly look: ShapeLook }[] => {
  const branches = branchesOf(view).toSorted((a, b) => a.index - b.index);
  return branches.map((branch, i) => ({ name: branch.name, look: lookOf(view, i, branches.length, branch, kit) }));
};

// The colors go by the order of the data, not by size.
const placesOf = (branches: readonly Branch[]): Map<Branch, number> => new Map(branches.toSorted((a, b) => a.index - b.index).map((branch, i) => [branch, i]));

interface Words {
  readonly text: string;
  readonly font: CharacterProps;
}

function wordsOf(view: SeriesView, { name, index, row, children }: Branch, kit: Kit): Words | undefined {
  const labels = labelsOf(view), single = labels?.points?.[index], { showSeries = false, showCategory = true, showValue = false, separator = ', ', format, hidden, font } = { ...labels, ...single };
  if (!labels || hidden) return undefined;
  const text = [showSeries && nameOf(view.series), showCategory && name, showValue && !children.length && valueText(view.series.values, row, format, kit.environment)].filter(Boolean).join(separator);
  return text ? { text, font: fontOf(kit.font, { color: { theme: 'bg1' } }, labels.font, font) } : undefined;
}

// Words that do not fit their line are not shown.
const fits = ({ text, font }: Words, room: number, kit: Kit): boolean => text.split(/\s+/).every((word) => textWidth(word, font, kit.environment) <= room);

// ---- treemaps ----

// Rectangles in proportion to sizes that come as near to squares as they can: rows are filled along the shorter side for
// as long as that makes them better.
export function squares(given: readonly number[], area: Rect): Rect[] {
  const total = given.reduce((sum, size) => sum + size, 0), found: Rect[] = [];
  if (!total || !(area.width > 0 && area.height > 0)) return given.map(() => ({ ...area, width: 0, height: 0 }));
  const sizes = given.map((size) => (size / total) * area.width * area.height);
  let { x, y, width, height } = area, start = 0;
  while (start < sizes.length) {
    const side = Math.min(width, height), worst = (row: readonly number[]): number => {
      const thick = row.reduce((sum, size) => sum + size, 0) / side;
      return largest(row.map((size) => Math.max(size / thick / thick, (thick * thick) / size)));
    };
    let end = start + 1;
    while (end < sizes.length && worst(sizes.slice(start, end + 1)) <= worst(sizes.slice(start, end))) end++;
    const row = sizes.slice(start, end), thick = side > 0 ? row.reduce((sum, size) => sum + size, 0) / side : 0;
    let along = 0;
    for (const size of row) {
      const long = thick > 0 ? size / thick : 0;
      found.push(width >= height ? { x, y: y + along, width: thick, height: long } : { x: x + along, y, width: long, height: thick });
      along += long;
    }
    if (width >= height) { x += thick; width = Math.max(width - thick, 0); } else { y += thick; height = Math.max(height - thick, 0); }
    start = end;
  }
  return found;
}

const INSET = 3.5, BANNER = 2;             // around text, and a banner's height in letters

export function drawTreemap(plot: PlotView, area: Rect, kit: Kit): Item[] {
  const [view] = plot.series;
  if (!view) return [];
  const branches = branchesOf(view), places = placesOf(branches), size = fontOf(kit.font, labelsOf(view)?.font).size ?? 9;
  const text = (words: Words | undefined, { x, y, width, height }: Rect, at: 'top' | 'bottom'): Item[] => {
    const room = width - 2 * INSET;
    if (!words || !fits(words, room, kit)) return [];
    const label = layoutLabel(words.text, words.font, kit.environment, { width: room, align: 'left' });
    return label.height + INSET <= height ? [...label.paint(x + INSET, at === 'top' ? y + INSET : y + height - INSET - label.height)] : [];
  };
  const parents = view.series.parentLabels ?? 'overlapping';
  const boxes = squares(branches.map((branch) => branch.size), area);
  return branches.flatMap((top, i) => {
    const place = places.get(top)!, box = boxes[i]!, banner = parents === 'banner' && top.children.length > 0 && box.height > size * BANNER * 2 ? size * BANNER : 0;
    const leaf = (branch: Branch, at: Rect): Item[] => {
      const source: ChartElement = { element: 'series', series: view.index, point: branch.index };
      if (branch.children.length) return squares(branch.children.map((child) => child.size), at).flatMap((part, j) => leaf(branch.children[j]!, part));
      return tagged([...draw(kit, rectPath(at), lookOf(view, place, branches.length, branch, kit), { box: at }), ...text(wordsOf(view, branch, kit), at, 'bottom')], source);
    };
    const inner = { ...box, y: box.y + banner, height: box.height - banner }, look = lookOf(view, place, branches.length, top, kit);
    const head = { ...box, height: banner };
    return [
      ...leaf(top, inner),
      ...(banner ? [...draw(kit, rectPath(head), look, { box: head }), ...text(wordsOf(view, top, kit), head, 'top')] : []),
      ...(parents === 'overlapping' && top.children.length ? text(wordsOf(view, top, kit), box, 'top') : []),
    ];
  });
}

// ---- sunbursts ----

const TIGHT = 0.95;                        // so much of a label's height has to have room where its ring is narrowest

const depthOf = (branches: readonly Branch[]): number => branches.reduce((depth, { children }) => Math.max(depth, 1 + depthOf(children)), 0);

export function drawSunburst(plot: PlotView, area: Rect, kit: Kit): Item[] {
  const [view] = plot.series;
  if (!view) return [];
  const branches = branchesOf(view), places = placesOf(branches), rings = depthOf(branches), total = branches.reduce((sum, { size }) => sum + size, 0);
  if (!rings || !total) return [];
  const center = [area.x + area.width / 2, area.y + area.height / 2] as const, radius = Math.min(area.width, area.height) / 2, ring = radius / (rings + 1);
  const items: Item[] = [], box: Rect = { x: center[0] - radius, y: center[1] - radius, width: 2 * radius, height: 2 * radius };
  const draws = (parts: readonly Branch[], start: number, level: number, top?: number): void => {
    let from = start;
    for (const branch of parts) {
      const to = from + (branch.size / total) * 360, inner = radius - (rings - level) * ring, place = top ?? places.get(branch)!;
      if (branch.name) {
        const drawn = draw(kit, ringPath(center, inner, inner + ring, from, to), lookOf(view, place, branches.length, branch, kit), { box });
        items.push(...tagged([...drawn, ...ringLabel(wordsOf(view, branch, kit), inner, from, to)], { element: 'series', series: view.index, point: branch.index }));
      }
      draws(branch.children, from, level + 1, place);
      from = to;
    }
  };
  // Along the radius, readable from the bottom or the side, and on several lines where its words have room.
  const ringLabel = (words: Words | undefined, inner: number, from: number, to: number): Item[] => {
    if (!words || !fits(words, ring, kit)) return [];
    const label = layoutLabel(words.text, words.font, kit.environment, { width: ring }), middle = (from + to) / 2, arc = ((to - from) * Math.PI * inner) / 180;
    if (label.height * TIGHT > arc) return [];
    const [x, y] = onCircle(center, inner + ring / 2, middle), turn = ((middle % 360) + 360) % 360;
    return [...paintTurned(label, turn < 180 ? turn - 90 : turn + 90, [0.5, 0.5], x, y)];
  };
  draws(branches, 0, 0);
  return items;
}
