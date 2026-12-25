// The small things in the corners of cells: icons and bars of conditional formats, notes, filter buttons, check boxes, and
// the triangle on what looks like a mistake.
import { type Color, type Rgba, resolveColor } from '../../core/color.ts';
import { type Item, type PathData, type Rect, rectPath, type Scene, solid } from '../../core/paint/scene.ts';
import { iconScene } from './conditions/icons.ts';
import type { Bar } from './conditions/rules.ts';
import type { Look, Looks } from './look.ts';
import { PIXEL } from './sizes.ts';

const polygon = (...points: readonly (readonly [number, number])[]): PathData => [...points.map(([x, y], i) => [i ? 'L' : 'M', x, y] as const), ['Z']];
const fill = (path: PathData, color: Rgba): Item => ({ type: 'path', path, fill: solid(color) });
const line = (path: PathData, color: Rgba, width: number): Item => ({ type: 'path', path, stroke: { paint: solid(color), width, cap: 'round', join: 'round' } });

// ---- conditional formats ----

export const iconSize = (look: Look): number => look.font.size * 1.2;

export function paintIcon({ set, icon }: { readonly set: string; readonly icon: number }, box: Rect, look: Look, looks: Looks, alone: boolean): Scene {
  const size = Math.min(iconSize(look), box.height - PIXEL), { horizontal, vertical } = look;
  const spare = box.width - size - 2 * looks.padding;
  const across = alone && horizontal === 'center' ? spare / 2 : alone && horizontal === 'right' ? spare : 0;
  const y = vertical === 'top' ? PIXEL : vertical === 'center' ? (box.height - size) / 2 : box.height - size - PIXEL;
  return iconScene(set, icon, box.x + looks.padding + across, box.y + y, size);
}

const lighter = ([r, g, b]: Rgba, by: number): Rgba => [r + (255 - r) * by, g + (255 - g) * by, b + (255 - b) * by, 1];

export function paintBar({ from, to, axis, negative, reversed, rule }: Bar, cell: Rect, { colors }: Looks): Scene {
  const box = { x: cell.x + PIXEL, y: cell.y + PIXEL, width: cell.width - 3 * PIXEL, height: cell.height - 3 * PIXEL }, items: Item[] = [];
  const at = (part: number): number => box.x + box.width * (reversed ? 1 - part : part);
  const x = Math.min(at(from), at(to)), width = Math.abs(at(to) - at(from));
  const own = (color: Color | undefined): Rgba | undefined => color && resolveColor(color, colors);
  const color = (negative && own(rule.negative?.fill)) || resolveColor(rule.color, colors);
  const border = negative ? own(rule.negative?.border) ?? own(rule.border) : own(rule.border);
  if (width > 0) {
    const bar = { x, y: box.y, width, height: box.height };
    // The color fades towards the end that shows the value.
    const start = negative !== reversed && axis !== undefined ? x + width : reversed ? x + width : x, end = start === x ? x + width : x;
    items.push({
      type: 'path', path: rectPath(bar),
      fill: rule.gradient === false ? solid(color) : { type: 'linear', from: [start, 0], to: [end, 0], stops: [{ at: 0, color }, { at: 1, color: lighter(color, 0.9) }] },
    });
    const inner = { x: x + PIXEL / 2, y: box.y + PIXEL / 2, width: Math.max(0, width - PIXEL), height: box.height - PIXEL };
    if (border) items.push({ type: 'path', path: rectPath(inner), stroke: { paint: solid(border), width: PIXEL } });
  }
  if (axis !== undefined && axis > 0 && axis < 1) {
    items.push({
      type: 'path', path: [['M', at(axis), cell.y], ['L', at(axis), cell.y + cell.height]],
      stroke: { paint: solid(own(rule.axis?.color) ?? [0, 0, 0, 1]), width: PIXEL, dash: [3 * PIXEL, PIXEL] },
    });
  }
  return items;
}

// ---- corners ----

const NOTE: Rgba = [255, 0, 0, 1], THREAD: Rgba = [118, 75, 173, 1], MISTAKE: Rgba = [0, 128, 0, 1];

// In the upper right corner, or the left one where the sheet runs from right to left.
export function paintCommentMark({ x, y, width }: Rect, threaded: boolean, rtl: boolean): Scene {
  const size = threaded ? 7 * PIXEL : 5 * PIXEL, corner = rtl ? x : x + width - PIXEL, inner = corner + (rtl ? size : -size);
  if (!threaded) return [fill(polygon([inner, y], [corner, y], [corner, y + size]), NOTE)];
  return [fill(polygon([inner, y], [corner, y], [corner, y + size], [(inner + corner) / 2, y + size * 0.6], [inner, y + size * 0.6]), THREAD)];
}

export const paintMistakeMark = ({ x, y }: Rect): Scene => [fill(polygon([x, y], [x + 5 * PIXEL, y], [x, y + 5 * PIXEL]), MISTAKE)];

// ---- buttons ----

const BUTTON = 16 * PIXEL;
const FACE: Rgba = [253, 253, 253, 1], EDGE: Rgba = [171, 171, 171, 1], SIGN: Rgba = [68, 68, 68, 1];

export interface FilterState {
  readonly filtered?: boolean;
  readonly sorted?: 'ascending' | 'descending';
}

export function filterButtonRect({ x, y, width, height }: Rect, rtl: boolean): Rect {
  const size = Math.min(BUTTON, height, width);
  return { x: rtl ? x : x + width - size - PIXEL, y: y + height - size - PIXEL, width: size, height: size };
}

export function paintFilterButton(cell: Rect, { filtered, sorted }: FilterState, rtl: boolean): Scene {
  const box = filterButtonRect(cell, rtl), unit = box.width / 16;
  const at = (x: number, y: number) => [box.x + x * unit, box.y + y * unit] as const;
  const items: Item[] = [{ type: 'path', path: rectPath(box), fill: solid(FACE), stroke: { paint: solid(EDGE), width: unit } }];
  const left = sorted ? 6 : 3;
  if (filtered) items.push(fill(polygon(at(left, 4), at(left + 9, 4), at(left + 5.5, 8.5), at(left + 5.5, 12.5), at(left + 3.5, 11.5), at(left + 3.5, 8.5)), SIGN));
  else items.push(fill(polygon(at(left + (sorted ? 2 : 1.5), 6.5), at(left + 8.5, 6.5), at(left + 5, 10.5)), SIGN));
  if (sorted) {
    const [tip, tail] = sorted === 'ascending' ? [4, 12] : [12, 4], back = sorted === 'ascending' ? 2 : -2;
    items.push(line([['M', ...at(4, tail)], ['L', ...at(4, tip)], ['M', ...at(2.2, tip + back)], ['L', ...at(4, tip)], ['L', ...at(5.8, tip + back)]], SIGN, unit));
  }
  return items;
}

// The arrow beside a cell that has a list to choose from.
export function listButtonRect({ x, y, width, height }: Rect, rtl: boolean): Rect {
  const high = Math.min(BUTTON * 1.25, height);
  return { x: rtl ? x - BUTTON : x + width, y: y + height - high, width: BUTTON, height: high };
}

export const paintListButton = (cell: Rect, rtl: boolean): Scene => {
  const { x, y, width, height } = listButtonRect(cell, rtl), middle = y + height / 2, center = x + width / 2;
  return [
    { type: 'path', path: rectPath({ x, y, width, height }), fill: solid(FACE), stroke: { paint: solid(EDGE), width: PIXEL } },
    fill(polygon([center - 3, middle - 1.5], [center + 3, middle - 1.5], [center, middle + 2]), SIGN),
  ];
};

export function checkboxRect({ x, y, width, height }: Rect, look: Look): Rect {
  const size = Math.min(look.font.size * 1.15, height - 2 * PIXEL, width - 2 * PIXEL), { horizontal, vertical } = look;
  return {
    x: horizontal === 'left' ? x + 2 * PIXEL : horizontal === 'right' ? x + width - size - 3 * PIXEL : x + (width - size) / 2,
    y: vertical === 'top' ? y + PIXEL : vertical === 'center' ? y + (height - size) / 2 : y + height - size - 2 * PIXEL, width: size, height: size,
  };
}

export function paintCheckbox(cell: Rect, look: Look, checked: boolean): Scene {
  const box = checkboxRect(cell, look), unit = box.width / 12, paint = look.text.fill;
  const at = (x: number, y: number) => [box.x + x * unit, box.y + y * unit] as const;
  const frame: Item = { type: 'path', path: rectPath(box), ...(checked && { fill: paint }), stroke: { paint, width: unit } };
  return checked ? [frame, line([['M', ...at(2.5, 6.3)], ['L', ...at(5, 8.8)], ['L', ...at(9.7, 3.4)]], [255, 255, 255, 1], 1.5 * unit)] : [frame];
}
