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
import { pathBounds } from '../paint/bounds.ts';
import { textOutlines } from '../drawing/paint/glyphs.ts';
import { angleTo, arcPath, ellipseIn, ellipsePath, lineFirst, roundRectPath } from './arcs.ts';
import { append, covers, EVERYTHING, exclude, intersect, intersectAll, NOTHING, remainder, symmetricDifference, transformClip, transformPath, union, type Clip, type ClipPath } from './clip.ts';
import { BLACK_PEN, brushPaint, fontScale, fontSize, PIXEL, SYSTEM_FONT, WHITE_BRUSH, type Brush, type LogFont, type Palette, type Pen, type Tool } from './gdi-tools.ts';
import { levels, lineWidth, placeText, shownText, type TextLine } from './metafile-text.ts';
import { createRaster, type Raster } from './raster.ts';
import type { Recorder } from './recorder.ts';
import { COPY, mixedColor, PATTERN_COPY, rasterOperation } from './rop.ts';

export type Pair = readonly [x: number, y: number];

// How logical units become device units (MM_…). Those with a size of their own count upwards.
export const TEXT = 1, ISOTROPIC = 7, ANISOTROPIC = 8;
const MILLIMETERS: Readonly<Record<number, number>> = { 2: 0.1, 3: 0.01, 4: 0.254, 5: 0.0254, 6: 25.4 / 1440 };

// Ways to combine a clip with a new one (RGN_…).
const AND = 1, OR = 2, XOR = 3, DIFFERENCE = 4;

const XOR_PEN = 7, MASK_PEN = 9, NO_PEN = 11, COPY_PEN = 13; // R2_…: how colors mix with what is there. The last one covers it
const UPDATE_POSITION = 1, RIGHT = 2, CENTER = 6, BOTTOM = 8, BASELINE = 24, RTL_READING = 256; // TA_…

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
  readonly screen: Pair;                   // the size of the device
  readonly width: number;                  // of the picture, in points
  readonly height: number;
  readonly depth: number;                  // how many pictures this one is inside of
  readonly thinnest?: number;              // of the lines with a width of their own, in points: a pixel, unless this says otherwise
}

export interface GdiText {
  readonly advances?: readonly number[];   // logical, for every UTF-16 unit
  readonly rises?: readonly number[];      // how much higher the next one is
  readonly rect?: readonly [number, number, number, number];
  readonly opaque?: boolean;               // fill the rectangle
  readonly clipped?: boolean;              // and stay in it
  readonly rtl?: boolean;                  // read from right to left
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
  // The path between BeginPath and what is done with it. Text in it stays text for as long as that will do.
  #path?: { recording: boolean; commands: PathCommand[]; readonly texts: ((look: Pick<PathItem, 'fill' | 'stroke'>) => readonly Item[])[]; widened?: Stroke };
  #joined = false;                         // whether a line to somewhere goes on with the path's last figure
  #tint?: { readonly from: Raster; readonly textColor: Rgba; readonly backColor: Rgba; readonly to: Raster };
  #look?: { readonly pen: Pen; readonly scale: number; readonly miterLimit: number; readonly look: { readonly stroke: Stroke } };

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

  // What the extents are until the file says something else.
  setMapMode(mode: number): void {
    const { state, target: { screen, perMillimeter: [across, down] } } = this, millimeters = MILLIMETERS[mode];
    if (mode === state.mapMode) return;
    state.mapMode = mode;
    if (mode === TEXT) state.viewportExtent = state.windowExtent = [1, 1];
    else if (millimeters) {
      state.windowExtent = [1, 1];
      state.viewportExtent = [millimeters * across, -millimeters * down];
    } else if (mode === ISOTROPIC) {
      state.windowExtent = [(10 * screen[0]) / across, (10 * screen[1]) / down];
      state.viewportExtent = [screen[0], -screen[1]];
    }
  }

  // Logical units to points.
  get matrix(): Matrix {
    const { device } = this.target;
    const { mapMode, windowOrigin, windowExtent, viewportOrigin, viewportExtent, world } = this.state;
    let across = viewportExtent[0] / (windowExtent[0] || 1), down = viewportExtent[1] / (windowExtent[1] || 1);
    if (mapMode === ISOTROPIC) {
      const scale = Math.min(Math.abs(across), Math.abs(down));
      across = scale * Math.sign(across);
      down = scale * Math.sign(down);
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
    if (mode === OR || mode === XOR || mode === DIFFERENCE) this.target.recorder.spendPath(commandsIn([...clip, added]));
    this.state.clip = mode === AND ? intersect(clip, added) : mode === OR ? union(clip, added) : mode === XOR ? symmetricDifference(clip, added)
      : mode === DIFFERENCE ? exclude(clip, added) : added.path.length ? [added] : NOTHING;
  }

  // Regions are rectangles in device units.
  regionPath(rects: readonly (readonly number[])[], matrix = this.target.device): ClipPath {
    this.target.recorder.spendPath(rects.length * 5);
    return { path: rects.flatMap(([left, top, right, bottom]) => transformPath(box(left!, top!, right!, bottom!), matrix)), rule: 'nonzero' };
  }

  clipRect(left: number, top: number, right: number, bottom: number, without: boolean): void {
    this.combineClip(without ? DIFFERENCE : AND, this.regionPath([[left, top, right, bottom]], this.matrix));
  }

  moveClip(x: number, y: number): void {
    const [a, b, c, d] = this.matrix;
    this.target.recorder.spendPath(commandsIn(this.state.clip));
    this.state.clip = transformClip(this.state.clip, translation(a * x + c * y, b * x + d * y));
  }

  clipToPath(mode: number): void {
    const path = this.#path, { recorder, fonts } = this.target;
    this.#path = undefined;
    if (!path) return;
    const letters = path.texts.flatMap((text) => textOutlines(text({ fill: solid(this.state.textColor) }), fonts)).flat();
    recorder.spendPath(letters.length);
    // Fonts that do not come from files have no outlines to give. Then it is better to show too much than nothing.
    if (path.commands.length || letters.length || !path.texts.length) this.combineClip(mode, { path: [...path.commands, ...letters], rule: this.state.rule });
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
      append(this.#path.commands, commands);
      this.#joined = false;
    } else this.#paint(commands, filled ? this.fill() : undefined, outlined ? this.#stroke()?.stroke : undefined);
  }

  #paint(path: PathData, fill?: Paint, stroke?: Stroke): void {
    if (!path.length || !(fill || stroke)) return;
    const { recorder } = this.target, { rule, mixMode } = this.state;
    const item: PathItem = { type: 'path', path, ...(fill && { fill, rule }), ...(stroke && { stroke }) };
    if (mixMode === COPY_PEN) return recorder.add(item, this.clip);
    const shown = { ...item, ...(fill && { fill: mixed(fill, mixMode) }), ...(stroke && { stroke: { ...stroke, paint: mixed(stroke.paint, mixMode) } }) };
    if (mixMode === XOR_PEN) recorder.invert(item, shown, this.clip);
    else if (mixMode !== NO_PEN) recorder.add(shown, this.clip);
  }

  // Adds to the path what goes on from the position.
  #goOn(commands: readonly PathCommand[], from: Pair, matrix: Matrix): void {
    append(this.#path!.commands, transformPath(this.#joined ? commands : [['M', ...from], ...commands], matrix));
    this.#joined = true;
  }

  #extend(path: PathData, matrix: Matrix): void {
    const commands = transformPath(path, matrix), look = this.#stroke();
    if (this.state.mixMode !== COPY_PEN) this.#paint(commands, undefined, look?.stroke);
    else if (look) this.target.recorder.extend(commands, look, this.clip);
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
    if (fill || stroke) for (const text of path.texts) for (const item of text({ fill, stroke })) this.target.recorder.add(item, this.clip);
  }

  // ---- how things are painted ----

  fill(brush: Brush = this.state.brush): Paint | undefined {
    const { opaque, backColor, brushOrigin, mixMode } = this.state;
    // A pattern of black dots that leaves the rest alone is how shapes were made transparent.
    if ('pattern' in brush && brush.mono && 'width' in brush.pattern) brush = { ...brush, pattern: this.tinted(brush.pattern) };
    if (mixMode === MASK_PEN && 'pattern' in brush && 'width' in brush.pattern) {
      this.target.recorder.spend(brush.pattern.width * brush.pattern.height);
      return solid([0, 0, 0, darkness(brush.pattern)]);
    }
    return brushPaint(brush, opaque ? backColor : undefined, transformPoint(this.target.device, ...brushOrigin), (picture) => this.target.recorder.keep(picture));
  }

  // With the text's color instead of black, and the background's instead of white.
  tinted(raster: Raster): Raster {
    const { textColor, backColor } = this.state, last = this.#tint;
    if (last && last.from === raster && last.textColor === textColor && last.backColor === backColor) return last.to;
    this.target.recorder.spend(raster.width * raster.height);
    const to = createRaster(raster.width, raster.height);
    for (let at = 0; at < raster.data.length; at += 4) to.data.set([...(raster.data[at] ? backColor : textColor).slice(0, 3), 255], at);
    this.#tint = { from: raster, textColor, backColor, to };
    return to;
  }

  // The same object as long as nothing changes, by which the recorder knows lines that belong together.
  #stroke(): { readonly stroke: Stroke } | undefined {
    const { pen, miterLimit } = this.state;
    const [a, b, c, d] = this.matrix, scale = Math.sqrt(Math.abs(a * d - b * c));
    const known = this.#look;
    if (known && known.pen === pen && known.scale === scale && known.miterLimit === miterLimit) return known.look;
    const paint = pen.brush && this.fill(pen.brush);
    if (!paint) return undefined;
    // What is thinner than a pixel is one wide, whatever the size it is shown at.
    const { device: [across, , , down], thinnest = 0.99 * Math.sqrt(Math.abs(across * down)) } = this.target;
    const width = pen.width * scale < thinnest ? 0 : pen.width * scale, unit = width || PIXEL;
    const look = { stroke: { paint, width, cap: pen.cap, join: pen.join, miterLimit, ...(pen.dash && { dash: pen.dash.map((length) => length * unit) }) } };
    this.#look = { pen, scale, miterLimit, look };
    return look;
  }

  // ---- text ----

  text(x: number, y: number, text: string, { advances, rises, rect, opaque, clipped, rtl, advanced }: GdiText = {}): void {
    const { state, matrix } = this, { recorder, fonts } = this.target;
    const { font, textAlign } = state;
    const behind = rect && opaque && rect[0] !== rect[2] && rect[1] !== rect[3] ? transformPath(box(...rect), matrix) : undefined;
    if (behind) recorder.add({ type: 'path', path: behind, fill: solid(state.backColor) }, this.clip);
    if (!text) return;
    if (textAlign & UPDATE_POSITION) [x, y] = state.position;

    // All in logical units along the line and down from it; the frame takes them to points.
    const pixel = font.pixels ? PIXEL / (Math.hypot(matrix[2], matrix[3]) || 1) : 1;
    const size = fontSize(fonts, font) * pixel, scale = fontScale(fonts, font, size);
    const line = shownText(fonts, {
      text,
      font: { family: font.family, size, ...(font.bold && { bold: true }), ...(font.italic && { italic: true }) },
      fill: solid(state.textColor),
      underline: font.underline,
      strike: font.strike,
      rtl: rtl || (textAlign & RTL_READING) !== 0,
      advances: advances ?? (state.wordSpacing ? this.#justified(text, size, scale) : undefined),
      scale,
      spacing: state.letterSpacing,
    });
    const width = lineWidth(fonts, line), { ascent, descent } = fonts.metrics(line.font);
    const horizontal = textAlign & CENTER, vertical = textAlign & BASELINE;
    const left = horizontal === CENTER ? -width / 2 : horizontal === RIGHT ? -width : 0;
    const base = vertical === BASELINE ? 0 : vertical === BOTTOM ? -descent : ascent;
    if (textAlign & UPDATE_POSITION && horizontal !== CENTER) {
      const moved = horizontal === RIGHT ? -width : width, risen = (rises ?? []).reduce((sum, rise) => sum + rise, 0);
      const [across, down] = transformPoint(rotation(-font.angle), moved, matrix[3] < 0 ? risen : -risen);
      state.position = [x + across, y + down];
    }

    const frame = multiply(translation(...transformPoint(matrix, x, y)), turnedText(matrix, font.angle, !advanced));
    const items = (look: Partial<TextLine> = {}): Item[] => [...levels({ ...line, ...look }, rises)].flatMap(({ line: part, x, up }) => placeText(fonts, part, frame, left + x, base - up));
    if (this.#path?.recording) return void this.#path.texts.push(items);
    const clip = rect && clipped ? intersect(this.clip, this.regionPath([rect], matrix)) : this.clip;
    if (state.opaque) {
      const cell = transformPath(box(left, base - ascent, left + width, base + descent), frame);
      if (!behind || !covers(pathBounds(behind), pathBounds(cell))) recorder.add({ type: 'path', path: cell, fill: solid(state.backColor) }, clip);
    }
    for (const item of items()) recorder.add(item, clip);
  }

  // Advances for text whose spaces are widened, as SetTextJustification asks for.
  #justified(text: string, size: number, scale: number): number[] {
    const { font, letterSpacing, wordSpacing } = this.state, { family, bold, italic } = font;
    return Array.from(text).flatMap((character) => {
      const extra = letterSpacing + (character === ' ' ? wordSpacing : 0);
      const advance = this.target.fonts.width(character, { family, size, bold, italic }) * scale + extra;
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
    this.target.recorder.spendPath(rects.length * 20);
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

const commandsIn = (clip: Clip): number => clip.reduce((sum, { path }) => sum + path.length, 0);
const darkness = ({ data }: Raster): number => data.reduce((sum, value, i) => sum + (i % 4 < 3 ? 255 - value : 0), 0) / ((data.length / 4) * 3 * 255);
const mixed = (paint: Paint, mode: number): Paint => (paint.type === 'solid' ? solid(mixedColor(mode, paint.color)) : paint);

export const box = (left: number, top: number, right: number, bottom: number): PathData =>
  [['M', left, top], ['L', right, top], ['L', right, bottom], ['L', left, bottom], ['Z']];

function curves(points: readonly Pair[]): PathCommand[] {
  const commands: PathCommand[] = [];
  for (let i = 0; i + 2 < points.length; i += 3) commands.push(['C', ...points[i]!, ...points[i + 1]!, ...points[i + 2]!]);
  return commands;
}

// What turns and stretches text. Mirrored text is not meant: axes that count upwards are what makes a matrix mirror. The
// letters stay as they are then, but the angle of the line, which is one between the axes, goes the other way.
function turnedText([a, b, c, d]: Matrix, angle: number, level: boolean): Matrix {
  const mirrored = a * d - b * c < 0;
  if ((level || mirrored) && Math.abs(b) + Math.abs(c) < 1e-9) return multiply([Math.abs(a), 0, 0, Math.abs(d), 0, 0], rotation(d < 0 ? angle : -angle));
  return mirrored ? multiply([a, b, -c, -d, 0, 0], rotation(angle)) : multiply([a, b, c, d, 0, 0], rotation(-angle));
}
