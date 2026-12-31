// What stands in space (a:scene3d and a:sp3d) as items to paint: a shape or a text with the light on its face, its beveled
// edges, and the body behind it, as a camera sees it. Everything is made of flat pieces in the order of their distance:
// what pierces itself, throws a shadow on itself or mirrors its surroundings is beyond this.
import { resolveColor, type Rgba } from '../../../color.ts';
import type { Fonts } from '../../../fonts/fonts.ts';
import { solid, type Item, type Matrix, type Paint, type PathData, type Scene } from '../../../paint/scene.ts';
import type { Frame } from '../../model.ts';
import type { PaintEnvironment, Stage } from '../environment.ts';
import { firstColor, mean } from '../fill.ts';
import { viewOf, type Vector, type View } from './camera.ts';
import { colorIn, lightingOf, veil, type Lit } from './light.ts';
import { movePath, seenBy } from './perspective.ts';
import { depthOf, isOld, isSolid, type Depth } from './scene.ts';
import { bevelItems, paintSide, sidePath, sidesOf, wires } from './solid.ts';

export interface Space {
  readonly depth: Depth;
  readonly bevel: Depth['bevel'];          // on the face toward the viewer
  readonly view: View;
  readonly isTurnedAway: boolean;          // one sees its back
  readonly isSolid: boolean;               // a body, on which light falls, or as flat as the page
  readonly isOld: boolean;                 // from an old file: there a line around a body was kept, but not drawn
  light(normal: Vector, toward?: Vector): Lit; // directions on the page; without `toward`, seen from where its middle is seen
  // The fill of outlines with light on it and with its edges beveled, all in coordinates that `matrix` puts on the page. The
  // line around it, `line` wide, has a part of the edges.
  face(items: readonly Item[], outlines: readonly PathData[], matrix: Matrix, line?: number): Item[];
  // The line around a face. `items` are what draws it on the page, whole outlines of one color and width if it can be beveled.
  line(items: readonly Item[], matrix: Matrix): Item[];
  // The scene, which lies on the page, as it is seen in space, with the body that these outlines have behind it. `color` is
  // that of its sides, before any light, unless they have their own.
  place(scene: Scene, outlines: readonly PathData[], color: Rgba | undefined, environment: Seen): Scene;
}
type Seen = Pick<PaintEnvironment, 'colors'> & { readonly fonts: Fonts };
export type SpaceOf = typeof spaceOf;

// Undefined for what is as flat as the page. On a stage only the depth and the height are a shape's own.
export function spaceOf(scene3d: string | Depth | undefined, frame: Frame, stage?: Stage): Space | undefined {
  const depth = typeof scene3d === 'object' ? scene3d : depthOf(stage ? stage.scene3d + (scene3d ?? '') : scene3d);
  if (!depth) return undefined;
  const view = stage ? viewOf(depth, stage.box, true) : viewOf(depth, frame);
  if (view.isStraight && !isSolid(depth)) return undefined;
  const lighting = lightingOf(depth, view), middle = view.toward(frame.x + frame.width / 2, frame.y + frame.height / 2, 0);
  const space: Space = {
    depth, view, bevel: middle[2] < 0 ? depth.backBevel : depth.bevel, isTurnedAway: middle[2] < 0, isSolid: isSolid(depth), isOld: isOld(depth), light: (normal, toward = middle) => lighting(normal, toward),
    face: (...face) => litFace(space, ...face), line: (...line) => litLine(space, ...line), place: (...scene) => inSpace(space, ...scene),
  };
  return space;
}

// ---- the face ----

function litFace(space: Space, items: readonly Item[], outlines: readonly PathData[], matrix: Matrix, line = 0): Item[] {
  if (!items.length) return [];
  const { bevel } = space, light = edgeLight(space), straight = facing(space), lit = items.map((item) => recolored(item, straight)), color = firstColor(items) ?? GRAY;
  const only = items.length === 1 ? items[0] : undefined, isPlain = only?.type === 'path' && only.fill?.type === 'solid';
  const shades = lit.includes(undefined) ? outlines.map((path): Item => ({ type: 'path', path, fill: solid(veil(straight, color)) })) : [];
  const edges = bevel ? outlines.flatMap((outline) => bevelItems(outline, bevel, matrix, isPlain ? light : (normal) => relative(light(normal), straight), { color, isPlain, line })) : [];
  return [...lit.map((item, i) => item ?? items[i]!), ...shades, ...edges];
}

const facing = ({ light, isTurnedAway }: Space): Lit => light([0, 0, isTurnedAway ? -1 : 1]);

const edgeLight = ({ light, isTurnedAway }: Space): ((normal: Vector) => Lit) =>
  isTurnedAway ? ([x, y, z]) => light([x, y, -z]) : light;

function litLine(space: Space, items: readonly Item[], matrix: Matrix): Item[] {
  const { bevel } = space, light = edgeLight(space);
  return items.flatMap((item): readonly Item[] => {
    const stroke = item.type === 'path' && !item.fill && !item.stroke?.dash ? item.stroke : undefined, isWhole = item.type === 'path' && item.path.filter(([kind]) => kind === 'M').length === item.path.filter(([kind]) => kind === 'Z').length;
    if (bevel && item.type === 'path' && stroke?.paint.type === 'solid' && stroke.width > 0 && isWhole) {
      return bevelItems(item.path, bevel, matrix, light, { color: stroke.paint.color, isPlain: true, line: stroke.width, isLine: true });
    }
    return [recolored(item, facing(space)) ?? item];
  });
}

const GRAY: Rgba = [128, 128, 128, 1];
// What an edge has more or less of than the face, whose own light is there already.
const relative = ({ share, shine, opacity }: Lit, { share: usual, shine: there }: Lit): Lit => {
  const each = (of: (channel: 0 | 1 | 2) => number): Lit['share'] => [of(0), of(1), of(2)];
  return { share: each((i) => share[i] / Math.max(0.05, usual[i])), shine: each((i) => Math.max(0, (shine[i] - there[i]) / Math.max(0.05, 1 - there[i]))), opacity };
};

const paintIn = (paint: Paint, lit: Lit): Paint => {
  if (paint.type === 'pattern') return paint;
  return paint.type === 'solid' ? solid(colorIn(lit, paint.color)) : { ...paint, stops: paint.stops.map(({ at, color }) => ({ at, color: colorIn(lit, color) })) };
};

// With all its colors in this light; undefined for pictures and patterns.
function recolored(item: Item, lit: Lit): Item | undefined {
  if (item.type === 'image') return undefined;
  if (item.type === 'group') {
    const items = item.items.map((one) => recolored(one, lit));
    return items.includes(undefined) ? undefined : { ...item, items: items as Item[] };
  }
  const { fill, stroke } = item;
  if (fill?.type === 'pattern') return undefined;
  return { ...item, ...(fill && { fill: paintIn(fill, lit) }), ...(stroke && { stroke: { ...stroke, paint: paintIn(stroke.paint, lit) } }) };
}

// ---- the body ----

const WIRE = 0.75, BLACK: Rgba = [0, 0, 0, 1];
const MANY = 4;                            // as many sides are flat ones, usually

function inSpace({ depth, view, isTurnedAway, light }: Space, scene: Scene, outlines: readonly PathData[], color: Rgba | undefined, { colors, fonts }: Seen): Scene {
  const { extrusion, contour, material } = depth, own = depth.extrusionColor ? resolveColor(depth.extrusionColor, colors) : color ?? firstColor(scene) ?? GRAY;
  const opaque: Rgba = [own[0], own[1], own[2], 1], back = isTurnedAway ? extrusion : 0;
  if (material === 'legacyWireframe') return outlines.length ? [{ type: 'path', path: wires(outlines, extrusion, view), stroke: { paint: solid(depth.contourColor ? resolveColor(depth.contourColor, colors) : BLACK), width: Math.max(WIRE, contour) } }] : scene;
  const sides = extrusion && !view.isStraight ? sidesOf(outlines, extrusion, view) : [], face = view.isStraight ? scene : seenBy(view, scene, fonts, back);
  const items: Item[] = sides.map((side) => paintSide(side, light, opaque));
  // Where the pieces of a round side meet, something of what is below shows at the edges of pixels: a color like theirs.
  if (items.length > MANY) items.unshift({ type: 'path', path: sides.flatMap(sidePath), fill: solid(mean(items.map((item) => firstColor([item]) ?? opaque))!) });
  const body: Scene = own[3] < 1 && items.length ? [{ type: 'group', items, opacity: own[3] }] : items;
  if (!contour || !outlines.length) return [...body, ...face];
  const paint = solid(depth.contourColor ? resolveColor(depth.contourColor, colors) : own);
  const around = [...sides.flatMap(sidePath), ...outlines.flatMap((outline) => movePath(outline, (x, y) => view.at(x, y, -back)))];
  return [{ type: 'path', path: around, fill: paint, stroke: { paint, width: 2 * contour, join: 'round' } }, ...body, ...face];
}
