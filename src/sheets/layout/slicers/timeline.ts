// Timelines: the days, months, quarters or years there are in a row, with the chosen ones marked.
import type { Rgba } from '../../../core/color.ts';
import { type Item, type Rect, rectPath, type Scene, solid } from '../../../core/paint/scene.ts';
import type { Slicer, SlicerItems } from '../../model.ts';
import type { Looks } from '../look.ts';
import { PIXEL } from '../sizes.ts';
import { filled, polygon } from '../vector.ts';
import { box, paintPane, textIn } from './pane.ts';
import type { SlicerStyle } from './style.ts';

type Dates = SlicerItems & { readonly from: 'dates' };
type Level = Dates['level'];

// Dates are days since 1970.
const DAY = 86_400_000;
const dayOf = (text: string): number => Date.parse(`${text}T00:00:00Z`) / DAY;
const parts = (day: number): { readonly year: number; readonly month: number; readonly date: number } => {
  const at = new Date(day * DAY);
  return { year: at.getUTCFullYear(), month: at.getUTCMonth(), date: at.getUTCDate() };
};
const first = (year: number, month: number): number => Date.UTC(year, month, 1) / DAY;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// The width of a period in pixels, how long one is in months, what is written over it, and over the first of several.
const LEVELS: Readonly<Record<Level, { readonly width: number; readonly months: number; readonly name: (day: number) => string; readonly above: (day: number) => string }>> = {
  years: { width: 50, months: 12, name: (day) => String(parts(day).year), above: () => '' },
  quarters: { width: 40, months: 3, name: (day) => `Q${Math.floor(parts(day).month / 3) + 1}`, above: (day) => String(parts(day).year) },
  months: { width: 36, months: 1, name: (day) => MONTHS[parts(day).month]!.toUpperCase(), above: (day) => String(parts(day).year) },
  days: { width: 22, months: 0, name: (day) => String(parts(day).date), above: (day) => `${MONTHS[parts(day).month]!.toUpperCase()} ${parts(day).year}` },
};

const begin = (day: number, months: number): number => {
  const { year, month } = parts(day);
  return months ? first(year, month - (month % months)) : day;
};
const next = (day: number, months: number): number => {
  const { year, month } = parts(day);
  return months ? first(year, month + months) : day + 1;
};

// 'Aug - Oct 2026', and 'All Periods' if nothing is chosen.
export function selectionText({ level, start, end, chosen }: Dates): string {
  if (!chosen || (chosen.start <= start && chosen.end >= end)) return 'All Periods';
  const from = dayOf(chosen.start), to = dayOf(chosen.end), a = parts(from), b = parts(to);
  const name = (day: number): string => (level === 'years' ? '' : level === 'days' ? `${MONTHS[parts(day).month]} ${parts(day).date}` : level === 'quarters' ? LEVELS.quarters.name(day) : MONTHS[parts(day).month]!);
  const one = name(from), other = name(to);
  if (a.year === b.year) return `${one === other ? one : `${one} - ${other}`} ${a.year}`.trim();
  return `${one} ${a.year} - ${other} ${b.year}`.replace(/ {2,}/g, ' ').trim();
}

const REST: Rgba = [217, 217, 217, 1], BLOCK = 20 * PIXEL;

export function paintTimeline(slicer: Slicer, items: Dates, frame: Rect, looks: Looks, style: SlicerStyle): Scene {
  const { level, start, end, chosen, scroll = chosen?.start ?? start, hides = [] } = items, { width: size, months, name, above } = LEVELS[level];
  const { scene, room } = paintPane(slicer, frame, looks, style, chosen !== undefined), { height } = looks.normal, plain = style.text('wholeTable');
  const accent = style.edge('headerRow', 'bottom') ?? style.fill('headerRow') ?? REST, width = size * PIXEL;
  let y = room.y;
  if (!hides.includes('selection')) scene.push(...textIn({ ...room, y, height }, selectionText(items), { paint: solid(accent) }, looks));
  if (!hides.includes('level')) {
    const arrow = room.x + room.width - 4 * PIXEL, middle = y + height / 2;
    scene.push(...textIn({ ...room, y, height, width: room.width - 12 * PIXEL }, level.toUpperCase(), plain, looks, 'right'), filled(polygon([arrow - 3, middle - 1.5], [arrow + 3, middle - 1.5], [arrow, middle + 2]), [100, 100, 100, 1]));
  }
  if (!hides.includes('selection') || !hides.includes('level')) y += height + 3 * PIXEL;
  const shown: Item[] = [], last = dayOf(end), names = y + (level === 'years' ? 0 : height), blocks = names + height;
  let day = begin(Math.max(dayOf(scroll), dayOf(start)), months), group: string | undefined;
  for (let x = room.x; x < room.x + room.width && day < last; x += width, day = next(day, months)) {
    const after = next(day, months), over = above(day), isChosen = chosen !== undefined && day <= dayOf(chosen.end) && after > dayOf(chosen.start);
    if (over !== group && level !== 'years') shown.push(...textIn({ x, y, width: Math.max(width * 3, 60), height }, (group = over), plain, looks));
    shown.push(...textIn({ x, y: names, width, height }, name(day), plain, looks), ...box({ x, y: blocks, width: width - PIXEL, height: BLOCK }, isChosen ? accent : REST));
  }
  scene.push({ type: 'group', items: shown, clip: rectPath({ ...room, height: Math.max(0, room.height + 4) }) });
  if (!hides.includes('scrollbar')) {
    const bar = { x: room.x, y: room.y + room.height - 8 * PIXEL, width: room.width, height: 10 * PIXEL }, from = dayOf(start), total = Math.max(1, last - from);
    const at = Math.max(0, Math.min(1, (begin(dayOf(scroll), months) - from) / total)), part = Math.min(1, Math.max(0.08, (day - begin(dayOf(scroll), months)) / total));
    if (bar.y > blocks + BLOCK) scene.push(...box(bar, [240, 240, 240, 1]), ...box({ ...bar, x: bar.x + Math.min(at, 1 - part) * bar.width, width: part * bar.width }, [205, 205, 205, 1]));
  }
  return scene;
}
