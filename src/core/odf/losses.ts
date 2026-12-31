// What drawings have that OpenDocument has no way to say. Whoever saves them is told what the file will not have.
import type { Drawing, Effects, Fill, ImageFill, Line } from '../drawing/model.ts';
import { depthOf } from '../drawing/paint/depth/scene.ts';
import { isParagraph, type RichText } from '../text/text.ts';
import type { OdfTarget } from './context.ts';

const pictureOf = (drawing: Drawing): ImageFill | undefined => (drawing.type === 'picture' ? drawing.image : drawing.type === 'shape' && drawing.fill?.type === 'image' ? drawing.fill : undefined);
const lookOf = (drawing: Drawing) => (drawing.type === 'shape' || drawing.type === 'picture' ? drawing : undefined);
const isMore = ({ innerShadow, blur, reflection, overlay }: Effects): boolean => Boolean(innerShadow || blur || reflection || overlay);
const isPlain = (fill: Fill | undefined): boolean => !fill || fill.type === 'solid' || fill.type === 'none' || fill.type === 'group';


const textsOf = (drawing: Drawing): readonly RichText[] =>
  (drawing.type === 'table' ? drawing.table.rows.flatMap(({ cells }) => cells.map(({ text }) => text)) : drawing.type === 'shape' && drawing.text ? [drawing.text] : []);

const OF_DRAWINGS: readonly (readonly [what: string, has: (drawing: Drawing) => boolean])[] = [
  ['Gradients, patterns and pictures of lines are written as one color', (drawing) => !isPlain(lookOf(drawing)?.line?.fill)],
  ['Reflections, inner shadows, blurs and second fills of shapes are left out', (drawing) => isMore(lookOf(drawing)?.effects ?? {})],
  ['Pictures in two colors, and with one color replaced by another, are written as they were before', (drawing) => pictureOf(drawing)?.changes?.some(({ type }) => type === 'duotone' || type === 'recolor') ?? false],
  ['3-D shapes are written in the way of older programs, without bevels', (drawing) => {
    const depth = depthOf(lookOf(drawing)?.scene3d);
    return Boolean(depth?.bevel || depth?.backBevel || (depth?.extrusion && !depth.camera.startsWith('legacy')));
  }],
  ['Tiles of pictures that are mirrored in turns are written all alike', (drawing) => (pictureOf(drawing)?.tile?.flip ?? 'none') !== 'none'],
  ['Text that stays upright in a turned shape is written turned with it', (drawing) => Boolean(drawing.type === 'shape' && drawing.body?.upright && drawing.frame?.rotation && drawing.text)],
  ['Letters that stand on top of each other are turned, as in other text that runs down', (drawing) => drawing.type === 'shape' && Boolean(drawing.text && drawing.body?.direction?.startsWith('stacked'))],
  ['SmartArt is written as a group of shapes', ({ type }) => type === 'diagram'],
  ['Of the fill and the line of letters that have both only one is written', (drawing) => textsOf(drawing).some(({ blocks }) => blocks.some((block) => isParagraph(block) &&
    block.content.some(({ props: { fill, outline } }) => fill?.type !== 'none' && typeof outline === 'object' && (outline.fill?.type ?? 'none') !== 'none')))],
  ['Gradients, patterns, glows and reflections of letters are left out', (drawing) => textsOf(drawing).some(({ blocks }) => blocks.some((block) => isParagraph(block) &&
    block.content.some(({ props: { fill, effects } }) => !isPlain(fill) || (effects && (effects.glow || isMore(effects))))))],
];

export function tellLosses(drawing: Drawing, { out, inText, inSheets }: OdfTarget): void {
  for (const [what, has] of OF_DRAWINGS) if (has(drawing)) out.warn(what);
  if (drawing.hoverLink) out.warn('Links that are followed when a shape is pointed at are left out');
  if (drawing.link?.tooltip && !inText && !inSheets) out.warn('What the links of shapes show when they are pointed at is left out');
}
