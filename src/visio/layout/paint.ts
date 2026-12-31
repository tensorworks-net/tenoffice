// The pages of a drawing as scenes. Each shape is an item that says which it is, painted once and again only when something
// in it has changed: while one shape is dragged, only that and the lines that hold on to it are.
import { resolveColor, type Rgba } from '../../core/color.ts';
import type { Space } from '../../core/drawing/paint/depth/space.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { fillItem } from '../../core/drawing/paint/fill.ts';
import { layoutText, paintText, type TextLayout } from '../../core/drawing/paint/text.ts';
import { outlineBounds } from '../../core/drawing/geometry/path.ts';
import { transformRect } from '../../core/paint/bounds.ts';
import { IDENTITY, multiply, rectPath, solid, translation, type Effect, type GroupItem, type Item, type Matrix, type PathData, type Rect, type Scene, type Stroke } from '../../core/paint/scene.ts';
import type { RichText } from '../../core/text/text.ts';
import { placeOf } from '../formula/parse.ts';
import { formatValue } from '../formula/format.ts';
import type { Contents, VisioDocument, VisioField, VisioPage, VisioShape } from '../model.ts';
import { findCell } from '../resolve/cascade.ts';
import { colorAt, drawingColor } from '../resolve/colors.ts';
import { filledArea, outlinesOf, type Outline } from '../resolve/geometry.ts';
import { defaultLink, externalTarget, localTarget } from '../resolve/links.ts';
import { boardOf, fieldText, heightOf, hiddenByLayer, hiddenLayers, hiddenWithMembers, INCH, matrixFrom, matrixOf, matrixOnPage, pagesBehind, sizeOf, type PageSize, type Printing } from '../resolve/pages.ts';
import { CUSTOM, patternIn, type PatternCell } from '../resolve/patterns.ts';
import { pictureIds } from '../resolve/pictures.ts';
import { castsMembers, showsShadow } from '../resolve/shadows.ts';
import { pageSheets, type PageSheets, type SheetView } from '../resolve/sheets.ts';
import { resolvedText, textBody } from '../resolve/text.ts';
import { placement, type Placement } from '../resolve/transform.ts';
import { cutToFrame, handOf, hasFrames, hatchingOf, insideOf, isOnBoard, linesOnBoard, sketched, withGap } from './board.ts';
import { spaceFor } from './depth.ts';
import { environmentFor, type VisioEnvironment } from './environment.ts';
import { emptyGradient, fillOf, gradientOf, lineColorOf } from './fills.ts';
import { gradientFill, lineGradient } from './gradients.ts';
import { jumpsOn, withJumps, type Jumps } from './jumps.ts';
import { patternedLine } from './line-patterns.ts';
import { layerPaint, layerPaints, layerText, type LayerPaint, type LayerPaints } from './layers.ts';
import { dashOf, lineWithEnds } from './lines.ts';
import { picture } from './pictures.ts';
import { sectionLines } from './strokes.ts';
import { reflected, shadowOf } from './shadows.ts';
import { inked, motifOf, patternedEnd, patternedFill, type Motif } from './patterns.ts';

// What a painted shape is, as the `source` of its item in the scene.
export interface ShapeSource {
  readonly page: string;                   // of a page that lies behind another, that one's own id
  readonly shape: string;                  // its id. '5.7' is shape 7 of its master in shape 5, which says nothing of it itself
}

// ---- one shape ----

// What all shapes of a page have in common, and what a shape in a group has from what is around it.
interface Around {
  readonly drawing: VisioDocument;
  readonly page: PageSize;
  readonly environment: DrawingEnvironment;
  readonly hidden: ReadonlySet<string>;
  readonly paints: LayerPaints;
  readonly printing: Printing;
  readonly front: VisioPage | undefined;   // for a page behind another: the one that is looked at
  readonly turned: Matrix;                 // of all groups around it, without where they are
  readonly mirrored: readonly [across: boolean, down: boolean];
  readonly pattern?: true;
  readonly deep: number;
  readonly jumps: ReadonlyMap<string, Jumps>; // of lines over others, by their ids
}

interface Painted { readonly key: readonly unknown[]; readonly item: GroupItem | undefined }
const paintings = new WeakMap<object, Painted>();
const isSame = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((value, i) => value === b[i]);

function* identities(views: readonly SheetView[]): Generator<object> { for (const view of views) { yield view.identity; yield* identities(view.shapes); } }

function* jumpKeys(view: SheetView, jumps: Around['jumps']): Generator<string> { const own = jumps.get(view.id); if (own) yield `${view.id} ${own.key}`; for (const one of view.shapes) yield* jumpKeys(one, jumps); }

const DEEPEST = 50;                        // groups in groups

function paintShape(view: SheetView, around: Around): GroupItem | undefined {
  const { page, environment, hidden, printing, front, turned, mirrored: [across, down], deep } = around;
  const layers = hidden.size ? hidden : undefined, board = boardOf(view)?.color, known = paintings.get(view.identity);
  // Most pages consist of single shapes. They have no surrounding transform, children or nested line jumps.
  const key: unknown[] = !view.parent && !view.shapes.length
    ? [environment, page.scale, page.height, layers, printing, front, board, view.shape, around.jumps.get(view.id)?.key]
    : [environment, page.scale, heightOf(view.parent, page), layers, printing, front, board, ...turned.slice(0, 4), across, down, view.shape, ...identities(view.shapes), ...(around.jumps.size ? jumpKeys(view, around.jumps) : [])];
  if (around.paints) key.push(around.paints);
  // The image id can stay the same when its fallback changes.
  if (view.shapes.length || view.image) key.push(pictureIds(view.page.common.drawing.media));
  if (!around.pattern && known && isSame(known.key, key)) return known.item;
  const item = view.type === 'guide' || deep > DEEPEST || hiddenWithMembers(view, printing) ? undefined
    : hiddenByLayer(view, hidden, printing) ? membersOnly(view, around) : freshShape(view, around);
  if (!around.pattern) paintings.set(view.identity, { key, item });
  return item;
}

// A hidden layer suppresses only this group's own geometry and label.
// The group's coordinate system still positions any visible descendants.
function membersOnly(view: SheetView, around: Around): GroupItem | undefined {
  if (!view.shapes.length) return undefined;
  const matrix = matrixOf(view, around.page), turned = multiply(around.turned, [matrix[0], matrix[1], matrix[2], matrix[3], 0, 0]);
  const mirrored: Around['mirrored'] = [around.mirrored[0] !== view.is('FlipX'), around.mirrored[1] !== view.is('FlipY')];
  const inside = { ...around, turned, mirrored, deep: around.deep + 1 }, items = view.shapes.flatMap((shape) => paintShape(shape, inside) ?? []);
  return items.length ? { type: 'group', transform: matrix, items } : undefined;
}

function freshShape(view: SheetView, around: Around): GroupItem | undefined {
  const { page, turned, mirrored: [across, down] } = around, matrix = matrixOf(view, page), linear: Matrix = multiply(turned, [matrix[0], matrix[1], matrix[2], matrix[3], 0, 0]);
  const flips: Around['mirrored'] = [across !== view.is('FlipX'), down !== view.is('FlipY')], mode = view.type === 'group' ? view.number('DisplayMode', 2) : 1;
  const group = view.type === 'group', shadow = !!mode && showsShadow(view), whole = shadow && group && castsMembers(view);
  const space = spaceFor(view, page, around.environment), solid = space?.isSolid ? { space, edges: [] as PathData[] } : undefined;
  const layer = layerPaint(view, around.paints);
  const withText = shadow && !group && !!view.text && !fillOf(view, layer) && view.number('ShapeShdwType') !== 3;
  const outline = mode ? body(view, around, linear, shadow && !whole && !withText, layer, solid) : [];
  const flat = space && view.is('KeepTextFlat');
  const label = mode && (flat || !space?.isTurnedAway || !space.depth.extrusion) ? text(view, around, flips, layer) : [];
  const glow = group && mode ? view.number('GlowSize') * INCH : 0;
  const above = glow > 0 && mode !== 1 && label.length > 0;
  const own = mode ? [...lineAround(view, around, flips, outline), ...(flat || above ? [] : label)] : [];
  const inner = view.shapes.flatMap((shape) => paintShape(shape, { ...around, turned: linear, mirrored: flips, deep: around.deep + 1 }) ?? []);
  const source: ShapeSource = { page: view.page.contents.id, shape: view.id };
  let items: Scene = mode === 1 ? [...own, ...inner] : [...inner, ...own];
  let effects: Effect[] | undefined;
  if (glow > 0 && items.length) effects = [glowOf(view, glow, !!space)];
  if (space) {
    if (effects) {
      // A tilted group carries its glow in the plane of the drawing.
      items = [{ type: 'group', items, effects }];
      effects = undefined;
    }
    items = space.place(items, solid?.edges ?? [], undefined, around.environment);
    if (flat && !above && label.length) items = [...items, ...label];
  }
  if (!items.length && !above) return undefined;
  const bounds = { x: 0, y: 0, width: view.number('Width') * page.scale, height: view.number('Height') * page.scale }, link = linkOf(view, bounds);
  if (above) {
    // The group's own title sits over the glow, while titles on its members contribute to it.
    if (effects) items = [{ type: 'group', effects, items }];
    items = [...items, ...(!space || flat ? label : space.place(label, [], undefined, around.environment))];
    effects = undefined;
  }
  // Unfilled shapes cast the text and the line together, including the
  // stroke around a label. A filled shape casts only its body.
  const cast = whole || withText || (!group && shadow && !outline.length) ? shadowOf(view, page, linear, items) : undefined;
  if (cast) {
    if (effects) items = [{ type: 'group', effects, items }];
    effects = [cast];
  }
  const size = mode && view.number('ReflectionSize');
  if (size > 0) {
    if (effects?.length) items = [{ type: 'group', items, effects }];
    items = reflected(view, page, linear, items, size, around.hidden, around.printing);
    effects = undefined;
  }
  return { type: 'group', transform: matrix, items, source, ...(link && { link }), ...(effects?.length && { effects }) };
}

function linkOf(view: SheetView, bounds: Rect): GroupItem['link'] {
  const link = defaultLink(view);
  const url = link && externalTarget(link);
  if (url) return { url, bounds };
  if (!link?.page) return undefined;
  const { pages } = view.page.common.drawing, target = localTarget(pages, link.page);
  return { anchor: target ? pages[target.page]!.name : link.page.split('/')[0]!, bounds };
}

// ---- its outlines ----

function strokeOf(view: SheetView, environment: DrawingEnvironment, outlines: readonly Outline[], linear: Matrix, layer?: LayerPaint, heads = false): Stroke | undefined {
  const pattern = view.number('LinePattern', 1);
  if (!pattern) return undefined;
  const width = Math.max(0, view.number('LineWeight') * INCH), cap = (['round', 'butt', 'square'] as const)[view.number('LineCap')] ?? 'round', dash = dashOf(pattern, Math.max(width, 0.25), cap);
  const gradient = !layer && gradientOf(view, 'Line');
  const paint = layer ? solid(layer.ink) : gradient ? lineGradient(view, gradient, outlines, width, cap, linear, environment, heads) : view.is('LineGradientEnabled') ? undefined : solid(lineColorOf(view));
  if (!paint) return undefined;
  return { paint, width, cap, join: cap === 'round' ? 'round' : 'miter', miterLimit: 2, ...(dash && { dash }) };
}

// A master is painted once per document, environment and print mode. Its shapes do not
// themselves use more patterns, so broken or circular masters cannot recurse.
const motifs = Array.from({ length: 3 }, () => new WeakMap<PageSheets, WeakMap<DrawingEnvironment, Motif | null>>());
function patternFor(view: SheetView, name: PatternCell, around: Around, color: Rgba, layer?: LayerPaint): Motif | undefined {
  if (around.pattern) return undefined;
  const formula = view.find(placeOf(name))?.formula, master = formula && patternIn(around.drawing.masters, name, formula);
  if (!master) return undefined;
  const { drawing, environment, printing } = around, sheets = pageSheets(drawing, master), cache = motifs[printing === 'picture' ? 2 : printing ? 1 : 0]!;
  let painted = cache.get(sheets);
  if (!painted) cache.set(sheets, painted = new WeakMap());
  let pattern = painted.get(environment);
  if (pattern === undefined) {
    const page = sizeOf(drawing, master), hidden = hiddenLayers(sheets, printing);
    const context: Around = { drawing, page, environment, hidden, paints: layerPaints(sheets), printing, front: undefined, turned: IDENTITY, mirrored: [false, false], deep: 0, pattern: true, jumps: new Map() };
    const items = sheets.shapes.flatMap((shape) => paintShape(shape, context) ?? []);
    painted.set(environment, pattern = motifOf(sheets, page, items) ?? null);
  }
  if (!pattern) return undefined;
  const paper = name === 'FillPattern' ? layer?.paper ?? resolveColor(colorAt(view, 'FillForegnd', 'FillForegndTrans') ?? { rgb: 'FFFFFF' }) : undefined;
  return inked(pattern, color, paper);
}

function body(view: SheetView, around: Around, linear: Matrix, shadow: boolean, layer?: LayerPaint, solid?: { space: Space; edges: PathData[] }): Item[] {
  const { page, environment, jumps } = around;
  const outlines = !layer && emptyGradient(view) ? [] : outlinesOf(view, page.scale), width = view.number('Width') * page.scale, height = view.number('Height') * page.scale, items: Item[] = [];
  const box: Rect = width > 0 && height > 0 ? { x: 0, y: 0, width, height } : outlines.length
    ? outlineBounds(outlines.length === 1 ? outlines[0]!.path : outlines.flatMap(({ path }) => path)) : { x: 0, y: 0, width: 0, height: 0 };
  const hand = handOf(view, box, page.scale, outlines), onBoard = hand && isOnBoard(view);
  const inside = onBoard ? insideOf(outlines, hand) : view.is('FillPattern') || view.is('FillGradientEnabled') ? filledArea(outlines) : [];
  const hatching = onBoard && inside.length ? hatchingOf(view, inside, hand) : undefined;
  if (hatching) items.push(...hatching);
  else if (inside.length) {
    const custom = view.number('FillPattern') === CUSTOM && patternFor(view, 'FillPattern', around, layer?.ink ?? see(view, 'FillBkgnd', 'FillBkgndTrans'), layer);
    const look = custom ? undefined : fillOf(view, layer);
    const fill = custom ? patternedFill(page, inside, box, custom, [view.number('LocPinX') * page.scale, height - view.number('LocPinY') * page.scale])
      : look?.type === 'gradient' ? gradientFill(view, look, inside, outlines, linear, environment)
      : fillItem(inside, look, box, environment, Math.atan2(linear[1], linear[0]) * 180 / Math.PI);
    if (fill?.type === 'path') items.push({ ...fill, rule: 'evenodd' });
    else if (fill) items.push(fill.type === 'group' ? { ...fill, clipRule: 'evenodd' } : fill);
  }
  const image = picture(view, page, outlines);
  if (image) items.push(image);
  const face = items.length;
  let stroke = strokeOf(view, environment, outlines, linear, layer);
  // A completely clear pen can still have a sharp shadow. In that case
  // draw the silhouette directly so the pen never shows on the original.
  const clear = stroke?.paint.type === 'solid' && !stroke.paint.color[3];
  if (clear && stroke) {
    const kind = view.number('ShapeShdwType');
    const direct = shadow && !solid && !hand && !image && kind !== 3 && (!kind || !view.is('ShapeShdwBlur'))
      && !view.is('GlowSize') && !view.is('SoftEdgesSize') && !view.is('LineGradientEnabled') && !view.is('FillGradientEnabled')
      && (!inside.length || view.number('FillPattern') === 1 && !view.is('FillForegndTrans'));
    if (direct) {
      const [r, g, b] = see(view, 'ShdwForegnd', 'ShdwForegndTrans');
      stroke = { ...stroke, paint: { type: 'solid', color: [r, g, b, 1] } };
    } else stroke = undefined;
  }
  if (stroke && onBoard) items.push(...linesOnBoard(view, outlines, stroke, hand));
  else if (stroke) {
    const begin = view.number('BeginArrow'), end = view.number('EndArrow'), compound = view.number('CompoundType'), over = jumps.get(view.id);
    const beginSize = view.number('BeginArrowSize', 2), endSize = view.number('EndArrowSize', 2), rounded = !!stroke.dash && view.number('Rounding') > 0;
    const pattern = view.number('LinePattern') === CUSTOM && patternFor(view, 'LinePattern', around, layer?.ink ?? lineColorOf(view));
    const first = begin === CUSTOM && patternFor(view, 'BeginArrow', around, layer?.ink ?? lineColorOf(view));
    const last = end === CUSTOM && patternFor(view, 'EndArrow', around, layer?.ink ?? lineColorOf(view));
    const head = !layer && (begin || end) && view.is('LineGradientEnabled') && view.is('FillGradientEnabled') ? strokeOf(view, environment, outlines, linear, layer, true) ?? stroke : stroke;
    const ends = {
      begin, beginSize, end, endSize,
      ...(first && { customBegin: patternedEnd(first, page, linear, stroke.width, beginSize) }),
      ...(last && { customEnd: patternedEnd(last, page, linear, stroke.width, endSize) }),
    };
    for (const { section, path, lined, filled } of outlines) {
      if (!lined) continue;
      const tips = (begin || end) && (!filled || (path.at(-1)?.[0] !== 'Z' && view.value(placeOf('NoFill', section)) === undefined));
      const drawn: Item[] = tips ? lineWithEnds(path, stroke, ends, head) : [{ type: 'path', path, stroke }];
      const jumped = over ? withJumps(drawn, stroke, over) : drawn;
      const line = pattern ? patternedLine(jumped, stroke, page, pattern) : sectionLines(jumped, stroke, compound, rounded);
      items.push(...(hand ? sketched(line, hand) : line));
    }
  }
  if (clear && stroke && items.length > face) {
    const cast = shadowOf(view, page, linear, items), body = items.slice(0, face);
    if (cast?.type !== 'shadow') return body;
    const behind = items.slice(face);
    if (face) behind.unshift({ type: 'path', path: inside, rule: 'evenodd', fill: stroke.paint });
    const shift = translation(cast.dx, cast.dy);
    return [{ type: 'group', transform: cast.transform ? multiply(shift, cast.transform) : shift, opacity: cast.color[3], items: behind }, ...body];
  }
  let painted = items;
  if (solid) {
    const { space, edges } = solid;
    if (face) edges.push(inside.length ? inside : image?.clip ?? rectPath(box));
    painted = [
      ...space.face(items.slice(0, face), edges, IDENTITY, stroke?.width),
      ...space.line(items.slice(face), IDENTITY),
    ];
  }
  if (!painted.length) return painted;
  const effects: Effect[] = [], glow = view.type === 'group' ? 0 : view.number('GlowSize') * INCH, soft = view.number('SoftEdgesSize') * INCH;
  const cast = shadow && shadowOf(view, page, linear, painted);
  if (soft > 0) effects.push({ type: 'softEdge', radius: soft, spread: 0.86 * soft, threshold: 0.125 });
  if (glow > 0) effects.push(glowOf(view, glow));
  // An outer shadow includes the glow, with both outside the softened body.
  if (cast && cast.type === 'shadow' && glow > 0) {
    return [{ type: 'group', items: [{ type: 'group', items: painted, effects }], effects: [cast] }];
  }
  if (cast) effects.push(cast);
  return effects.length ? [{ type: 'group', items: painted, effects }] : painted;
}

// ---- shadows and the like ----

const see = (view: SheetView, color: string, clear: string): Rgba => resolveColor(colorAt(view, color, clear) ?? { rgb: '000000' });

const glowOf = (view: SheetView, radius: number, turnedGroup = false): Effect =>
  ({ type: 'glow', radius, threshold: 0.01, ...(turnedGroup && { spread: 0.37 * radius }), color: see(view, 'GlowColor', 'GlowColorTrans') });

// ---- its text ----

export interface TextPlace { readonly width: number; readonly height: number; readonly matrix: Matrix } // in points; the matrix leads into the shape

// The block for the text: the shape's own box unless it says something else. In a mirrored shape letters are not mirrored.
// Files of Lucidchart say how wide a label is by a formula alone, for which it takes fonts. What half of it is they do say. The
// font here may be a wider one, so there is some room more, on both sides.
const OTHER_FONTS = 1.4;
const labelWidth = (view: SheetView): number | undefined => (view.value('TxtWidth') === undefined && /^\s*TxtWidth\s*\*\s*0?\.5\s*$/i.test(view.find(placeOf('TxtLocPinX'))?.formula ?? '') ? 2 * Math.abs(view.number('TxtLocPinX')) * OTHER_FONTS || undefined : undefined);

export function textPlace(view: SheetView, { scale }: PageSize, [across, down]: readonly [boolean, boolean]): TextPlace {
  const width = view.number('Width'), height = view.number('Height'), label = labelWidth(view), wide = label ?? Math.abs(view.number('TxtWidth', width)), high = Math.abs(view.number('TxtHeight', height)), angle = view.number('TxtAngle'), cos = Math.cos(angle), sin = Math.sin(angle);
  const x = label === undefined ? view.number('TxtLocPinX', wide / 2) : wide / 2, y = view.number('TxtLocPinY', high / 2), pinX = view.number('TxtPinX', width / 2), pinY = view.number('TxtPinY', height / 2);
  const matrix = matrixFrom([cos, sin, -sin, cos, pinX - cos * x + sin * y, pinY - sin * x - cos * y], high, height, scale);
  return { width: wide * scale, height: high * scale, matrix: across || down ? multiply(matrix, [across ? -1 : 1, 0, 0, down ? -1 : 1, across ? wide * scale : 0, down ? high * scale : 0]) : matrix };
}

const mirroredAround = (view: SheetView): readonly [boolean, boolean] => {
  let across = false, down = false;
  for (let one: SheetView | undefined = view; one?.shape; one = one.parent) { across = across !== one.is('FlipX'); down = down !== one.is('FlipY'); }
  return [across, down];
};

const layouts = new WeakMap<object, { readonly key: readonly unknown[]; readonly layout: TextLayout | undefined }>();

// The lines of a shape's text, with a matrix that leads into the shape. One without letters has none but for `writing`: then
// it has a line for the caret.
export function shapeText(view: SheetView, page: PageSize, environment: DrawingEnvironment, front?: VisioPage, flips = mirroredAround(view), writing = false): TextLayout | undefined {
  const own = view.text;
  if (!own || (!writing && (view.is('HideText') || !hasLetters(own)))) return undefined;
  const key = [own, page.scale, environment, front, ...flips], known = layouts.get(view.identity);
  if (known && isSame(known.key, key)) return known.layout;
  const text = resolvedText(view, own, (field) => fieldText(view, field, front));
  const layout = layoutText(text, textBody(view), textPlace(view, page, flips), { drawing: { type: 'shape', id: view.id }, defaults: {} }, environment);
  layouts.set(view.identity, { key, layout });
  return layout;
}

const hasLetters = ({ blocks }: RichText): boolean => blocks.some((block) => 'content' in block && (block.content as readonly unknown[]).length > 0);

// On a board a line leaves room for its text.
function lineAround(view: SheetView, { page, environment, front }: Around, flips: Around['mirrored'], items: Item[]): Item[] {
  const layout = items.length && isOnBoard(view) && view.value('BeginX') !== undefined ? shapeText(view, page, environment, front, flips) : undefined;
  return layout ? withGap(items, layout, (0.75 * page.scale) / INCH) : items;
}

function text(view: SheetView, { page, environment, front }: Around, flips: Around['mirrored'], layer?: LayerPaint): Item[] {
  const layout = shapeText(view, page, environment, front, flips);
  if (!layout) return [];
  const behind = behindText(view, layout, layer), scene = paintText(layout, textBody(view), environment);
  return [...(behind ? [behind] : []), ...(layer ? layerText(scene, layer) : scene)];
}

// The extent of the lines in the text box, including the turn of a vertical block.
export function textRect({ block }: TextLayout): Rect | undefined {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { x, y, lines } of block.parts) for (const line of lines) {
    left = Math.min(left, x + line.x);
    right = Math.max(right, x + line.x + line.width);
    top = Math.min(top, y + line.top);
    bottom = Math.max(bottom, y + line.top + line.height);
  }
  if (!(right >= left && bottom >= top)) return undefined;
  const box = { x: left, y: top, width: right - left, height: bottom - top };
  return block.transform ? transformRect(block.transform, box) : box;
}

// The color behind letters goes as far as their lines do.
function behindText(view: SheetView, layout: TextLayout, layer?: LayerPaint): Item | undefined {
  const value = view.value('TextBkgnd');
  if (isOnBoard(view) && view.value('BeginX') !== undefined) return undefined;
  if (value === undefined || value === 0 || value === '' || value === 255) return undefined;
  const box = textRect(layout);
  if (!box || !box.width) return undefined;
  const [red, green, blue] = typeof value === 'number' ? resolveColor({ rgb: drawingColor(view.page.common.drawing, value - 1).slice(1) }) : see(view, 'TextBkgnd', 'TextBkgndTrans');
  const bounds = layout.block.transform ? { ...box, y: box.y - 1, height: box.height + 2 } : { ...box, x: box.x - 1, width: box.width + 2 };
  const opacity = Math.max(0, 1 - view.number('TextBkgndTrans'));
  if (!opacity) return undefined;
  const fill = solid(layer?.paper ?? [red, green, blue, opacity]);
  return { type: 'group', transform: layout.matrix, items: [{ type: 'path', path: rectPath(bounds), fill }] };
}

// ---- pages ----

// The shapes of one page, without what lies behind it.
export function paintContents(drawing: VisioDocument, contents: Contents, environment: VisioEnvironment, front?: VisioPage): Scene {
  const sheets = pageSheets(drawing, contents), { printing = false } = environment, page = sizeOf(drawing, contents), hidden = hiddenLayers(sheets, printing);
  const around: Around = { drawing, page, environment: environmentFor(drawing, environment), hidden, paints: layerPaints(sheets), printing, front, turned: IDENTITY, mirrored: [false, false], deep: 0, jumps: jumpsOn(sheets, page, hidden, printing) };
  const isCut = hasFrames(sheets);
  const scene: Item[] = [];
  for (const view of sheets.shapes) {
    const item = paintShape(view, around);
    if (item) scene.push(isCut ? cutToFrame(item, view, page) : item);
  }
  return scene;
}

// Scrolling, zooming and changing the selection all ask for the same page, including the same backgrounds.
// A PageSheets belongs to just one document snapshot, so an edit on another page starts a new scene too.
const scenes = new WeakMap<PageSheets, WeakMap<VisioEnvironment, Scene>>();
export function paintPage(drawing: VisioDocument, page: Contents, environment: VisioEnvironment): Scene {
  const sheets = pageSheets(drawing, page);
  let painted = scenes.get(sheets);
  if (!painted) scenes.set(sheets, painted = new WeakMap());
  const known = painted.get(environment);
  if (known) return known;
  const { height } = sizeOf(drawing, page), scene = [
    ...pagesBehind(drawing, page).flatMap((one): Item[] => { // they stand on the same lower left corner
      const items = paintContents(drawing, one, environment, page as VisioPage), down = height - sizeOf(drawing, one).height;
      return items.length ? [{ type: 'group', items, source: 'background', tag: { role: 'Artifact' }, ...(down && { transform: translation(0, down) }) }] : [];
    }),
    ...paintContents(drawing, page, environment),
  ];
  painted.set(environment, scene);
  return scene;
}

