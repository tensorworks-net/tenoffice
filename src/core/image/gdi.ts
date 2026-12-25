// The part of Windows that EMF and WMF files are recordings of: a device context, which holds a pen, a brush, a mapping
// and so on, and functions that draw with them. This one draws a scene. `emf.ts` and `wmf.ts` read the records and call it.
//
// Coordinates go through three spaces: logical (what records say), device (pixels of the screen or printer the file was
// made for; clipping regions are in these) and the points of our scene. Paths are kept in points from the start, as
// Windows does with its own: a path stays where it is when the mapping changes.
import type { Rgba } from '../color.ts';
import type { Media } from '../document/document.ts';
import type { Fonts } from '../fonts/fonts.ts';
import {
  IDENTITY, multiply, rectPath, rotation, solid, transformPoint, translation,
  type Item, type Matrix, type Paint, type PathCommand, type PathData, type PathItem, type Stroke,
} from '../paint/scene.ts';
import { angleTo, arcPath, ellipseIn, ellipsePath, lineFirst, roundRectPath } from './arcs.ts';
import { EVERYTHING, exclude, intersect, intersectAll, NOTHING, remainder, symmetricDifference, transformClip, transformPath, union, type Clip, type ClipPath } from './clip.ts';
import { BLACK_PEN, brushPaint, fontScale, fontSize, PIXEL, SYSTEM_FONT, WHITE_BRUSH, type Brush, type LogFont, type Palette, type Pen, type Tool } from './gdi-tools.ts';
import { lineWidth, textItems, type TextLine } from './metafile-text.ts';
import type { Raster } from './raster.ts';
import type { Recorder } from './recorder.ts';
import { COPY, mixedColor, PATTERN_COPY, rasterOperation } from './rop.ts';

export type Pair = readonly [x: number, y: number];

// How logical units become device units (MM_…). Those with a size of their own count upwards.
export const TEXT = 1, ISOTROPIC = 7, ANISOTROPIC = 8;
const MILLIMETERS: Readonly<Record<number, number>> = { 2: 0.1, 3: 0.01, 4: 0.254, 5: 0.0254, 6: 25.4 / 1440 };

// Ways to combine a clip with a new one (RGN_…).
const AND = 1, OR = 2, XOR = 3, DIFFERENCE = 4;

const COPY_PEN = 13;                       // R2_COPYPEN: the pen's or brush's own color
const UPDATE_POSITION = 1, RIGHT = 2, CENTER = 6, BOTTOM = 8, BASELINE = 24; // TA_…

// Everything SaveDC saves.
interface State {
  mapMode: number;
  windowOrigin: Pair;
  windowExtent: Pair;
  viewportOrigin: Pair;
  viewportExtent: Pair;
  world: Matrix;
  pen: Pen;
  brush: Brush;
  brushOrigin: Pair;                       // device
  font: LogFont;
  palette?: Palette;
  textColor: Rgba;
  backColor: Rgba;
  opaque: boolean;                         // whether text and the gaps in hatches show the back color
  textAlign: number;
  letterSpacing: number;
  wordSpacing: number;
  rule: 'nonzero' | 'evenodd';
  mixMode: number;
  miterLimit: number;
  clockwise: boolean;                      // the way arcs go
  clip: Clip;                              // points
  metaClip: Clip;                          // a second one, which only narrows
  position: Pair;                          // logical
}

export interface Target {
  readonly recorder: Recorder;
  readonly fonts: Fonts;
  readonly device: Matrix;                 // device units to points
  readonly perMillimeter: Pair;            // device units in a millimeter
}

export interface GdiText {
  readonly advances?: readonly number[];   // logical, for every UTF-16 unit
  readonly rect?: readonly [number, number, number, number];
  readonly opaque?: boolean;               // fill the rectangle
  readonly clipped?: boolean;              // and stay in it
  readonly advanced?: boolean;             // GM_ADVANCED: the text turns with the world
}

export class Gdi {
  state: State = {
    mapMode: TEXT, windowOrigin: [0, 0], windowExtent: [1, 1], viewportOrigin: [0, 0], viewportExtent: [1, 1], world: IDENTITY,
    pen: BLACK_PEN, brush: WHITE_BRUSH, brushOrigin: [0, 0], font: SYSTEM_FONT,
    textColor: [0, 0, 0, 1], backColor: [255, 255, 255, 1], opaque: true, textAlign: 0, letterSpacing: 0, wordSpacing: 0,
    rule: 'evenodd', mixMode: COPY_PEN, miterLimit: 10, clockwise: false, clip: EVERYTHING, metaClip: EVERYTHING, position: [0, 0],
  };
  readonly target: Target;
  readonly #saved: State[] = [];
  // The path between BeginPath and what is done with it. Text in it is drawn when the path is, for want of its outlines.
  #path?: { recording: boolean; commands: PathCommand[]; readonly texts: ((look: Pick<PathItem, 'fill' | 'stroke'>) => void)[]; widened?: Stroke };
  #joined = false;                         // whether a line to somewhere goes on with the path's last figure
  #look?: { readonly pen: Pen; readonly mixMode: number; readonly scale: number; readonly look: { readonly stroke: Stroke } };

  constructor(target: Target) {
    this.target = target;
  }

  // ---- state ----

  save(): void {
    if (this.#saved.length < 1000) this.#saved.push({ ...this.state });
  }

  // Back to what was saved the first (1), second… or, from the end, last (-1), last but one…
  restore(which: number): void {
    const at = which < 0 ? this.#saved.length + which : which - 1;
    const state = this.#saved[at];
    if (!state) return;
    this.state = state;
    this.#saved.length = at;
  }

  select(tool: Tool): void {
    if (tool.type === 'pen') this.state.pen = tool;
    else if (tool.type === 'brush') this.state.brush = tool;
    else if (tool.type === 'font') this.state.font = tool;
    else this.state.palette = tool;
  }

  // Logical units to points.
  get matrix(): Matrix {
    const { device, perMillimeter } = this.target;
    const { mapMode, windowOrigin, windowExtent, viewportOrigin, viewportExtent, world } = this.state;
    let across = 1, down = 1;
    if (MILLIMETERS[mapMode]) {
      across = MILLIMETERS[mapMode] * perMillimeter[0];
      down = -MILLIMETERS[mapMode] * perMillimeter[1];
    } else if (mapMode !== TEXT) {
      across = viewportExtent[0] / (windowExtent[0] || 1);
      down = viewportExtent[1] / (windowExtent[1] || 1);
      if (mapMode === ISOTROPIC) {
        const scale = Math.min(Math.abs(across), Math.abs(down));
        across = scale * Math.sign(across);
        down = scale * Math.sign(down);
      }
    }
    const page: Matrix = [across, 0, 0, down, viewportOrigin[0] - windowOrigin[0] * across, viewportOrigin[1] - windowOrigin[1] * down];
    return multiply(device, multiply(page, world));
  }

  // ---- clipping ----

  get clip(): Clip {
    const { metaClip, clip } = this.state;
    return metaClip.length ? intersectAll(metaClip, clip) : clip;
  }

  combineClip(mode: number, added: ClipPath): void {
    const { clip } = this.state;
    this.state.clip = mode === AND ? intersect(clip, added) : mode === OR ? union(clip, added) : mode === XOR ? symmetricDifference(clip, added)
      : mode === DIFFERENCE ? exclude(clip, added) : added.path.length ? [added] : NOTHING;
  }

  // Regions are rectangles in device units.
  regionPath(rects: readonly (readonly number[])[], matrix = this.target.device): ClipPath {
    return { path: rects.flatMap(([left, top, right, bottom]) => transformPath(box(left!, top!, right!, bottom!), matrix)), rule: 'nonzero' };
  }

  clipRect(left: number, top: number, right: number, bottom: number, without: boolean): void {
    this.combineClip(without ? DIFFERENCE : AND, this.regionPath([[left, top, right, bottom]], this.matrix));
  }

  moveClip(x: number, y: number): void {
    const [a, b, c, d] = this.matrix;
    this.state.clip = transformClip(this.state.clip, translation(a * x + c * y, b * x + d * y));
  }

  clipToPath(mode: number): void {
    const path = this.#path;
    this.#path = undefined;
    // Text as a clip would need its outlines. Without them it is better to show too much than nothing.
    if (path && (path.commands.length || !path.texts.length)) this.combineClip(mode, { path: path.commands, rule: this.state.rule });
  }

  // Makes what is clipped now the most there will be.
  fixClip(): void {
    this.state.metaClip = this.clip;
    this.state.clip = EVERYTHING;
  }

  // ---- lines and shapes, in logical units ----

  moveTo(x: number, y: number): void {
    this.state.position = [x, y];
    this.#joined = false;
  }

  lineTo(x: number, y: number): void {
    const { position, pen } = this.state, matrix = this.matrix;
    this.state.position = [x, y];
    if (this.#path?.recording) return this.#goOn([['L', x, y]], position, matrix);
    if (pen.brush) this.#extend([['M', ...position], ['L', x, y]], matrix);
  }

  // Lines, or Bézier curves where every three points are one. With `from`, they go on from there and move the position.
  polyline(points: readonly Pair[], curved = false, from?: Pair): void {
    const [first, ...rest] = from ? [from, ...points] : points;
    if (!first || !rest.length) return;
    const commands = curved ? curves(rest) : rest.map((point): PathCommand => ['L', ...point]);
    if (from) this.state.position = rest.at(-1)!;
    if (from && this.#path?.recording) this.#goOn(commands, from, this.matrix);
    else this.draw([['M', ...first], ...commands], false, true);
  }

  polygons(figures: readonly (readonly Pair[])[]): void {
    this.draw(figures.flatMap((points): PathCommand[] => (points.length > 1 ? [...points.map((point, i): PathCommand => [i ? 'L' : 'M', ...point]), ['Z']] : [])), true, true);
  }

  polylines(figures: readonly (readonly Pair[])[]): void {
    this.draw(figures.flatMap((points) => points.map((point, i): PathCommand => [i ? 'L' : 'M', ...point])), false, true);
  }

  // PolyDraw: points, each with what to do there.
  polyDraw(points: readonly Pair[], types: readonly number[]): void {
    const CLOSE = 1, LINE = 2, CURVE = 4, MOVE = 6;
    const path: PathCommand[] = [['M', ...this.state.position]];
    for (let i = 0; i < points.length; i++) {
      const type = types[i]! & ~CLOSE, last = type === CURVE ? i + 2 : i;
      if (last >= points.length) break;
      if (type === MOVE) path.push(['M', ...points[i]!]);
      else if (type === LINE) path.push(['L', ...points[i]!]);
      else if (type === CURVE) path.push(...curves(points.slice(i, i + 3)));
      i = last;
      this.state.position = points[i]!;
      if (types[i]! & CLOSE) path.push(['Z']);
    }
    this.draw(path, false, true);
  }

  rectangle(left: number, top: number, right: number, bottom: number): void {
    this.draw(box(left, top, right, bottom), true, true);
  }

  roundRect(left: number, top: number, right: number, bottom: number, width: number, height: number): void {
    this.draw(roundRectPath(left, top, right, bottom, width / 2, height / 2), true, true);
  }

  ellipse(left: number, top: number, right: number, bottom: number): void {
    this.draw(ellipsePath(ellipseIn(left, top, right, bottom)), true, true);
  }

  // The part of an ellipse between the lines from its middle to two points: open, closed by a line, or a slice of pie.
  // 'to' is one that a line from the position leads to.
  arc(kind: 'arc' | 'chord' | 'pie' | 'to', [left, top, right, bottom]: readonly number[], start: Pair, end: Pair): void {
    const ellipse = ellipseIn(left!, top!, right!, bottom!);
    const matrix = this.matrix, mirrored = matrix[0] * matrix[3] - matrix[1] * matrix[2] < 0;
    const from = angleTo(ellipse, ...start), clockwise = this.state.clockwise !== mirrored;
    let sweep = angleTo(ellipse, ...end) - from;
    if (clockwise) while (sweep <= 0) sweep += 360;
    else while (sweep >= 0) sweep -= 360;
    const path = arcPath(ellipse, from, sweep);
    if (kind === 'to') return this.#arcTo(path);
    this.draw(kind === 'arc' ? path : kind === 'chord' ? [...path, ['Z']] : [...path, ['L', ellipse.x, ellipse.y], ['Z']], kind !== 'arc', true);
  }

  // Angles are counterclockwise from the right, in logical space.
  angleArc(x: number, y: number, radius: number, start: number, sweep: number): void {
    this.#arcTo(arcPath({ x, y, rx: radius, ry: radius }, -start, -sweep));
  }

  #arcTo(path: PathCommand[]): void {
    const { position } = this.state, commands = lineFirst(path);
    this.state.position = path.at(-1)!.slice(-2) as unknown as Pair;
    if (this.#path?.recording) this.#goOn(commands, position, this.matrix);
    else this.draw([['M', ...position], ...commands], false, true);
  }

  pixel(x: number, y: number, color: Rgba): void {
    const fill = this.#pixelFill?.color === color.join() ? this.#pixelFill.look : { fill: solid(color) };
    this.#pixelFill = { color: color.join(), look: fill };
    this.target.recorder.extend(transformPath(box(x, y, x + 1, y + 1), this.matrix), fill, this.clip);
  }
  #pixelFill?: { readonly color: string; readonly look: { readonly fill: Paint } };

  draw(path: PathData, filled: boolean, outlined: boolean): void {
    const commands = transformPath(path, this.matrix);
    if (this.#path?.recording) {
      this.#path.commands.push(...commands);
      this.#joined = false;
    } else this.#paint(commands, filled ? this.fill() : undefined, outlined ? this.#stroke()?.stroke : undefined);
  }

  #paint(path: PathData, fill?: Paint, stroke?: Stroke): void {
    if (path.length && (fill || stroke)) this.target.recorder.add({ type: 'path', path, ...(fill && { fill, rule: this.state.rule }), ...(stroke && { stroke }) }, this.clip);
  }

  // Adds to the path what goes on from the position.
  #goOn(commands: readonly PathCommand[], from: Pair, matrix: Matrix): void {
    this.#path!.commands.push(...transformPath(this.#joined ? commands : [['M', ...from], ...commands], matrix));
    this.#joined = true;
  }

  #extend(path: PathData, matrix: Matrix): void {
    this.target.recorder.extend(transformPath(path, matrix), this.#stroke()!, this.clip);
  }

  // ---- paths ----

  beginPath(): void {
    this.#path = { recording: true, commands: [], texts: [] };
    this.#joined = false;
  }

  endPath(): void {
    if (this.#path) this.#path.recording = false;
  }

  abandonPath(): void {
    this.#path = undefined;
  }

  closeFigure(): void {
    const commands = this.#path?.commands;
    if (commands?.length && commands.at(-1)![0] !== 'Z') commands.push(['Z']);
    this.#joined = false;
  }

  // Turns the path into the outline of the line that the pen would draw along it.
  widenPath(): void {
    if (this.#path) this.#path.widened = this.#stroke()?.stroke;
  }

  paintPath(filled: boolean, outlined: boolean): void {
    const path = this.#path;
    this.#path = undefined;
    if (!path) return;
    const fill = filled ? this.fill() : undefined, stroke = outlined ? this.#stroke()?.stroke : undefined;
    if (path.widened) this.#paint(path.commands, undefined, fill && { ...path.widened, paint: fill });
    else this.#paint(path.commands, fill, stroke);
    if (fill || stroke) for (const draw of path.texts) draw({ fill, stroke });
  }

  // ---- how things are painted ----

  fill(brush: Brush = this.state.brush): Paint | undefined {
    const { mixMode, opaque, backColor, brushOrigin } = this.state;
    const paint = brushPaint(brush, opaque ? backColor : undefined, transformPoint(this.target.device, ...brushOrigin), (picture) => this.target.recorder.keep(picture));
    return this.#mixed(paint, mixMode);
  }

  #mixed(paint: Paint | undefined, mixMode: number): Paint | undefined {
    if (mixMode === COPY_PEN || paint?.type !== 'solid') return paint;
    const color = mixedColor(mixMode, paint.color);
    return color[3] ? solid(color) : undefined;
  }

  // The same object as long as nothing changes, by which the recorder knows lines that belong together.
  #stroke(): { readonly stroke: Stroke } | undefined {
    const { pen, mixMode, miterLimit } = this.state;
    const [a, b, c, d] = this.matrix, scale = Math.sqrt(Math.abs(a * d - b * c));
    const known = this.#look;
    if (known && known.pen === pen && known.mixMode === mixMode && known.scale === scale) return known.look;
    const paint = pen.brush && this.#mixed(this.fill(pen.brush), mixMode);
    if (!paint) return undefined;
    const width = pen.width * scale, unit = width || PIXEL;
    const look = { stroke: { paint, width, cap: pen.cap, join: pen.join, miterLimit, ...(pen.dash && { dash: pen.dash.map((length) => length * unit) }) } };
    this.#look = { pen, mixMode, scale, look };
    return look;
  }

  // ---- text ----

  text(x: number, y: number, text: string, { advances, rect, opaque, clipped, advanced }: GdiText = {}): void {
    const { state, matrix } = this, { recorder, fonts } = this.target;
    const { font, textAlign } = state;
    if (rect && opaque) this.#paint(transformPath(box(...rect), matrix), solid(state.backColor));
    if (!text) return;
    if (textAlign & UPDATE_POSITION) [x, y] = state.position;

    // Along the line and up from it, in points for a logical unit.
    const upright = multiply(unmirrored(matrix, !advanced), rotation(-font.angle));
    const across = Math.hypot(upright[0], upright[1]) || 1, down = Math.hypot(upright[2], upright[3]) || 1;
    const size = fontSize(fonts, font), scale = (fontScale(fonts, font, size) * across) / down;
    const line: TextLine = {
      text,
      font: { family: font.family, size: size * down, ...(font.bold && { bold: true }), ...(font.italic && { italic: true }) },
      fill: solid(state.textColor),
      underline: font.underline,
      strike: font.strike,
      advances: advances?.map((advance) => advance * across) ?? (state.wordSpacing ? this.#justified(text, size, scale * down, across) : undefined),
      scale: Math.abs(scale - 1) < 0.01 ? 1 : scale,
      spacing: state.letterSpacing * across,
    };
    const width = lineWidth(fonts, line), { ascent, descent } = fonts.metrics(line.font);
    const horizontal = textAlign & CENTER, vertical = textAlign & BASELINE;
    const left = horizontal === CENTER ? -width / 2 : horizontal === RIGHT ? -width : 0;
    const base = vertical === BASELINE ? 0 : vertical === BOTTOM ? -descent : ascent;
    if (textAlign & UPDATE_POSITION && horizontal !== CENTER) {
      const [cos, sin] = rotation(-font.angle), moved = (horizontal === RIGHT ? -width : width) / across;
      state.position = [x + moved * cos, y + moved * sin];
    }

    const clip = rect && clipped ? intersect(this.clip, this.regionPath([rect], matrix)) : this.clip;
    const at = transformPoint(matrix, x, y);
    const frame: Matrix = [upright[0] / across, upright[1] / across, upright[2] / down, upright[3] / down, ...at];
    const straight = Math.abs(frame[1]) < 1e-6 && frame[0] > 0 && Math.abs(frame[2]) < 1e-6;
    const draw = (look: Partial<TextLine> & Pick<PathItem, 'stroke'>): void => {
      const items = textItems(fonts, { ...line, ...look }, straight ? at[0] + left : left, straight ? at[1] + base : base);
      if (straight) for (const item of items) recorder.add(item, clip);
      else if (items.length) recorder.add({ type: 'group', transform: frame, items }, clip);
    };
    if (this.#path?.recording) return void this.#path.texts.push(draw);
    if (state.opaque && !(rect && opaque)) {
      const behind = rectPath({ x: left, y: base - ascent, width, height: ascent + descent });
      recorder.add({ type: 'path', path: transformPath(behind, frame), fill: solid(state.backColor) }, clip);
    }
    draw({});
  }

  // Advances for text whose spaces are widened, as SetTextJustification asks for.
  #justified(text: string, size: number, scale: number, across: number): number[] {
    const { font, letterSpacing, wordSpacing } = this.state, { family, bold, italic } = font;
    return Array.from(text).flatMap((character) => {
      const extra = letterSpacing + (character === ' ' ? wordSpacing : 0);
      const advance = this.target.fonts.width(character, { family, size, bold, italic }) * scale + extra * across;
      return character.length > 1 ? [advance, 0] : [advance];
    });
  }

  // ---- regions, whose rectangles are in logical units here ----

  // All of it, or with `frame` as much along its edges.
  paintRegion(rects: readonly (readonly number[])[], fill: Paint, frame?: Pair): void {
    const { path } = this.regionPath(rects, this.matrix);
    const inner = frame ? rects.map(([left, top, right, bottom]) => [left! + frame[0], top! + frame[1], right! - frame[0], bottom! - frame[1]]) : [];
    if (path.length) this.target.recorder.add({ type: 'path', path: [...path, ...this.regionPath(inner, this.matrix).path], fill, rule: 'evenodd' }, this.clip);
  }

  invertRegion(rects: readonly (readonly number[])[]): void {
    const INVERT = 0x55;
    for (const [left, top, right, bottom] of rects) this.blit([left!, top!, right! - left!, bottom! - top!], INVERT);
  }

  // ---- pictures ----

  // A picture, or only the brush, onto a rectangle, combined with what is there as the raster operation says.
  blit([x, y, width, height]: readonly number[], rop: number, source?: Raster | Media): void {
    const place = multiply(this.matrix, [width!, 0, 0, height!, x!, y!]);
    this.blitOnto(place, rop, source);
  }

  // `place` puts the unit square where the picture goes, in points.
  blitOnto(place: Matrix, rop: number, source?: Raster | Media): void {
    const { recorder } = this.target, { brush } = this.state;
    if (source && ('type' in source || rop === COPY)) return 'type' in source ? recorder.image(source, place, this.clip) : recorder.copy(source, place, this.clip);
    if (rop === PATTERN_COPY && !('color' in brush && !('hatch' in brush))) {
      const { mixMode } = this.state;
      this.state.mixMode = COPY_PEN;
      this.#paint(transformPath(box(0, 0, 1, 1), place), this.fill());
      this.state.mixMode = mixMode;
      return;
    }
    const [red, green, blue] = 'color' in brush && brush.color ? brush.color : [128, 128, 128];
    recorder.blit(rasterOperation(rop, red | (green << 8) | (blue << 16), source), place, this.clip);
  }
}

// ---- helpers ----

export const box = (left: number, top: number, right: number, bottom: number): PathData =>
  [['M', left, top], ['L', right, top], ['L', right, bottom], ['L', left, bottom], ['Z']];

function curves(points: readonly Pair[]): PathCommand[] {
  const commands: PathCommand[] = [];
  for (let i = 0; i + 2 < points.length; i += 3) commands.push(['C', ...points[i]!, ...points[i + 1]!, ...points[i + 2]!]);
  return commands;
}

// What turns and stretches text. Mirrored text is not meant: axes that count upwards are what makes a matrix mirror.
function unmirrored([a, b, c, d]: Matrix, level: boolean): Matrix {
  const mirrored = a * d - b * c < 0;
  if ((level || mirrored) && Math.abs(b) + Math.abs(c) < 1e-9) return [Math.abs(a), 0, 0, Math.abs(d), 0, 0];
  return mirrored ? [a, b, -c, -d, 0, 0] : [a, b, c, d, 0, 0];
}
