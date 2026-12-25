// Timelines: the days, months, quarters or years there are in a row, with the chosen ones marked.
import type { Rgba } from '../../../core/color.ts';
import { type Item, type Rect, rectPath, type Scene, solid } from '../../../core/paint/scene.ts';
import type { Slicer, SlicerItems } from '../../model.ts';
import type { Looks } from '../look.ts';
import { PIXEL } from '../sizes.ts';
import { filled, polygon } from '../vector.ts';
import { box, paintPane, scrollBar, textIn } from './pane.ts';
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
const monthOf = (day: number): string => MONTHS[parts(day).month]!;
const yearOf = (day: number): string => String(parts(day).year);
const quarterOf = (day: number): string => `Q${Math.floor(parts(day).month / 3) + 1}`;

interface Period {
  readonly width: number;                  // in pixels
  readonly months: number;                 // how long one is; 0: a day
  readonly name: (day: number) => string;
  readonly above: (day: number) => string; // over the first of several
  readonly inWords: (day: number) => string; // where the selection is told
}
const LEVELS: Readonly<Record<Level, Period>> = {
  years: { width: 50, months: 12, name: yearOf, above: () => '', inWords: () => '' },
  quarters: { width: 40, months: 3, name: quarterOf, above: yearOf, inWords: quarterOf },
  months: { width: 36, months: 1, name: (day) => monthOf(day).toUpperCase(), above: yearOf, inWords: monthOf },
  days: {
    width: 22, months: 0, name: (day) => String(parts(day).date), above: (day) => `${monthOf(day).toUpperCase()} ${yearOf(day)}`,
    inWords: (day) => `${monthOf(day)} ${parts(day).date}`,
  },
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
  const from = dayOf(chosen.start), to = dayOf(chosen.end), a = parts(from), b = parts(to), { inWords } = LEVELS[level];
  const one = inWords(from), other = inWords(to);
  if (a.year === b.year) return `${one === other ? one : `${one} - ${other}`} ${a.year}`.trim();
  return `${one} ${a.year} - ${other} ${b.year}`.replace(/ {2,}/g, ' ').trim();
}

const REST: Rgba = [217, 217, 217, 1], BLOCK = 20 * PIXEL;

export function paintTimeline(slicer: Slicer, items: Dates, frame: Rect, looks: Looks, style: SlicerStyle): Scene {
  const { level, start, end, chosen, scroll = chosen?.start ?? start, hides = [] } = items, { months, name, above, ...period } = LEVELS[level];
  const { scene, room } = paintPane(slicer, frame, looks, style, chosen !== undefined), { height } = looks.normal, plain = style.text('wholeTable');
  const accent = style.edge('headerRow', 'bottom') ?? style.fill('headerRow') ?? REST, width = period.width * PIXEL;
  const top = { ...room, height };
  if (!hides.includes('selection')) scene.push(...textIn(top, selectionText(items), { paint: solid(accent) }, looks));
  if (!hides.includes('level')) {
    const x = room.x + room.width - 4 * PIXEL, y = room.y + height / 2, arrow = polygon([x - 3, y - 1.5], [x + 3, y - 1.5], [x, y + 2]);
    scene.push(...textIn({ ...top, width: room.width - 12 * PIXEL }, level.toUpperCase(), plain, looks, 'right'), filled(arrow, [100, 100, 100, 1]));
  }
  const groups = room.y + (hides.includes('selection') && hides.includes('level') ? 0 : height + 3 * PIXEL);
  const names = groups + (level === 'years' ? 0 : height), blocks = names + height;

  const last = dayOf(end), opens = begin(dayOf(scroll), months), shown: Item[] = [];
  let day = begin(Math.max(dayOf(scroll), dayOf(start)), months), group: string | undefined;
  for (let x = room.x; x < room.x + room.width && day < last; x += width) {
    const after = next(day, months), isChosen = chosen !== undefined && day <= dayOf(chosen.end) && after > dayOf(chosen.start);
    if (above(day) !== group && level !== 'years') {
      group = above(day);
      shown.push(...textIn({ x, y: groups, width: Math.max(width * 3, 60), height }, group, plain, looks));
    }
    shown.push(...textIn({ x, y: names, width, height }, name(day), plain, looks));
    shown.push(...box({ x, y: blocks, width: width - PIXEL, height: BLOCK }, isChosen ? accent : REST));
    day = after;
  }
  scene.push({ type: 'group', items: shown, clip: rectPath({ ...room, height: Math.max(0, room.height + 4) }) });

  const track = { ...room, y: room.y + room.height - 8 * PIXEL, height: 10 * PIXEL };
  if (!hides.includes('scrollbar') && track.y > blocks + BLOCK) {
    const from = dayOf(start), total = Math.max(1, last - from);
    const part = Math.min(1, Math.max(0.08, (day - opens) / total)), at = Math.max(0, Math.min(1 - part, (opens - from) / total));
    scene.push(...scrollBar(track, { x: track.x + at * track.width, width: part * track.width }));
  }
  return scene;
}
