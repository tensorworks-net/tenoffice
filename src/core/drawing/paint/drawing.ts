// Drawings as items to paint. `paintDrawing` gives a drawing where its frame says, in the coordinates of what it is in.
import type { DiagramFrame, Effects, Fill, Frame, Drawing, GradientFill, Group, ImageFill, Line, Picture, Shape, ShapeLook } from '../model.ts';
import { withEditedCharts } from '../object-charts.ts';
import { resolveColor, type Rgba } from '../../color.ts';
import { equal } from '../../equal.ts';
import { inflate, sceneBounds, transformRect } from '../../paint/bounds.ts';
import { invertMatrix, multiply, rectPath, solid, translation, type Effect, type GroupItem, type Item, type Paint, type PathData, type PathItem, type Rect, type Scene } from '../../paint/scene.ts';
import { drawingTag } from '../../paint/tags.ts';
import { plainText, textLength } from '../../text/text.ts';
import { drawnShapes } from '../diagram-shapes.ts';
import { cropToFit } from '../crop.ts';
import { outset } from '../geometry/path.ts';
import { isPointed } from '../geometry/presets.ts';
import { DEFAULT_LINE_WIDTH } from '../geometry/reach.ts';
import { resolveGeometry, type ResolvedGeometry } from '../geometry/shape.ts';
import { frameInParent, frameMatrix, NO_FRAME, transformPath } from '../geometry/transform.ts';
import { innerEffects, outerEffects } from './effects.ts';
import type { DrawingEnvironment, SharedFill } from './environment.ts';
import { fillItem, firstColor, imageItem } from './fill.ts';
import { textOutlines } from './glyphs.ts';
import { resolveLook, shadeColor, type ResolvedLook } from './look.ts';
import { lineItems } from './outline.ts';
import { asListStyle, shapeParagraphs } from './paragraphs.ts';
import { PATTERN_SIZE } from './patterns.ts';
import { paintText, textBox, textLayout } from './text.ts';

const present = (items: readonly (Item | undefined)[]): Item[] => items.filter((item) => item !== undefined);

export const paintDrawings = (drawings: readonly Drawing[], environment: DrawingEnvironment): Scene => drawings.flatMap((drawing) => paintDrawing(drawing, environment));

// Of a diagram, in its own coordinates.
export const shapesIn = (diagram: DiagramFrame, environment: DrawingEnvironment): readonly Drawing[] =>
  drawnShapes(diagram) ?? environment.diagram?.(diagram, environment) ?? diagram.shapes ?? []; // the old ones are better than none

// The same as a group, for whoever looks for what is in it.
export function asGroup(diagram: DiagramFrame, environment: DrawingEnvironment): Group {
  const { id, frame = NO_FRAME } = diagram, { x, y, width, height } = frame, inner = { x: 0, y: 0, width, height }, stage = environment.stageOf?.(diagram, inner);
  return { type: 'group', id, frame: { x, y, width, height }, inner, children: shapesIn(diagram, withOwnText(environment)), ...(stage && { scene3d: stage.scene3d }) };
}

// `frame` is given where it is not the drawing's own: in text, on a sheet, in a group.
export function paintDrawing(drawing: Drawing, environment: DrawingEnvironment, place = drawing.frame): Scene {
  if (drawing.hidden || !place) return [];
  const frame = place.width >= 0 && place.height >= 0 ? place : { ...place, width: Math.max(0, place.width), height: Math.max(0, place.height) }; // damaged files
  const items = contentOf(withEditedCharts(drawing), environment, frame);
  if (!items.length) return [];
  const { link, decorative } = drawing, alt = drawing.description?.trim() || drawing.title?.trim(), bounds = transformRect(frameMatrix(frame), { x: 0, y: 0, width: frame.width, height: frame.height });
  const figure = drawing.type === 'shape' || drawing.type === 'group' ? alt && !hasText(drawing) : drawing.type !== 'table';
  return [{
    type: 'group', items, source: drawing,
    ...((link?.url ?? link?.anchor) !== undefined && { link: { ...(link!.url && { url: link!.url }), ...(link!.anchor && { anchor: link!.anchor }), bounds } }),
    ...(decorative || (drawing.type === 'shape' && BESIDE.has(drawing.placeholder?.type)) ? { tag: { role: 'Artifact' } } : figure && { tag: { role: 'Figure', id: drawingTag(drawing), ...(alt && { alt }) } }),
  } satisfies GroupItem];
}

// A group that is described is one picture, unless there is something to read in it.
const hasText = (drawing: Drawing): boolean => drawing.type === 'table' || (drawing.type === 'shape' && drawing.text !== undefined && textLength(drawing.text) > 1)
  || (drawing.type === 'group' && drawing.children.some(hasText));

// What is the same on every slide.
const BESIDE = new Set<string | undefined>(['date', 'footer', 'header', 'slideNumber']);

function contentOf(drawing: Drawing, environment: DrawingEnvironment, frame: Frame): Scene {
  const { width, height } = frame;
  const onStage = (items: Scene): Scene => (environment.stage && items.length ? environment.space?.(undefined, frame, environment.stage)?.place(items, [], undefined, environment) ?? items : items);
  const at = (items: Scene): Scene => (items.length ? onStage([{ type: 'group', items, transform: frameMatrix(frame) }]) : []);
  const pictured = (image: ImageFill | undefined, look: ShapeLook = {}): Scene => (image ? paintLook(look, frame, environment, image) : []);
  switch (drawing.type) {
    case 'shape': return paintShape(drawing, frame, environment);
    case 'picture': return [...(isDark(drawing) ? at([{ type: 'path', path: rectPath({ x: 0, y: 0, width, height }), fill: solid([67, 67, 67, 1]) }]) : []), ...pictured(posterOf(drawing, frame, environment), drawing)];
    case 'group': return paintGroup(drawing, frame, environment);
    case 'chart': return at(environment.chart?.(drawing.chart, width, height, environment) ?? []);
    case 'table': return onStage(environment.tables?.paintTable(drawing, environment, frame) ?? []);
    case 'object': return drawing.instead ? paintShape(drawing.instead, frame, environment) : pictured(drawing.image, drawing.look);
    case 'ink': {
      const item = drawing.image && imageItem(drawing.image, { x: 0, y: 0, width, height }, environment);
      return at(item ? [item] : []);
    }
    case 'diagram': {
      const behind = drawing.background ? paintLook(drawing.background, frame, environment) : [];
      const own = withOwnText(environment), stage = environment.stageOf?.(drawing, { x: 0, y: 0, width, height }), inside = stage ? { ...own, stage } : own;
      const shapes = paintDrawings(shapesIn(drawing, inside), inside);
      return [...behind, ...(shapes.length ? [{ type: 'group', items: shapes, transform: translation(frame.x, frame.y) } as const] : [])];
    }
  }
}

// A film of which there is no picture
const isDark = ({ media, image }: Picture): boolean => media?.kind === 'video' && !image.media && !image.svg && !image.url;

// The poster of a PowerPoint cameo fills its frame, even when the camera image is wider than the frame.
// Keep the live-feed extension and the stored picture as they are, since a resized frame needs another crop.
function posterOf({ image, extra }: Picture, frame: Frame, { images }: DrawingEnvironment): ImageFill {
  if (!images || image.crop || image.stretch || image.tile || !extra?.includes('liveFeedProps')
    || !extra.includes('http://schemas.microsoft.com/office/drawing/2021/livefeed')) return image;
  const size = (image.svg && images(image.svg)) || (image.media && images(image.media));
  const crop = size && cropToFit(size, frame, 'fill');
  return crop ? { ...image, crop } : image;
}

// The text in a diagram or on a chart is DrawingML's in a Word document too, where that of other shapes is Word's.
export function withOwnText(environment: DrawingEnvironment): DrawingEnvironment {
  const { shapeText, ...rest } = environment;
  if (!shapeText && environment.paragraphs) return environment;
  const own: DrawingEnvironment = {
    ...rest,
    paragraphs: (text, { drawing, defaults, box, width, colors }) => shapeParagraphs(text,
      { styles: [USUAL_TEXT, asListStyle(defaults), drawing.type === 'shape' ? drawing.listStyle : undefined], box, ...(width !== undefined && { width }) }, colors ? { ...own, colors } : own),
  };
  return own;
}
const USUAL_TEXT = asListStyle({ font: { latin: '+mn-lt', eastAsian: '+mn-ea', complex: '+mn-cs' }, size: 18 });

// ---- groups ----

// Children are painted where they would be without the group: a mirrored group must not mirror their text.
function paintGroup(group: Group, frame: Frame, environment: DrawingEnvironment): Scene {
  const { effects, inner, children } = group, own = inGroup(group, frame, onStageOf(group, frame, environment));
  const items = children.flatMap((child) => (child.frame ? paintChild(child, own, frameInParent(child.frame, { frame, inner })) : []));
  const outer = effects && items.length ? [...innerEffects(effects, frame, environment), ...outerEffects(effects, frame, environment)] : [];
  const seen: Scene = outer.length ? [{ type: 'group', items, effects: outer }] : items;
  return group.background ? [...paintLook(group.background, frame, environment), ...seen] : seen;
}

// The outermost group that has a camera is what all in it is seen with.
export function onStageOf(group: Group, frame: Frame, environment: DrawingEnvironment): DrawingEnvironment {
  const stage = group.scene3d && !environment.stage ? environment.stageOf?.(group, frame) : undefined;
  return stage ? { ...environment, stage } : environment;
}

// What the children of a group are painted with, the same for all without a fill to share.
function inGroup({ fill = NO_FILL }: Group, frame: Frame, environment: DrawingEnvironment): DrawingEnvironment {
  if (fill.type === 'group' || (fill.type === 'none' && environment.group?.fill.type === 'none')) return environment;
  const make = (): DrawingEnvironment => ({ ...environment, group: { fill, box: frame, rotation: frame.rotation ?? 0 } });
  return fill.type === 'none' ? unfilled.get(environment) ?? unfilled.set(environment, make()).get(environment)! : make();
}
const NO_FILL: Fill = { type: 'none' };
const unfilled = new WeakMap<DrawingEnvironment, DrawingEnvironment>();

// Groups may have thousands of children, of which an edit changes one.
function paintChild(child: Drawing, environment: DrawingEnvironment, frame: Frame): Scene {
  const known = painted.get(child);
  if (known?.environment === environment && equal(known.frame, frame)) return known.scene;
  const scene = paintDrawing(child, environment, frame);
  painted.set(child, { environment, frame, scene });
  return scene;
}
const painted = new WeakMap<Drawing, { readonly environment: DrawingEnvironment; readonly frame: Frame; readonly scene: Scene }>();

// ---- shapes ----

function paintShape(shape: Shape, frame: Frame, environment: DrawingEnvironment): Scene {
  const look: ShapeLook = shape.backgroundFill && environment.background ? { ...shape, fill: BACKGROUND } : shape;
  const text = (): Scene => paintTextIn(shape, frame, environment);
  return shape.body?.flat ? [...paintLook(look, frame, environment), ...text()] : paintLook(look, frame, environment, undefined, text);
}

function paintTextIn(shape: Shape, frame: Frame, environment: DrawingEnvironment): Scene {
  const warped = shape.body?.warp && environment.warp?.(shape, frame, environment);
  if (warped) return [{ type: 'group', items: warped, tag: { role: 'Figure', alt: plainText(shape.text!) } }]; // its letters are paths
  if (environment.shapeText && (shape.text || shape.textFlow)) return shapeText(shape, frame, environment, environment.shapeText);
  return paintText(textLayout(shape, environment, frame), shape.body, environment, isTitle(shape) ? 'H1' : 'P');
}

// The outlines of a shape's letters where they are seen, WordArt's as it is bent.
export const letterOutlines = (shape: Shape, frame: Frame, environment: DrawingEnvironment): PathData[] =>
  textOutlines(paintTextIn(shape, frame, environment), environment.fonts, shape.body?.warp !== undefined);

const isTitle = ({ placeholder }: Shape): boolean => placeholder?.type === 'title' || placeholder?.type === 'centeredTitle';

function shapeText(shape: Shape, frame: Frame, environment: DrawingEnvironment, paint: NonNullable<DrawingEnvironment['shapeText']>): Scene {
  const { width, height, matrix } = textBox(shape, frame, environment), items = paint(shape, width, height);
  return items.length ? [{ type: 'group', items, transform: matrix }] : [];
}

const BACKGROUND: Fill = { type: 'group' };  // found in `environment.background` instead of `group`

// Fill, picture, line and effects, with whatever text there is on top.
function paintLook(look: ShapeLook, frame: Frame, environment: DrawingEnvironment, image?: ImageFill, text?: () => Scene): Scene {
  const box: Rect = { x: 0, y: 0, width: frame.width, height: frame.height }, matrix = frameMatrix(frame);
  const geometry = resolveGeometry(look.geometry, frame.width, frame.height, environment.presets), resolved = resolveLook(look, environment);
  const { effects, line, scene3d } = resolved, space = environment.space?.(scene3d, frame, environment.stage);
  const around = image && !space?.isSolid ? beyondPicture(geometry, line) : geometry, reach = around === geometry ? box : inflate(box, half(line)), written = space?.isTurnedAway && space.depth.extrusion ? [] : text?.() ?? [];
  const edges = around.paths.filter((path) => path.fill !== 'none').map(({ path }) => path);
  let items = present([...fillItems(look, geometry, resolved, frame, box, environment), ...(image ? [pictureItem(image, look, geometry, box, environment)] : [])]);
  if (effects?.value.overlay && items.length) items = [{ type: 'group', items: [...items, ...overlaid(effects.value.overlay, geometry, frame, box, effects.environment)] }];
  const outlined = items.length ? edges : [], drawn = space?.isOld ? [] : outlines(line, around, reach, frame, isPointed(look.geometry));
  let inner = effects ? innerEffects(effects.value, box, effects.environment) : [];
  // The shadow inside is on the fill, and the line on top of it is as light as ever.
  const shadows = items.length ? inner.filter(({ type }) => type === 'innerShadow') : [];
  if (shadows.length) inner = inner.filter(({ type }) => type !== 'innerShadow');
  const color = space && (lineColor(line) ?? firstColor(items));
  if (space?.bevel && items.length) items = [solidBody(items, shadows, (opaque) => space.face(opaque, edges, matrix, drawn.length ? line?.value.width : 0))];
  else {
    if (space) items = space.face(items, edges, matrix);
    if (shadows.length) items = [{ type: 'group', items, effects: shadows }];
  }
  if (space?.bevel) inner = inner.filter(({ type }) => type !== 'softEdge'); // PowerPoint has none on beveled ones
  items.push(...space?.line(drawn, matrix) ?? drawn);
  if (inner.length && items.length) items = [{ type: 'group', items, effects: inner }];
  let all: Scene = [...(items.length ? [{ type: 'group', items, transform: matrix } as const] : []), ...written];
  if (!all.length) return all;
  const turning = effects ? outerEffects(effects.value, reach, effects.environment, true) : [];
  if (turning.length) all = [{ type: 'group', items: [{ type: 'group', items: all, transform: invertMatrix(matrix) }], transform: matrix, effects: turning }];
  if (space) all = space.place(all, outlined.map((path) => transformPath(path, matrix)), color, environment);
  const upright = effects ? outerEffects(effects.value, space ? sceneBounds(all) : transformRect(matrix, reach), effects.environment, false) : [];
  return upright.length ? [{ type: 'group', items: all, effects: upright }] : all;
}

// The line around a picture is all outside of it: a thick one does not show in PowerPoint's thumbnail of a picture as large as
// the slide, and Word leaves as much room for it (wp:effectExtent) as it is wide. That of a body is half inside, as around shapes.
const half = (line: ResolvedLook['line']): number => (line?.value.fill && line.value.fill.type !== 'none' ? (line.value.width ?? DEFAULT_LINE_WIDTH) / 2 : 0);
const beyondPicture = (geometry: ResolvedGeometry, line: ResolvedLook['line']): ResolvedGeometry =>
  (half(line) ? { ...geometry, paths: geometry.paths.map((path) => ({ ...path, path: outset(path.path, half(line)) })) } : geometry);

// The sides of a body have it where they have none of their own.
const lineColor = (line: ResolvedLook['line']): Rgba | undefined => (line?.value.fill?.type === 'solid' ? resolveColor(line.value.fill.color, line.environment.colors) : undefined);

// What has beveled edges is a body whose light and shade are those of an opaque one, however transparent it is.
function solidBody(items: readonly Item[], effects: readonly Effect[], light: (items: readonly Item[]) => readonly Item[]): GroupItem {
  const colors = items.map((item) => (item.type === 'path' && item.fill?.type === 'solid' ? item.fill.color : undefined)), opacity = colors[0]?.[3] ?? 1;
  if (!(opacity > 0 && opacity < 1) || colors.some((color) => color?.[3] !== opacity)) return { type: 'group', items: light(items), effects };
  const opaque = items.map((item, i): Item => ({ ...(item as PathItem), fill: solid([colors[i]![0], colors[i]![1], colors[i]![2], 1]) }));
  return { type: 'group', items: light(opaque), effects, opacity };
}

const overlaid = ({ fill, blend }: NonNullable<Effects['overlay']>, { paths }: ResolvedGeometry, frame: Frame, box: Rect, environment: DrawingEnvironment): GroupItem[] =>
  paths.filter((path) => path.fill !== 'none').flatMap(({ path }) => {
    const item = unturned(path, fill, frame, box, environment);
    return item ? [{ type: 'group', items: [item], ...(blend && { blend }) } as const] : [];
  });

// PowerPoint cuts holes between overlapping contours of one picture placeholder
// path, whichever way round they run. Separate paths paint separately.
export function isPictureClip(look: ShapeLook & Pick<Shape, 'placeholder'>): boolean {
  return look.placeholder?.type === 'picture' && !!look.geometry && 'custom' in look.geometry;
}

function fillItems(look: ShapeLook, { paths }: ResolvedGeometry, { fill }: ResolvedLook, frame: Frame, box: Rect, environment: DrawingEnvironment): (Item | undefined)[] {
  if (!fill || fill.value.type === 'none') return [];
  const shared = fill.value.type === 'group' ? (look.fill === BACKGROUND ? environment.background : environment.group) : undefined;
  if (fill.value.type === 'group' && !shared) return [];
  return paths.filter((path) => path.fill !== 'none').map(({ path, fill: mode }) => {
    let item = shared ? sharedFill(path, shared, frame, environment) : unturned(path, fill.value, frame, box, fill.environment);
    if (isPictureClip(look)) {
      if (item?.type === 'path') item = { ...item, rule: 'evenodd' };
      else if (item?.type === 'group' && item.clip) item = { ...item, clipRule: 'evenodd' };
    }
    return item && mode !== 'norm' ? shaded(item, path, mode) : item;
  });
}

// A fill of something larger, as far as this shape shows it.
function sharedFill(path: PathData, { fill, box, rotation = 0 }: SharedFill, frame: Frame, environment: DrawingEnvironment): Item | undefined {
  const matrix = multiply(invertMatrix(frameMatrix(frame)), rotation ? frameMatrix({ ...box, rotation }) : translation(box.x, box.y));
  const item = fillItem(rectPath({ x: 0, y: 0, width: box.width, height: box.height }), fill, { x: 0, y: 0, width: box.width, height: box.height }, environment);
  if (item?.type === 'path' && item.fill?.type === 'solid') return { type: 'path', path, fill: item.fill };
  return item && { type: 'group', clip: path, items: [{ type: 'group', items: [item], transform: matrix }] };
}

// Some fills stay upright while the shape is turned or mirrored. They then fill the upright box around it. Patterns always do, and
// begin at the corner of the slide: those of all shapes fit together.
function unturned(path: PathData, fill: Fill, frame: Frame, box: Rect, environment: DrawingEnvironment): Item | undefined {
  const turned = frame.rotation || frame.flipH || frame.flipV;
  if (fill.type === 'pattern') {
    const item = fillItem(path, fill, box, environment), transform = turned ? invertMatrix(frameMatrix(frame)) : translation(-frame.x % PATTERN_SIZE, -frame.y % PATTERN_SIZE);
    return item?.type === 'path' && item.fill?.type === 'pattern' ? { ...item, fill: { ...item.fill, transform } } : item;
  }
  if (!turned || (fill.type !== 'gradient' && fill.type !== 'image') || fill.rotateWithShape !== false) return fillItem(path, fill, box, environment);
  const matrix = frameMatrix({ ...frame, x: 0, y: 0 }), around = transformRect(matrix, box);
  if (fill.type === 'gradient' && !fill.path) {
    const [dx, dy] = direction(fill), [a, b, c, d] = invertMatrix(matrix);
    const { scaled: _, ...plain } = fill;
    return fillItem(path, { ...plain, angle: (Math.atan2(b * dx + d * dy, a * dx + c * dy) * 180) / Math.PI }, box, environment);
  }
  const item = fillItem(rectPath(around), fill, around, environment);
  return item && { type: 'group', clip: path, items: [{ type: 'group', items: [item], transform: invertMatrix(matrix) }] };
}
const direction = ({ angle = 0 }: GradientFill): readonly [number, number] => [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];

function shaded(item: Item, path: PathData, mode: string): Item {
  if (item.type !== 'path' || !item.fill || item.fill.type === 'pattern') {
    const [red, green, blue] = shadeColor([128, 128, 128, 1], mode), light = red > 128;
    return { type: 'group', items: [item, { type: 'path', path, fill: solid(light ? [255, 255, 255, (red - 128) / 127] : [0, 0, 0, 1 - (red + green + blue) / 384]) }] };
  }
  const { fill } = item;
  const paint: Paint = fill.type === 'solid' ? solid(shadeColor(fill.color, mode)) : { ...fill, stops: fill.stops.map(({ at, color }) => ({ at, color: shadeColor(color, mode) })) };
  return { ...item, fill: paint };
}

function outlines(line: ResolvedLook['line'], { paths }: ResolvedGeometry, box: Rect, frame: Frame, pointed: boolean): Item[] {
  if (!line) return [];
  const { join = 'round' } = line.value, value: Line = pointed && join === 'round' ? { ...line.value, join: 'miter' } : line.value, fill = value.fill;
  const upright = fill?.type === 'gradient' && fill.rotateWithShape === false ? { ...value, fill: { ...fill, rotateWithShape: true } } : value;
  return lineItems(paths.filter(({ stroke }) => stroke).map(({ path }) => path), upright, line.environment, fill?.type === 'gradient' ? inflate(box, half(line)) : box, upright === value && fill?.type !== 'pattern' ? 0 : frame.rotation ?? 0);
}

function pictureItem(image: ImageFill, look: ShapeLook, { paths }: ResolvedGeometry, box: Rect, environment: DrawingEnvironment): Item | undefined {
  const item = image.tile ? fillItem(rectPath(box), image, box, environment) : imageItem(image, box, environment);
  const { geometry } = look, plain = !geometry || ('preset' in geometry && geometry.preset === 'rect');
  if (!item || (plain && !image.stretch)) return item;
  const masked = isPictureClip(look), painted = masked ? paths.filter(({ fill }) => fill !== 'none') : paths;
  return { type: 'group', clip: painted.flatMap(({ path }) => path), ...(masked && painted.length === 1 && { clipRule: 'evenodd' }), items: [item] };
}
