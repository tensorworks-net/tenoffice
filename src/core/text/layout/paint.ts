// Draws the lines of a laid out paragraph.
import { equal } from '../../equal.ts';
import type { FontMetrics } from '../../fonts/fonts.ts';
import { rectPath, translation, type Item, type Paint, type PathCommand, type Rect, type Scene,
  type Stroke, type TextItem } from '../../paint/scene.ts';
import type { Fragment, FragmentPart, Line, LineCompatibility, ParagraphLayout, TextStyle } from '../layout.ts';
import type { UnderlineStyle } from '../properties.ts';
import { isVisible, roomOfBorder, strokeBeside } from '../strokes.ts';
import { standingOf } from '../unicode/vertical.ts';
import { familyFor, graphemes } from './characters.ts';
import { underlines } from './underlines.ts';

// The scene of a paragraph whose top left is at (x, y), or of some of its lines.
export function paintLines(layout: Pick<ParagraphLayout, 'lines'> & Partial<Pick<ParagraphLayout, 'paragraph'>>, x: number, y: number,
  lines: readonly Line[] = layout.lines): Scene {
  const letterLines = layout.paragraph?.compatibility?.letterLines;
  return lines.flatMap((line) => paintLine(line, x, y + line.top, letterLines));
}

type Same = (a: Fragment, b: Fragment) => boolean;

function paintLine(line: Line, x: number, y: number, letterLines: LineCompatibility['letterLines']): Item[] {
  const items: Item[] = [];
  const { fragments } = line, visible = fragments.filter(takesRoom);
  // From the back to the front: what is behind the text, the text with its lines, frames around it.
  for (const group of stretches(visible, ({ style }) => style.background, (a, b) => a.style.background === b.style.background
    && a.y === b.y && a.height === b.height)) {
    items.push({ type: 'path', path: rectPath(isDrawn(group[0]!) ? behindLetters(group, x, y) : around(group, x, y)), fill: group[0]!.style.background! });
  }
  if (!letterLines) for (const group of stretches(visible, underlineOf, sameUnderline)) items.push(...underline(group, line, x, y));
  const isEmpty = visible.every(isBlank);
  for (const fragment of isEmpty ? [] : fragments.filter((one) => takesRoom(one) || one.kind === 'break')) {
    if (!fragment.style.fillAt || fragment.kind === 'label')
      items.push(...tagged(fragment, withEffects(fragment, content(fragment, line, x, y), x, y)));
  }
  for (const group of stretches(visible, ({ style }) => style.fillAt, (a, b) => a.style === b.style)) {
    const fill = group[0]!.style.fillAt!(around(group, x, y));
    for (const fragment of group) items.push(...withEffects(fragment, content(fragment, line, x, y, fill), x, y));
  }
  if (letterLines) {
    for (const item of letterLines(visible, x, y)) items.push(item);
  } else for (const group of stretches(visible, ({ style, hangs }) => (hangs ? undefined : style.strike), (a, b) => a.style.strike === b.style.strike
    && a.baseline === b.baseline && sizeOf(a) === sizeOf(b) && a.style.fill === b.style.fill)) {
    items.push(...strike(group, x, y));
  }
  for (const group of stretches(visible, ({ style }) => style.border, (a, b) => equal(a.style.border, b.style.border)))
    items.push(...frame(group, x, y));
  for (const fragment of fragments) if (fragment.bar)
    items.push(stroked([['M', x + fragment.x, y], ['L', x + fragment.x, y + line.height]],
    { paint: fragment.style.fill, width: 0.5 }));
  return items;
}

const sizeOf = ({ font, style }: Fragment): number => font?.size ?? style.size;
const stroked = (path: readonly PathCommand[], stroke: Stroke): Item => ({ type: 'path', path, stroke });
const line = (x1: number, x2: number, y: number): PathCommand[] => [['M', x1, y], ['L', x2, y]];

// A letter that lies on the next one takes no room, but is drawn as wide as ever.
const isPiled = ({ width, spacing = 0 }: Fragment): boolean => !width && spacing < 0;
const takesRoom = (one: Fragment): boolean => (one.width > 0 || isPiled(one)) && one.kind !== 'break' && one.kind !== 'mark';
// The bit of room between scripts does not part them.
const touches: Same = (a, b) => { const gap = b.x - a.x - a.width; return gap > -0.01 && gap < 0.35 * sizeOf(a); };

// Neighbors that have something in common, so that it is drawn in one.
function stretches(fragments: readonly Fragment[], has: (fragment: Fragment) => unknown, same: Same): Fragment[][] {
  const groups: Fragment[][] = [];
  let previous: Fragment | undefined;
  for (const fragment of fragments) {
    if (!has(fragment) || fragment.kind === 'label') { previous = undefined; continue; }
    if (previous && same(previous, fragment) && touches(previous, fragment)) groups.at(-1)!.push(fragment);
    else groups.push([fragment]);
    previous = fragment;
  }
  return groups;
}

function around(group: readonly Fragment[], x: number, y: number): Rect {
  const top = Math.min(...group.map((fragment) => fragment.y)),
    bottom = Math.max(...group.map((fragment) => fragment.y + fragment.height));
  const first = group[0]!, last = group.at(-1)!;
  return { x: x + first.x, y: y + top, width: last.x + last.width - first.x, height: bottom - top };
}

// In drawings a color behind letters is as high as their font, and not as the line.
function behindLetters(group: readonly Fragment[], x: number, y: number): Rect {
  const place = around(group, x, y), [{ metrics, baseline }] = group as [Fragment];
  return metrics ? { ...place, y: y + baseline - metrics.ascent, height: metrics.ascent + metrics.descent } : place;
}

// ---- what is in the line ----

// The bullet or the number before a paragraph. One that is a drawing is read as what it stands for.
const tagged = (fragment: Fragment, items: Item[]): Item[] => (fragment.kind !== 'label' || !items.length || isBlank(fragment) ? items
  : [{ type: 'group', items, tag: { role: 'Lbl', ...(!items.some(({ type }) => type === 'text') && { alt: fragment.text || '•' }) } }]);

// Spaces, tabs and the ends of lines are not seen, but whoever copies the text or has it read to them needs them.
const isBlank = ({ kind, text = '', image, scene, leader }: Fragment): boolean =>
  !/\S/.test(text) && kind !== 'object' && !image && !scene && !leader;
const blank = ({ x: left, baseline, width, style, font = { family: familyFor(style, 'latin'), size: style.size } }: Fragment, x: number, y: number): TextItem =>
  ({ type: 'text', x: x + left, y: y + baseline, text: ' ', font, width, ...(style.language && { language: style.language }) });

function content(fragment: Fragment, line: Line, x: number, y: number, fill = fragment.style.fill): Item[] {
  const { kind, text, drawn = text, font, style, language = style.language, width, leader } = fragment, left = x + fragment.x, baseline = y + fragment.baseline;
  if (leader && font) return [{ type: 'text', x: left + width - leader.width, y: baseline, text: leader.text, font,
    fill: style.fill, width: leader.width }];
  if (fragment.scene) return [{ type: 'group', items: fragment.scene, transform: translation(left, y + fragment.y) }];
  if (fragment.image !== undefined)
    return [{ type: 'image', image: fragment.image, bounds: { x: left, y: y + fragment.y, width, height: fragment.height } }];
  if (isBlank(fragment)) return [blank(fragment, x, y)];
  if (!text || !font || (kind !== 'text' && kind !== 'label')) return [];
  // Keep the letters available to readers, but there is no ink and no
  // horizontal scale by which a PDF or SVG writer could divide the spacing.
  if (style.scale === 0) return [{ ...blank(fragment, x, y), text }];
  const common = {
    type: 'text', font, fill, ...(style.stroke && { stroke: style.stroke }),
    ...(fragment.features?.length && { features: fragment.features }),
    ...(style.scale !== undefined && style.scale !== 1 && { scale: style.scale }),
    ...(language && { language }),
    ...(kind === 'text' && fragment.start === fragment.end && { means: '\u00ad' }), // a hyphen because the line ends
  } as const;
  const items: Item[] = fragment.parts ? together(fragment, fragment.parts, common, left, y)
    : fragment.upright ? upright(fragment, common, left, y)
    : [{
      ...common, x: left, y: baseline, text: drawn!, ...(fragment.rtl && { rtl: true }),
      ...(isPiled(fragment) ? { width: -fragment.spacing! } : { width, ...(fragment.spacing && { spacing: fragment.spacing }) }),
      ...(fragment.wordSpacing && { wordSpacing: fragment.wordSpacing }),
    }];
  if (style.emphasis && style.emphasis !== 'none' && kind === 'text') items.push(emphasis(fragment, left, y));
  return items;
}

// Letters that stand upright in a line that runs down the page. The scene will be turned a quarter clockwise, so each is
// turned back about the middle of its place. Brackets and dashes stay turned, and commas change to the other corner.
function upright(fragment: Fragment, common: Pick<Extract<Item, { type: 'text' }>, 'type' | 'font' | 'fill' | 'language'>, left: number,
  y: number): Item[] {
  const letters = [...graphemes(fragment.text!)], { letterWidths = [], font } = fragment, step = fragment.width / letters.length;
  const { ascent, descent } = fragment.metrics!, middle = y + fragment.y + fragment.height / 2;
  // In Visio tracking and justification follow a glyph, leaving its origin
  // where it was. Its advance may include leading from the vertical table.
  const type = fragment.verticalType, em = font!.size * (fragment.style.scale ?? 1);
  const half = type ? type.advance * em / 2 : step / 2;
  return letters.map((text, i) => {
    const width = letterWidths[i] ?? font!.size, { turned, right = 0, up = 0 } = standingOf(text, common.language), { size } = font!;
    const along = left + i * step + half;
    if (turned) return { ...common, text, x: along - width / 2, y: middle + MIDDLE * size, width };
    const below = type ? type.ascent * em - half : isWide(text) ? MIDDLE * size : (ascent - descent) / 2;
    return {
      type: 'group', transform: [0, -1, 1, 0, along, middle] as const,
      items: [{ ...common, text, x: -width / 2 + right * size, y: below - up * size, width }],
    };
  });
}

const MIDDLE = 0.38;                       // of the squares that letters of East Asia are drawn in, over the baseline
const isWide = (letter: string): boolean => letter >= '\u2e80';

// Letters that take one place, each part of them where it belongs.
function together(fragment: Fragment, parts: readonly FragmentPart[], common: Pick<Extract<Item, { type: 'text' }>, 'type' | 'font' | 'fill'>, left: number, y: number): Item[] {
  const at = (x: number, y: number): Item[] => parts.map(({ text, font, x: across, raise, width, rtl }) => ({ ...common, text, font, x: x + across, y: y - raise, width, ...(rtl && { rtl }) }));
  if (!fragment.upright) return at(left, y + fragment.baseline);
  return [{ type: 'group', transform: [0, -1, 1, 0, left + fragment.width / 2, y + fragment.y + fragment.height / 2], items: at(0, 0) }];
}

// Effects are about what one sees: letters that do not go below their line are mirrored at the line, and do not leave room.
const GOES_BELOW = /[^\p{Lu}\p{Nd}\p{Zs}a-fhik-or-xz.:!?'"%&+\-*=<>#~^]/u;
function withEffects(fragment: Fragment, items: Item[], x: number, y: number): Item[] {
  const { style, y: top, x: left, width, height, baseline, text = '' } = fragment;
  const seen = GOES_BELOW.test(text) ? height : Math.min(height, baseline - top);
  const effects = isBlank(fragment) ? undefined : typeof style.effects === 'function' ? style.effects({ x: x + left, y: y + top, width, height: seen }, { baseline: y + baseline, bottom: y + top + height }) : style.effects;
  if (!items.length || (!effects?.length && !style.link)) return items;
  const link = style.link && { link: { ...style.link, bounds: { x: x + left, y: y + top, width, height } } };
  return [{ type: 'group', items, ...(effects?.length && { effects }), ...link }];
}

// Marks over (or under) each letter. A letter with one is a fragment of its own.
function emphasis({ style, width, y: top, height, font }: Fragment, left: number, y: number): Item {
  const size = font!.size * 0.12, below = style.emphasis === 'underDot', cx = left + width / 2,
    cy = below ? y + top + height + size / 2 : y + top;
  if (style.emphasis === 'comma')
    return stroked([['M', cx - size, cy - size], ['L', cx + size / 2, cy + size]],
    { paint: style.fill, width: size, cap: 'round' });
  const k = size * 0.5523;
  const path: PathCommand[] = [
    ['M', cx + size, cy], ['C', cx + size, cy + k, cx + k, cy + size, cx, cy + size],
    ['C', cx - k, cy + size, cx - size, cy + k, cx - size, cy],
    ['C', cx - size, cy - k, cx - k, cy - size, cx, cy - size], ['C', cx + k, cy - size, cx + size, cy - k, cx + size, cy], ['Z'],
  ];
  return style.emphasis === 'circle' ? stroked(path, { paint: style.fill, width: size / 3 })
    : { type: 'path', path, fill: style.fill };
}

// ---- lines under and through ----

function underlineOf({ style, style: { underline }, text, kind, hangs }: Fragment): TextStyle['underline'] {
  if (!underline || hangs || underline.style === 'none') return undefined;
  return underline.style === 'words' && !isDrawn({ style }) && (kind !== 'text' || !/\S/.test(text ?? '')) ? undefined : underline;
}
const isDrawn = ({ style }: Pick<Fragment, 'style'>): boolean => style.lines === 'drawing';
const paintOf = ({ style }: Fragment): Paint => style.underline?.paint ?? style.fill;
const sameUnderline: Same = (a, b) => a.style.underline!.style === b.style.underline!.style && a.style.underline!.width === b.style.underline!.width;

const DEFAULT: Pick<FontMetrics, 'underlinePosition' | 'underlineThickness' | 'strikePosition'> = {
  underlinePosition: 0.11, underlineThickness: 0.06, strikePosition: 0.26,
};
const measureOf = (fragment: Fragment, name: keyof typeof DEFAULT): number =>
  fragment.metrics?.[name] ?? DEFAULT[name] * sizeOf(fragment);

// One height and strength for the whole stretch, by the largest letters in it, however their fonts and colors change.
function underline(group: readonly Fragment[], { baseline }: Line, x: number, y: number): Item[] {
  const { style, width: own } = group[0]!.style.underline!, thickness = own ?? Math.max(...group.map((fragment) => measureOf(fragment, 'underlineThickness')));
  const place = y + Math.max(...group.map((fragment) => Math.max(baseline, fragment.baseline)
    + measureOf(fragment, 'underlinePosition')));
  const items: Item[] = [];
  for (let i = 0; i < group.length; ) {
    const paint = paintOf(group[i]!), from = x + group[i]!.x;
    let end = i;
    while (end < group.length && paintOf(group[end]!) === paint) end++;
    const to = x + group[end - 1]!.x + group[end - 1]!.width;
    i = end;
    items.push(...underlines(style as Exclude<UnderlineStyle, 'none'>, { from, to, y: place, thickness, isOwn: own !== undefined, paint }, isDrawn(group[0]!)));
  }
  return items;
}

const STRIKE = 0.05; // what most fonts say of their own, and PowerPoint draws
function strike(group: readonly Fragment[], x: number, y: number): Item[] {
  const first = group[0]!, last = group.at(-1)!, thickness = isDrawn(first) ? STRIKE * sizeOf(first) : measureOf(first, 'underlineThickness'),
    place = y + first.baseline - measureOf(first, 'strikePosition');
  const from = x + first.x, to = x + last.x + last.width, stroke = { paint: first.style.fill, width: thickness };
  if (first.style.strike === 'single') return [stroked(line(from, to, place), stroke)];
  return [stroked(line(from, to, place - thickness), stroke), stroked(line(from, to, place + thickness), stroke)];
}

// ---- frames ----

function frame(group: readonly Fragment[], x: number, y: number): Item[] {
  const border = group[0]!.style.border!, { style, width, paint, space = 0 } = border;
  if (!isVisible(border)) return [];
  const box = around(group, x, y), grow = (by: number): Rect => ({ x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by });
  if ((style === 'single' && !border.shadow) || paint.type !== 'solid') return [stroked(rectPath(grow(space + width / 2)), { paint, width })];
  const outer = grow(roomOfBorder(border)), { x: left, y: top } = outer, right = left + outer.width, bottom = top + outer.height;
  return [...strokeBeside(border, paint.color, left, top, outer.width, 'down'), ...strokeBeside(border, paint.color, left, bottom, outer.width, 'up'),
    ...strokeBeside(border, paint.color, left, top, outer.height, 'right'), ...strokeBeside(border, paint.color, right, top, outer.height, 'left')];
}
