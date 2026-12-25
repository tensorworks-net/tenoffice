// A slide in the middle of its show: its scene with what the animations have made of its shapes. Shapes that no
// animation has touched are the very items that paintSlide gives.
import { fromHsl, resolveColor, toHsl, type ColorContext, type Rgba } from '../../core/color.ts';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { transformPath } from '../../core/drawing/geometry/path.ts';
import { shapesIn } from '../../core/drawing/paint/drawing.ts';
import { paintText, type TextLayout } from '../../core/drawing/paint/text.ts';
import { entryOf } from '../../core/entries.ts';
import { inflate, isNowhere, NOWHERE, sceneBounds, transformRect, union } from '../../core/paint/bounds.ts';
import { multiply, rectPath, rotation, translation, type GroupItem, type Item, type Matrix, type Paint, type Rect, type Scene } from '../../core/paint/scene.ts';
import { blockSelectionRects } from '../../core/text/layout.ts';
import { blockLength, blockStarts, inlineLength, isParagraph, type Block, type Inline, type RichText } from '../../core/text/text.ts';
import type { Presentation, Slide, TimeTarget } from '../model.ts';
import { environmentFor, type SlideEnvironment } from '../layout/environment.ts';
import { ownShapes, paintBackground, paintOn } from '../layout/paint.ts';
import { placeOf, textAt } from '../layout/text.ts';
import { behind, bodyOf, sheetOf, type Sheet } from '../resolve/index.ts';
import { remember } from '../resolve/remember.ts';
import { diagramPoints } from './diagram.ts';
import { MASKS } from './masks.ts';
import { AT_REST, isAtRest, stateAt, type Box, type ColorShift, type Look, type ShapeState, type SlideState } from './state.ts';
import { sequencesOf, type Moment, type Pieces, type Sequence } from './timeline.ts';

// The steps of a slide's show: its own first, then those of shapes that play something when they are clicked.
export const stepsOf = (slide: Slide): readonly Sequence[] => sequencesOf(slide.timing, piecesOf(slide));

// What the animations have made of the slide so many seconds after the click that began a step. `environment` is needed for
// paragraphs that move by their own size.
export function slideAt(presentation: Presentation, slide: Slide, step: number, seconds: number, environment?: SlideEnvironment, triggered?: Moment['triggered']): SlideState {
  const sheet = sheetOf(presentation, slide);
  return stateAt(presentation, slide, { step, seconds, ...(triggered && { triggered }) }, { boxOf: (target) => boxOf(target, sheet, environment), pieces: piecesOf(slide) });
}

export function paintSlideAt(presentation: Presentation, slide: Slide, step: number, seconds: number, environment: SlideEnvironment, triggered?: Moment['triggered']): Scene {
  return paintState(presentation, slide, slideAt(presentation, slide, step, seconds, environment, triggered), environment);
}

export function paintState(presentation: Presentation, slide: Slide, { shapes }: SlideState, environment: SlideEnvironment): Scene {
  const sheet = sheetOf(presentation, slide);
  return [
    ...paintBackground(sheet, environment),
    ...behind(sheet).flatMap(({ of, shapes: standing }) => standing.flatMap((shape) => paintOn(sheet, of, shape, environment))),
    ...ownShapes(sheet).flatMap((shape) => { const state = entryOf(shapes, shape.id); return state ? paintMoving(sheet, shape, state, environment) : paintOn(sheet, 'slide', shape, environment); }),
  ];
}

// ---- places ----

const shapeOf = (sheet: Sheet, id: string | undefined): Drawing | undefined => sheet.slide?.shapes.find((shape) => shape.id === id);

function boxOf(target: TimeTarget, sheet: Sheet, environment: SlideEnvironment | undefined): Box | undefined {
  const drawing = shapeOf(sheet, target.shape), frame = drawing && placeOf({ drawing }, sheet), range = target.characters ?? target.paragraphs;
  if (!range || !environment || drawing?.type !== 'shape') return frame;
  const layout = textAt({ drawing }, sheet, environment);
  const box = layout && (target.characters ? lettersBox(layout, target.characters, environment) : paragraphBox(layout, range[0]));
  return box && !isNowhere(box) ? box : frame;
}

const paragraphBox = (layout: TextLayout, index: number): Rect => transformRect(layout.matrix, layout.block.parts.filter((part) => part.index === index).flatMap(({ lines, x, y }) => lines.map((line): Rect => {
  const left = Math.min(...line.fragments.map((fragment) => fragment.x)), right = Math.max(...line.fragments.map((fragment) => fragment.x + fragment.width));
  return left <= right ? { x: x + left, y: y + line.top, width: right - left, height: line.height } : NOWHERE;
})).reduce(union, NOWHERE));

const lettersBox = (layout: TextLayout, [from, to]: readonly [number, number], { fonts }: SlideEnvironment): Rect =>
  transformRect(layout.matrix, blockSelectionRects(layout.block, from, to, fonts).reduce(union, NOWHERE));

// ---- words and letters ----

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const pieceMemory = new WeakMap<RichText, Record<string, readonly TimeTarget[]>>();
const textOf = (inlines: readonly Inline[]): string => inlines.map((inline) => inline.text ?? '\ufffc'.repeat(inlineLength(inline))).join('');

const piecesOf = (slide: Slide): Pieces => {
  let pieces = slicers.get(slide);
  if (!pieces) slicers.set(slide, pieces = (target, by) => {
    const shape = slide.shapes.find(({ id }) => id === target.shape), text = shape?.type === 'shape' ? shape.text : undefined;
    if (!text || by === 'element') return [target];
    const known = pieceMemory.get(text) ?? {}, key = `${by} ${target.shape} ${target.paragraphs}`;
    if (!entryOf(known, key)) pieceMemory.set(text, { ...known, [key]: slice(text, target, by) });
    return entryOf(pieceMemory.get(text)!, key)!;
  });
  return pieces;
};
const slicers = new WeakMap<Slide, Pieces>();

// Spaces do not count as letters, and stay with the word before them.
function slice(text: RichText, { shape, paragraphs: [first, last] = [0, Infinity] }: TimeTarget, by: 'word' | 'letter'): TimeTarget[] {
  const starts = blockStarts(text);
  return text.blocks.flatMap((block, index) => {
    if (!isParagraph(block) || index < first || index > last) return [];
    const words = textOf(block.content), start = starts[index]!;
    const pieces = by === 'word' ? [...words.matchAll(/\S+\s*/g)].map((match) => ({ index: match.index, segment: match[0] })) : [...segmenter.segment(words)].filter(({ segment }) => segment.trim());
    return pieces.map(({ index: at, segment }): TimeTarget => ({ ...(shape !== undefined && { shape }), characters: [start + at, start + at + segment.length] }));
  });
}

// ---- shapes that move ----

const withoutText = remember(({ text: _, ...shape }: Shape): Shape => shape);

function paintMoving(sheet: Sheet, drawing: Drawing, state: ShapeState, environment: SlideEnvironment): Scene {
  const frame = placeOf({ drawing }, sheet);
  if (!frame || !state.visible) return [];
  const own = restyled(drawing, state), pieces = state.background ?? state.paragraphs ?? state.letters;
  const show = (scene: Scene, look: Look, box: Box): Scene => shown(recolored(scene, look, contextOf(sheet)), look, box);
  if (state.parts) return show(paintParts(sheet, own, state.parts, environment), state, frame);
  if (!pieces || own.type !== 'shape' || own.body?.warp) {
    const only = own.type === 'shape' && own.body?.warp ? Object.values(state.paragraphs ?? {})[0] ?? state.letters?.[0]?.look : undefined; // WordArt is one piece
    return show(paintOn(sheet, 'slide', own, environment).flatMap((item) => (only ? show([item], only, frame) : [item])), state, frame);
  }

  const { background = AT_REST, paragraphs = {}, letters = [] } = state, layout = textAt({ drawing: own }, sheet, environment), body = bodyOf(own, sheet);
  const starts = own.text ? blockStarts(own.text) : [], scene: Item[] = [...show(paintOn(sheet, 'slide', withoutText(own), environment), background, frame)];
  for (const [index, block] of (own.text?.blocks ?? []).entries()) {
    const parts = layout?.block.parts.filter((part) => part.index === index) ?? [];
    if (!layout || !parts.length) continue;
    const look = paragraphs[index] ?? AT_REST, start = starts[index]!, end = start + blockLength(block), box = paragraphBox(layout, index);
    if (!look.visible) continue;
    const single = letters.filter(({ from }) => from >= start && from < end);
    const text = single.some((letter) => !isAtRest(letter.look)) ? single.flatMap((letter, i) => show(paintLetters(layout, letter, i === 0, environment), letter.look, lettersBox(layout, [letter.from, letter.to], environment)))
      : paintText({ ...layout, block: { ...layout.block, parts } }, body, environment);
    scene.push(...show(text, look, isNowhere(box) ? frame : box));
  }
  return show([{ type: 'group', items: scene, source: { of: 'slide', shape: drawing.id } }], state, frame);
}

// The lines that some letters stand in, cut off around them. Some letters reach over their own room. The bullet comes and
// goes with the first of them.
function paintLetters(layout: TextLayout, { from, to }: { readonly from: number; readonly to: number }, isFirst: boolean, environment: SlideEnvironment): Scene {
  const parts = layout.block.parts.flatMap((part) => {
    const lines = part.lines.filter((line) => part.start + line.start < to && part.start + line.end >= from);
    return lines.length ? [{ ...part, lines }] : [];
  });
  const paint = (labels: boolean): Scene => {
    const own = parts.map((part) => ({ ...part, lines: part.lines.map((line) => ({ ...line, fragments: line.fragments.filter(({ kind }) => (kind === 'label') === labels) })) }));
    return paintText({ ...layout, matrix: [1, 0, 0, 1, 0, 0], block: { ...layout.block, parts: own } }, undefined, environment);
  };
  const clip = blockSelectionRects(layout.block, from, to, environment.fonts).flatMap((rect) => rectPath({ ...rect, y: rect.y - rect.height / 4, height: rect.height * 1.5 }));
  const bullet = isFirst ? paint(true) : [];
  return [...(bullet.length ? [{ type: 'group' as const, items: bullet, transform: layout.matrix }] : []), ...(clip.length ? [{ type: 'group' as const, items: paint(false), transform: layout.matrix, clip }] : [])];
}

// Diagrams shape by shape. A chart grows from left to right by the share of its parts that are there.
function paintParts(sheet: Sheet, drawing: Drawing, parts: Readonly<Record<string, Look>>, environment: SlideEnvironment): Scene {
  if (drawing.type === 'diagram') {
    const shapes = shapesIn(drawing, environmentFor(sheet, environment)), points = diagramPoints(drawing, shapes, sheet.presentation), { background: _, drawn: __, ...bare } = drawing;
    const back = parts['bg'] ?? AT_REST, frame = placeOf({ drawing }, sheet)!;
    return [
      ...(drawing.background ? shown(paintOn(sheet, 'slide', { ...bare, background: drawing.background, shapes: [] }, environment), back, frame) : []),
      ...shapes.flatMap((shape, index) => {
        const look = entryOf(parts, points[index] ?? '') ?? AT_REST, inner = shape.frame ?? frame;
        return shown(paintOn(sheet, 'slide', { ...bare, shapes: [shape] }, environment), look, { ...inner, x: frame.x + inner.x, y: frame.y + inner.y });
      }),
    ];
  }
  const { gridLegend, ...rest } = parts, looks = Object.values(rest), scene = paintOn(sheet, 'slide', drawing, environment);
  if (gridLegend && !gridLegend.visible) return [];
  const share = looks.length ? looks.reduce((sum, { visible, opacity }) => sum + (visible ? opacity : 0), 0) / looks.length : 1;
  return masked(scene, share < 1 ? MASKS.fromLeft(share) : undefined);
}

function masked(items: Scene, mask: GroupItem['clip']): Scene {
  if (!mask) return items;
  const { x, y, width, height } = inflate(sceneBounds(items), 1);
  return items.length ? [{ type: 'group', items, clip: transformPath(mask, [width, 0, 0, height, x, y]) }] : [];
}

function shown(items: Scene, look: Look, { x, y, width, height, rotation: own = 0 }: Box & { readonly rotation?: number }): Scene {
  if (look === AT_REST) return items;
  if (!look.visible || look.opacity <= 0 || !look.scaleX || !look.scaleY || !items.length) return [];
  let scene = items;
  if (look.slide) {
    const bounds = sceneBounds(items);
    scene = [{ type: 'group', clip: rectPath(bounds), items: [{ type: 'group', items, transform: translation(look.slide[0] * bounds.width, look.slide[1] * bounds.height) }] }];
  }
  for (const mask of look.masks) scene = masked(scene, mask);
  const middleX = x + width / 2, middleY = y + height / 2, scaled: Matrix = [look.scaleX, 0, 0, look.scaleY, 0, 0];
  const moves = look.x || look.y || look.rotation || look.scaleX !== 1 || look.scaleY !== 1;
  if (!moves && look.opacity >= 1) return scene;
  const turn = [translation(middleX + look.x, middleY + look.y), rotation(look.rotation + own), scaled, rotation(-own), translation(-middleX, -middleY)].reduce(multiply);
  return [{ type: 'group', items: scene, ...(moves && { transform: turn }), ...(look.opacity < 1 && { opacity: look.opacity }) }];
}

// ---- colors and fonts ----

const contextOf = ({ theme, colorMap }: Sheet): ColorContext => ({ theme: theme.colors, map: colorMap });

// Colors are changed in what has been painted: letters by `text`, areas by `fill`, lines by `line`.
function recolored(scene: Scene, { fill, line, text }: Look, context: ColorContext): Scene {
  if (!fill && !line && !text) return scene;
  const change = (paint: Paint | undefined, shift: ColorShift | undefined): Paint | undefined => {
    if (!paint || !shift || paint.type === 'pattern') return paint;
    return { type: 'solid', color: shifted(paint.type === 'solid' ? paint.color : paint.stops[0]?.color ?? [0, 0, 0, 1], shift, context) };
  };
  const visit = (item: Item): Item => {
    switch (item.type) {
      case 'group': return { ...item, items: item.items.map(visit) };
      case 'text': { const own = change(item.fill, text); return { ...item, ...(own && { fill: own }) }; }
      case 'path': {
        const own = change(item.fill, fill), paint = change(item.stroke?.paint, line);
        return { ...item, ...(own && { fill: own }), ...(paint && item.stroke && { stroke: { ...item.stroke, paint } }) };
      }
      default: return item;
    }
  };
  return scene.map(visit);
}

function shifted(own: Rgba, { from, to, by, share, space, direction }: ColorShift, context: ColorContext): Rgba {
  const start = from ? resolveColor(from, context) : own, end = to && resolveColor(to, context);
  const unit = ([r, g, b]: Rgba) => [r / 255, g / 255, b / 255] as const;
  const rgba = ([r, g, b]: readonly [number, number, number]): Rgba => [r, g, b].map((channel) => Math.min(255, Math.max(0, Math.round(channel * 255)))).concat(own[3]) as unknown as Rgba;
  const mix = (a: readonly [number, number, number], b: readonly [number, number, number]) => a.map((value, i) => value + (b[i]! - value) * share) as [number, number, number];
  if (space !== 'hsl') {
    const a = unit(start);
    return rgba(mix(a, end ? unit(end) : [a[0] + by![0], a[1] + by![1], a[2] + by![2]]));
  }
  const a = toHsl(unit(start)), b = end ? toHsl(unit(end)) : by ? [a[0] + by[0], a[1] + by[1], a[2] + by[2]] as [number, number, number] : a;
  const turn = !end ? 0 : direction === 'counterclockwise' ? (b[0] > a[0] ? -360 : 0) : b[0] < a[0] ? 360 : 0;
  const [h, s, l] = mix(a, [b[0] + turn, b[1], b[2]]);
  return rgba(fromHsl([h, Math.min(1, Math.max(0, s)), Math.min(1, Math.max(0, l))]));
}

function restyled(drawing: Drawing, { font, paragraphs = {}, letters = [] }: ShapeState): Drawing {
  if (drawing.type !== 'shape' || !drawing.text || (!font && !letters.some(({ look }) => look.font) && !Object.values(paragraphs).some((look) => look.font))) return drawing;
  const blocks = drawing.text.blocks.map((block, index): Block => {
    const own = { ...font, ...paragraphs[index]?.font, ...letters.find(({ look }) => look.font)?.look.font }, { bold, italic, underline, family } = own;
    if (!isParagraph(block) || !Object.keys(own).length) return block;
    const props = {
      ...(bold !== undefined && { bold }), ...(italic !== undefined && { italic }), ...(underline !== undefined && { underline: underline ? 'single' as const : 'none' as const }),
      ...(family !== undefined && { font: { latin: family, eastAsian: family, complex: family } }),
    };
    return { ...block, content: block.content.map((inline) => ({ ...inline, props: { ...inline.props, ...props } })) };
  });
  return { ...drawing, text: { ...drawing.text, blocks } };
}
