// Row numbers and column letters, and beside them the lines and buttons of the outline: a scene of its own for each, that
// scrolls in one direction only.
import { type Item, type Paint, type PathCommand, type Rect, rectPath, type Scene, solid } from '../../core/paint/scene.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { maxOf } from '../../core/lists.ts';
import type { CellRange } from '../grid.ts';
import type { Sheet, Workbook } from '../model.ts';
import { columnName } from '../refs.ts';
import type { SheetEnvironment } from './environment.ts';
import { frameOf, type Span } from './frame.ts';
import type { SheetGeometry } from './geometry.ts';
import { looksOf } from './look.ts';
import { lineSize, normalFont, PIXEL } from './sizes.ts';

export interface HeadingSizes {
  readonly width: number;                  // of the row numbers
  readonly height: number;                 // of the column letters
}

// As wide as the longest number down to a row, and as three digits at least: 26 pixels with Calibri 11.
export function headingSizes(workbook: Workbook, fonts: Fonts, lastRow: number): HeadingSizes {
  const font = normalFont(workbook), digits = Math.max(3, String(lastRow + 1).length);
  return { width: (digits * looksOf(workbook, fonts).digit.pixels + 5) * PIXEL, height: lineSize(fonts, font).height };
}

export type HeadingState = 'plain' | 'active' | 'selected'; // `active`: has a selected cell. `selected`: all of it is

export interface HeadingColors {
  readonly face: Paint;
  readonly active: Paint;
  readonly selected: Paint;
  readonly text: Paint;
  readonly activeText: Paint;
  readonly selectedText: Paint;
  readonly line: Paint;
  readonly accent: Paint;                  // the line between active headings and the cells
}
export const HEADING_COLORS: HeadingColors = {
  face: solid([230, 230, 230, 1]), active: solid([210, 210, 210, 1]), selected: solid([16, 124, 65, 1]), text: solid([68, 68, 68, 1]),
  activeText: solid([16, 124, 65, 1]), selectedText: solid([255, 255, 255, 1]), line: solid([177, 177, 177, 1]), accent: solid([16, 124, 65, 1]),
};

export interface HeadingOptions {
  readonly pixel?: number;
  readonly size?: number;                  // how high the letters' bar or how wide the numbers' bar is. Absent: headingSizes
  readonly states?: (index: number) => HeadingState;
  readonly colors?: Partial<HeadingColors>;
}

// The headings of a stretch of rows or columns, where they are on the sheet in the direction that scrolls, and from 0 in
// the other.
export function paintRowHeadings(
  workbook: Workbook, geometry: SheetGeometry, first: number, last: number, environment: SheetEnvironment, options: HeadingOptions = {},
): Scene {
  const { pixel = PIXEL, size = headingSizes(workbook, environment.fonts, last).width } = options;
  const spans = frameOf(geometry, { top: first, left: 0, bottom: last, right: 0 }, pixel).rows;
  const boxOf = ({ start, size: length }: Span): Rect => ({ x: 0, y: start, width: size, height: length });
  return headingScene(workbook, spans, environment, options, { pixel, name: (index) => String(index + 1), boxOf, kind: 'rows', rtl: geometry.rtl });
}

export function paintColumnHeadings(
  workbook: Workbook, geometry: SheetGeometry, first: number, last: number, environment: SheetEnvironment, options: HeadingOptions = {},
): Scene {
  const { pixel = PIXEL, size = headingSizes(workbook, environment.fonts, 0).height } = options;
  const spans = frameOf(geometry, { top: 0, left: first, bottom: 0, right: last }, pixel).columns;
  const boxOf = ({ start, size: length }: Span): Rect => ({ x: start, y: 0, width: length, height: size });
  return headingScene(workbook, spans, environment, options, { pixel, name: columnName, boxOf, kind: 'columns', rtl: geometry.rtl });
}

interface HeadingLine {
  readonly pixel: number;
  readonly name: (index: number) => string;
  readonly boxOf: (span: Span) => Rect;
  readonly kind: 'rows' | 'columns';
  readonly rtl: boolean;
}

function headingScene(
  workbook: Workbook, spans: readonly Span[], { fonts }: SheetEnvironment, { states = () => 'plain', colors: own }: HeadingOptions,
  { pixel, name, boxOf, kind, rtl }: HeadingLine,
): Scene {
  const colors = { ...HEADING_COLORS, ...own }, font = normalFont(workbook), line = lineSize(fonts, font), half = pixel / 2;
  const faces = new Map<Paint, PathCommand[]>(), lines: PathCommand[] = [], accents: PathCommand[] = [], texts: Item[] = [];
  for (const span of spans) {
    const box = boxOf(span), state = states(span.index), face = state === 'plain' ? colors.face : colors[state], text = name(span.index);
    faces.set(face, [...faces.get(face) ?? [], ...rectPath(box)]);
    const right = box.x + box.width - half, bottom = box.y + box.height - half, inner = rtl ? half : right;
    if (kind === 'columns') lines.push(['M', right, box.y], ['L', right, box.y + box.height]);
    else lines.push(['M', box.x, bottom], ['L', box.x + box.width, bottom]);
    const edge: PathCommand[] = kind === 'columns' ? [['M', box.x, bottom], ['L', box.x + box.width, bottom]]
      : [['M', inner, box.y], ['L', inner, box.y + box.height]];
    (state === 'plain' ? lines : accents).push(...edge);
    const width = fonts.width(text, font), spare = box.height - line.height;
    if (kind === 'columns' && box.width < width * 0.8) continue;
    const item: Item = {
      type: 'text', x: box.x + (box.width - width) / 2, y: box.y + (kind === 'rows' ? spare : spare / 2) + line.ascent, text, font, width,
      fill: state === 'plain' ? colors.text : state === 'active' ? colors.activeText : colors.selectedText,
    };
    // The number of a low row is cut off, as in Excel.
    texts.push(spare < -1 ? { type: 'group', items: [item], clip: rectPath(box) } : item);
  }
  return [
    ...[...faces].map(([fill, path]): Item => ({ type: 'path', path, fill })),
    ...(lines.length ? [{ type: 'path', path: lines, stroke: { paint: colors.line, width: pixel } } as const] : []),
    ...(accents.length ? [{ type: 'path', path: accents, stroke: { paint: colors.accent, width: 2 * pixel } } as const] : []), ...texts,
  ];
}

// ---- on paper ----

export interface PrintedHeadings {
  readonly rows: boolean;
  readonly columns: boolean;
  readonly x: number;                      // where the cells begin
  readonly y: number;
  readonly sizes: HeadingSizes;
  readonly line?: number;                  // how thick Excel has the lines, and then with a box in the corner
}

export const INK = solid([0, 0, 0, 1]);

export function paintHeadings(
  workbook: Workbook, { top, left, bottom, right }: CellRange, geometry: SheetGeometry, { fonts }: SheetEnvironment,
  { rows, columns, x, y, sizes, line: thick }: PrintedHeadings,
): Scene {
  const frame = frameOf(geometry, { top, left, bottom, right }, 0), font = normalFont(workbook), line = lineSize(fonts, font);
  const items: Item[] = [], path: PathCommand[] = [];
  const fromX = frame.columns[0]?.start ?? 0, fromY = frame.rows[0]?.start ?? 0;
  const write = (text: string, box: Rect): void => {
    const width = fonts.width(text, font);
    path.push(...rectPath(box));
    if (box.height < line.height * 0.6) return;
    items.push({ type: 'text', x: box.x + (box.width - width) / 2, y: box.y + (box.height - line.height) / 2 + line.ascent, text, font, fill: INK, width });
  };
  if (columns) {
    for (const { index, start, size } of frame.columns) write(columnName(index), { x: x + start - fromX, y: y - sizes.height, width: size, height: sizes.height });
  }
  const beside = geometry.rtl ? x + frame.columns.reduce((sum, column) => sum + column.size, 0) : x - sizes.width;
  if (rows) for (const { index, start, size } of frame.rows) write(String(index + 1), { x: beside, y: y + start - fromY, width: sizes.width, height: size });
  if (rows && columns && thick) path.push(...rectPath({ x: beside, y: y - sizes.height, width: sizes.width, height: sizes.height })); // where they meet
  return path.length ? [{ type: 'path', path, stroke: { paint: INK, width: thick ?? PIXEL / 2 } }, ...items] : [];
}

// ---- outline ----

const STEP = 14 * PIXEL, BOX = 11 * PIXEL;
const OUTLINE = solid([102, 102, 102, 1]), WHITE = solid([255, 255, 255, 1]);

export interface OutlineGroup {
  readonly level: number;                  // from 1
  readonly from: number;                   // first and last row or column
  readonly to: number;
  readonly button: number;                 // the row or column that has the button: after the group, or before it
  readonly collapsed: boolean;
}

// The groups that reach into a stretch of rows or columns. `step` is how many levels there are at most.
export function outlineGroups({ grid, outline = {} }: Sheet, kind: 'rows' | 'columns', first: number, last: number): OutlineGroup[] {
  const infos = kind === 'rows' ? grid.rowInfos : grid.columnInfos;
  const after = (kind === 'rows' ? outline.summaryBelow : outline.summaryRight) !== false;
  const levels = infos.filter(({ info }) => info.level), deepest = maxOf(levels.map(({ info }) => info.level!), 0);
  const groups: OutlineGroup[] = [];
  for (let level = 1; level <= deepest; level++) {
    let from = -1, to = -1, hidden = true;
    const finish = (): void => {
      const button = after ? to + 1 : from - 1;
      if (from >= 0 && to >= first - 1 && from <= last + 1) groups.push({ level, from, to, button, collapsed: hidden });
    };
    for (const { at, count, info } of levels) {
      if (info.level! < level) continue;
      if (at !== to + 1 || from < 0) {
        finish();
        from = at;
        hidden = true;
      }
      to = at + count - 1;
      hidden &&= info.hidden === true;
    }
    finish();
  }
  return groups;
}

// How wide the strip beside the row numbers is, or how high the one above the column letters.
export function outlineSize({ grid }: Sheet, kind: 'rows' | 'columns'): number {
  const deepest = maxOf((kind === 'rows' ? grid.rowInfos : grid.columnInfos).map(({ info }) => info.level ?? 0), 0);
  return deepest ? (deepest + 1) * STEP + 2 * PIXEL : 0;
}

export function outlineButtonRect(
  geometry: SheetGeometry, kind: 'rows' | 'columns', { level, button }: Pick<OutlineGroup, 'level' | 'button'>,
): Rect | undefined {
  const axis = geometry[kind], size = axis.size(button), across = (level - 1) * STEP + 2 * PIXEL;
  if (button < 0 || !size) return undefined;
  const middle = axis.start(button) + size / 2, along = (kind === 'columns' && geometry.rtl ? -middle : middle) - BOX / 2;
  return kind === 'rows' ? { x: across, y: along, width: BOX, height: BOX } : { x: along, y: across, width: BOX, height: BOX };
}

export function paintOutline(sheet: Sheet, geometry: SheetGeometry, kind: 'rows' | 'columns', first: number, last: number): Scene {
  const axis = geometry[kind], lines: PathCommand[] = [], boxes: PathCommand[] = [], signs: PathCommand[] = [];
  for (const group of outlineGroups(sheet, kind, first, last)) {
    const box = outlineButtonRect(geometry, kind, group);
    const sign = geometry.rtl && kind === 'columns' ? -1 : 1, across = (group.level - 1) * STEP + 2 * PIXEL + BOX / 2;
    const from = sign * axis.start(group.from), to = sign * axis.end(group.to);
    const point = (along: number, side: number): readonly [number, number] => (kind === 'rows' ? [across + side, along] : [along, across + side]);
    if (from !== to) {
      const end = box ? sign * (axis.start(group.button) + axis.size(group.button) / 2) : to;
      const [near, far] = group.button < group.from ? [to, end] : [from, end];
      lines.push(['M', ...point(near, BOX / 2)], ['L', ...point(near, 0)], ['L', ...point(far, 0)]);
    }
    if (!box) continue;
    const x = box.x + BOX / 2, y = box.y + BOX / 2, arm = BOX / 4;
    boxes.push(...rectPath(box));
    signs.push(['M', x - arm, y], ['L', x + arm, y]);
    if (group.collapsed) signs.push(['M', x, y - arm], ['L', x, y + arm]);
  }
  const stroke = { paint: OUTLINE, width: PIXEL };
  return [
    ...(lines.length ? [{ type: 'path', path: lines, stroke } as const] : []),
    ...(boxes.length ? [{ type: 'path', path: boxes, fill: WHITE, stroke } as const, { type: 'path', path: signs, stroke } as const] : []),
  ];
}

// The buttons 1, 2, 3 in the corner, that show so many levels.
export const levelButtonRects = (sheet: Sheet, kind: 'rows' | 'columns'): readonly Rect[] =>
  Array.from({ length: Math.round((outlineSize(sheet, kind) - 2 * PIXEL) / STEP) }, (_, i): Rect => {
    const along = i * STEP + 2 * PIXEL;
    return kind === 'rows' ? { x: along, y: 2 * PIXEL, width: BOX, height: BOX } : { x: 2 * PIXEL, y: along, width: BOX, height: BOX };
  });

export function paintLevelButtons(sheet: Sheet, kind: 'rows' | 'columns', fonts: Fonts): Scene {
  const font = { family: 'Calibri', size: 7.5 };
  return levelButtonRects(sheet, kind).flatMap((box, i): Item[] => {
    const text = String(i + 1), width = fonts.width(text, font);
    return [
      { type: 'path', path: rectPath(box), fill: WHITE, stroke: { paint: OUTLINE, width: PIXEL } },
      { type: 'text', x: box.x + (box.width - width) / 2, y: box.y + BOX * 0.76, text, font, fill: OUTLINE, width },
    ];
  });
}
