// A slide in the middle of its show: its scene with what the animations have made of its shapes. Shapes that no
// animation has touched are the very items that paintSlide gives.
import { fromHsl, resolveColor, toHsl, type ColorContext, type Rgba } from '../../core/color.ts';
import type { DiagramFrame, Drawing, Shape } from '../../core/drawing/model.ts';
import { shapesIn } from '../../core/drawing/paint/drawing.ts';
import { entryOf } from '../../core/entries.ts';
import { isNowhere, NOWHERE } from '../../core/paint/bounds.ts';
import type { Item, Paint, Scene } from '../../core/paint/scene.ts';
import { blockLength, blockStarts, isParagraph, type Block } from '../../core/text/text.ts';
import type { Presentation, Slide, TimeTarget } from '../model.ts';
import { environmentFor, type SlideEnvironment } from '../layout/environment.ts';
import { ownShapes, paintBackground, paintOn, type DrawingSource } from '../layout/paint.ts';
import { placeOf, textAt } from '../layout/text.ts';
import { behind, bodyOf, sheetOf, type Sheet } from '../resolve/index.ts';
import { remember } from '../resolve/remember.ts';
import { chartPartBox, paintChartParts, paintPictureParts } from './chart.ts';
import { partBox, shapeNames } from './diagram.ts';
import { drawingNamed, nameOn, timingOf } from './inherited.ts';
import { shown } from './shown.ts';
import { AT_REST, isAtRest, partKey, stateAt, type Box, type ColorShift, type FontShift, type Look, type ShapeState, type SlideState, type StateOptions } from './state.ts';
import { lettersBox, lettersScene, paragraphBox, paragraphScene, piecesIn } from './letters.ts';
import { sequencesOf, type Moment, type Pieces, type Sequence } from './timeline.ts';

// The steps of a slide's show: its own first, then those of shapes that play something when they are clicked.
export const stepsOf = (presentation: Presentation, slide: Slide): readonly Sequence[] => sequencesOf(timingOf(slide, presentation), piecesOf(sheetOf(presentation, slide)));

// What the animations have made of the slide so many seconds after the click that began a step. `environment` is needed for
// paragraphs that move by their own size.
export function slideAt(presentation: Presentation, slide: Slide, step: number, seconds: number, environment?: SlideEnvironment, triggered?: Moment['triggered']): SlideState {
  return stateOf(presentation, slide, { step, seconds, ...(triggered && { triggered }) }, environment);
}
export function stateOf(presentation: Presentation, slide: Slide, moment: Moment, environment?: SlideEnvironment): SlideState {
  return stateAt(presentation, timingOf(slide, presentation), moment, optionsFor(sheetOf(presentation, slide), environment));
}
const optionsFor = remember((sheet: Sheet, environment: SlideEnvironment | undefined): StateOptions => ({ boxOf: (target) => boxOf(target, sheet, environment), pieces: piecesOf(sheet) }));

export function paintSlideAt(presentation: Presentation, slide: Slide, step: number, seconds: number, environment: SlideEnvironment, triggered?: Moment['triggered']): Scene {
  return paintState(presentation, slide, slideAt(presentation, slide, step, seconds, environment, triggered), environment);
}

export function paintState(presentation: Presentation, slide: Slide, { shapes }: SlideState, environment: SlideEnvironment): Scene {
  const sheet = sheetOf(presentation, slide);
  const paint = (of: DrawingSource['of'], drawings: readonly Drawing[]): Scene => drawings.flatMap((drawing) => {
    const state = entryOf(shapes, nameOn(of, drawing.id));
    return state ? paintMoving(sheet, of, drawing, state, environment) : paintOn(sheet, of, drawing, environment);
  });
  return [...paintBackground(sheet, environment), ...behind(sheet).flatMap((below) => paint(below.of, below.shapes)), ...paint('slide', ownShapes(sheet))];
}

// ---- places ----

const boxOf = remember((target: TimeTarget, sheet: Sheet, environment: SlideEnvironment | undefined): Box | undefined => {
  const drawing = drawingNamed(sheet, target.shape), frame = drawing && placeOf({ drawing }, sheet), range = target.characters ?? target.paragraphs;
  if (target.part && environment && drawing && frame) return boxOfPart(target, drawing, frame, sheet, environment) ?? frame;
  if (!range || !environment || drawing?.type !== 'shape') return frame;
  const layout = textAt({ drawing }, sheet, environment);
  const box = layout && (target.characters ? lettersBox(layout, target.characters, environment) : paragraphBox(layout, range[0], environment));
  return box && !isNowhere(box) ? box : frame;
});

function boxOfPart(target: TimeTarget, drawing: Drawing, { x, y }: Box, sheet: Sheet, environment: SlideEnvironment): Box | undefined {
  const part = partKey(target) ?? '';
  if (drawing.type === 'diagram') {
    const shapes = shapesIn(drawing, environmentFor(sheet, environment)), box = partBox(shapes, shapeNames(drawing, shapes, sheet.presentation), part);
    return box && { x: x + box.x, y: y + box.y, width: box.width, height: box.height };
  }
  const box = drawing.type === 'chart' ? chartPartBox(paintOn(sheet, 'slide', drawing, environment), part) : NOWHERE;
  return isNowhere(box) ? undefined : box;
}

// The words and letters of a shape's text, the same objects each time.
const piecesOf = remember((sheet: Sheet): Pieces => {
  const known = new Map<string, readonly TimeTarget[]>();
  return (target, by) => {
    const { shape: name, paragraphs = [] } = target, shape = drawingNamed(sheet, name), key = `${by} ${name} ${paragraphs}`;
    if (by === 'element' || shape?.type !== 'shape' || !shape.text) return [target];
    if (!known.has(key)) known.set(key, piecesIn(shape.text, by, ...paragraphs).map(({ from, to }) => ({ shape: name!, characters: [from, to] })));
    return known.get(key)!;
  };
});

// ---- shapes that move ----

export const withoutText = remember(({ text: _, ...shape }: Shape): Shape => shape);

function paintMoving(sheet: Sheet, of: DrawingSource['of'], drawing: Drawing, state: ShapeState, environment: SlideEnvironment): Scene {
  const frame = placeOf({ drawing }, sheet), paint = (one: Drawing): Item[] => paintOn(sheet, of, one, environment);
  if (!frame || !state.visible) return [];
  const own = restyled(drawing, state), pieces = state.background ?? state.paragraphs ?? state.letters;
  const show: typeof shown = (scene, look, box, bounds) => shown(recolored(scene, look, contextOf(sheet)), look, box, bounds);
  if (state.parts) return show(paintParts(sheet, own, state.parts, environment, show, paint), state, frame);
  if (!pieces || own.type !== 'shape' || own.body?.warp) {
    const only = own.type === 'shape' && own.body?.warp ? Object.values(state.paragraphs ?? {})[0] ?? state.letters?.[0]?.look : undefined; // WordArt is one piece
    return show(paint(own).flatMap((item) => (only ? show([item], only, frame) : [item])), state, frame);
  }

  const { background = AT_REST, paragraphs = {}, letters = [] } = state, layout = textAt({ drawing: own }, sheet, environment), body = bodyOf(own, sheet);
  const starts = own.text ? blockStarts(own.text) : [], scene: Item[] = [...show(paint(withoutText(own)), background, frame)];
  for (const [index, block] of (own.text?.blocks ?? []).entries()) {
    const look = paragraphs[index] ?? AT_REST, start = starts[index]!, end = start + blockLength(block);
    if (!layout || !look.visible) continue;
    const box = paragraphBox(layout, index, environment);
    const single = letters.filter(({ from }) => from >= start && from < end);
    const text = !single.some((letter) => !isAtRest(letter.look)) ? paragraphScene(layout, index, body, environment) : single.flatMap(({ from, to, look }, i) => {
      const { scene, bullet } = lettersScene(layout, [from, to], environment);
      return show(i ? scene : [...bullet, ...scene], look, lettersBox(layout, [from, to], environment));
    });
    scene.push(...show(text, look, isNowhere(box) ? frame : box));
  }
  return show([{ type: 'group', items: scene, source: { of, shape: drawing.id } }], state, frame);
}

// A diagram of which there is only one shape, and what is behind them all.
const onlyWith = remember((shape: Drawing, { background: _, drawn: __, ...diagram }: DiagramFrame): DiagramFrame => ({ ...diagram, shapes: [shape] }));
const withoutShapes = remember(({ drawn: _, ...diagram }: DiagramFrame): DiagramFrame => ({ ...diagram, shapes: [] }));

// Diagrams shape by shape, charts by their series and categories.
function paintParts(sheet: Sheet, drawing: Drawing, parts: Readonly<Record<string, Look>>, environment: SlideEnvironment, show: typeof shown, paint: (drawing: Drawing) => Item[]): Scene {
  if (drawing.type === 'diagram') {
    const shapes = shapesIn(drawing, environmentFor(sheet, environment)), names = shapeNames(drawing, shapes, sheet.presentation);
    const back = parts['bg'] ?? AT_REST, frame = placeOf({ drawing }, sheet)!;
    return [
      ...(drawing.background ? show(paint(withoutShapes(drawing)), back, frame) : []),
      ...shapes.flatMap((shape, index) => {
        const { box: own, point } = names[index]!, part = Object.hasOwn(parts, own) ? own : point, look = entryOf(parts, part) ?? AT_REST, inner = partBox(shapes, names, part) ?? shape.frame ?? frame, box = { ...inner, x: frame.x + inner.x, y: frame.y + inner.y };
        return show(paint(onlyWith(shape, drawing)), look, box, inner === shape.frame ? undefined : box);
      }),
    ];
  }
  const scene = paint(drawing);
  return drawing.type === 'chart' ? paintChartParts(scene, parts, show) : paintPictureParts(scene, parts);
}

// ---- colors and fonts ----

const contextOf = ({ theme, colorMap }: Sheet): ColorContext => ({ theme: theme.colors, map: colorMap });

// Colors are changed in what has been painted: letters by `text`, areas by `fill`, lines by `line`.
const recolored = (scene: Scene, { fill, line, text }: Look, context: ColorContext): Scene =>
  (fill || line || text ? scene.map((item) => recoloredItem(item, JSON.stringify([fill, line, text]), context)) : scene);
const recoloredItem = remember((whole: Item, shifts: string, context: ColorContext): Item => {
  const [fill, line, text] = JSON.parse(shifts) as (ColorShift | undefined)[];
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
  return visit(whole);
});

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
  const single = letters.find(({ look }) => look.font)?.look.font, fonts = Object.fromEntries(Object.entries(paragraphs).flatMap(([index, look]) => (look.font ? [[index, look.font]] : [])));
  return drawing.type === 'shape' && drawing.text && (font || single || Object.keys(fonts).length) ? withFonts(drawing, JSON.stringify([{ ...font }, fonts, { ...single }])) : drawing;
}
const withFonts = remember((drawing: Shape, shifts: string): Shape => {
  const [font, paragraphs, single] = JSON.parse(shifts) as [FontShift, Record<string, FontShift>, FontShift];
  const blocks = drawing.text!.blocks.map((block, index): Block => {
    const own = { ...font, ...entryOf(paragraphs, String(index)), ...single }, { bold, italic, underline, family } = own;
    if (!isParagraph(block) || !Object.keys(own).length) return block;
    const props = {
      ...(bold !== undefined && { bold }), ...(italic !== undefined && { italic }), ...(underline !== undefined && { underline: underline ? 'single' as const : 'none' as const }),
      ...(family !== undefined && { font: { latin: family, eastAsian: family, complex: family } }),
    };
    return { ...block, content: block.content.map((inline) => ({ ...inline, props: { ...inline.props, ...props } })) };
  });
  return { ...drawing, text: { ...drawing.text, blocks } };
});
