// Shapes, pictures, groups, charts and tables, which are the same in Pages, Numbers and Keynote. docs/checklist/iwork.md says which field is
// what. Whoever is asked for one of the types that are not known here gets nothing, and the file is said to have it.
import type { CustomGeometry, Drawing, Effects, Fill, Frame, Geometry, GeometryCommand, Group, Line, Picture, Shape, TextBody } from '../drawing/model.ts';
import { DamagedError } from '../error.ts';
import { CHART, chartOf, type ChartPlaces } from './chart.ts';
import type { Message } from './message.ts';
import type { Reading } from './reading.ts';
import { storyText } from './shape-text.ts';
import { STORAGE } from './story.ts';
import { effectsOf, endOf, fillOf, lineOf, NO_LOOK, type Look } from './style.ts';
import { TABLE_INFO } from './table.ts';
import { tableFrameOf } from './table-drawing.ts';

export const SHAPE = 2011, PLACEHOLDER = 7, IMAGE = 3005, MASK = 3006, MOVIE = 3007, GROUP = 3008;
const DEEPEST = 60;

export interface DrawingOptions {
  readonly places?: (chart: Message) => ChartPlaces | undefined; // where the values of a chart are from
  readonly withoutText?: boolean;
}

export function drawingOf(reading: Reading, id: number | undefined, options: DrawingOptions = {}, depth = 0): Drawing | undefined {
  const object = id === undefined ? undefined : reading.file.objects.get(id);
  if (!object) return undefined;
  if (depth > DEEPEST) throw new DamagedError('Groups lie in each other too deeply');
  const { type, message } = object;
  if (type === SHAPE) return shapeOf(reading, message, options);
  if (type === PLACEHOLDER && reading.isPresentation) { const inner = message.message(1); return inner && shapeOf(reading, inner, options); }
  if (type === IMAGE) return pictureOf(reading, message);
  if (type === MOVIE) return movieOf(reading, message);
  if (type === GROUP) return groupOf(reading, message, options, depth);
  if (type === TABLE_INFO) return tableFrameOf(reading, message, baseOf(reading, message.message(1)));
  if (type === CHART) {
    const chart = chartOf(reading.file, message, reading.isPresentation, options.places?.(message), reading.pictureOf);
    return chart && { ...baseOf(reading, message.message(1)), type: 'chart', chart };
  }
  reading.missing.add('Some drawings');
  return undefined;
}

// ---- what all drawings have ----

export interface Base { readonly id: string; readonly frame: Frame; readonly title?: string; readonly description?: string; readonly link?: { readonly url: string }; readonly locks?: readonly string[] }

export function frameOf(drawable: Message | undefined): Frame {
  const geometry = drawable?.message(1), at = geometry?.message(1), size = geometry?.message(2), angle = geometry?.float(4) ?? 0, turned = Math.round((((-angle % 360) + 360) % 360) * 100) / 100;
  return { x: at?.float(1) ?? 0, y: at?.float(2) ?? 0, width: Math.max(0, size?.float(1) ?? 0), height: Math.max(0, size?.float(2) ?? 0), ...(turned && { rotation: turned }) };
}

export function baseOf(reading: Reading, drawable: Message | undefined): Base {
  const [description, title, url] = [drawable?.text(8), drawable?.text(10), drawable?.text(4)], isTitle = title && !/[\0-\x1f\ufffd]/.test(title);
  return {
    id: reading.nextId(), frame: frameOf(drawable), ...(description && { description }), ...(isTitle && { title }), ...(url && /^[a-z][a-z\d+.-]*:/i.test(url) && { link: { url } }),
    ...(drawable?.flag(5) && { locks: ['move', 'resize'] }),
  };
}

// Opacity is of all that is drawn. Here it is of each color.
const faded = <T extends Fill | undefined>(fill: T, opacity: number): T => {
  if (!fill || opacity >= 1) return fill;
  const weaker = <C extends { readonly changes?: readonly (readonly [string, number])[] }>(color: C): C => ({ ...color, changes: [...(color.changes ?? []), ['alphaMod', opacity]] });
  if (fill.type === 'solid') return { ...fill, color: weaker(fill.color) };
  if (fill.type === 'gradient') return { ...fill, stops: fill.stops.map((stop) => ({ ...stop, color: weaker(stop.color) })) };
  return fill.type === 'image' ? { ...fill, opacity: (fill.opacity ?? 1) * opacity } : fill;
};

function lineLook(stroke: Message | undefined, opacity: number): Line | undefined {
  const line = lineOf(stroke);
  return line?.fill ? { ...line, fill: faded(line.fill, opacity) } : line;
}

// ---- shapes ----

function shapeOf(reading: Reading, message: Message, { withoutText }: DrawingOptions): Shape | undefined {
  const shape = message.message(1);
  if (!shape) return undefined;
  const { styles, file } = reading, base = baseOf(reading, shape.message(1)), style = shape.reference(2), look = styles.look(style, 1, 11), inside = styles.look(style, 11), opacity = look.float(3) ?? 1;
  const storage = file.get(message.reference(2), STORAGE) ?? file.get(message.reference(4), STORAGE), text = storage && !withoutText ? storyText(reading, storage, inside.message(10)?.number(1)) : undefined;
  const line = lineLook(look.message(2), opacity), head = endOf(look.message(6)), tail = endOf(look.message(7)), effects = effectsOf(look.message(4), look.message(5)), path = shape.message(3), outline = outlineOf(path, base.frame);
  const isFilled = outline.isClosed, fill = isFilled ? faded(fillOf(look.message(1), reading.pictureOf), opacity) : undefined;
  return {
    ...base, type: 'shape', frame: { ...base.frame, ...(path?.flag(1) && { flipH: true }), ...(path?.flag(2) && { flipV: true }) }, geometry: outline.geometry, fill: fill ?? { type: 'none' },
    line: line ? { ...line, ...(head && { head }), ...(tail && { tail }) } : { fill: { type: 'none' } }, ...(effects && { effects }),
    ...(message.flag(6) && { textBox: true }), ...(text && { text, body: bodyOf(inside, message.flag(6) ?? false, base.frame) }),
  };
}

const ANCHORS = ['top', 'center', 'bottom', 'justify'] as const;
export function bodyOf(look: Look, _isTextBox: boolean, { height }: Frame): TextBody {
  const padding = look.message(6), [left, top, right, bottom] = [1, 2, 3, 4].map((field) => padding?.float(field) ?? 0) as [number, number, number, number], anchor = ANCHORS[look.number(2) ?? 0] ?? 'top';
  const equal = look.message(4)?.message(1), columns = Math.min(16, equal?.number(1) ?? 1);
  return {
    insetLeft: left, insetRight: right, insetTop: Math.min(top, height / 2), insetBottom: Math.min(bottom, height / 2), anchor, wrap: true,
    ...(columns > 1 && { columns, columnGap: gapOf(equal?.float(2) ?? 0) }), ...(look.flag(1) ? { fit: { type: 'text', isOpen: true } } : {}),
  };
}
const gapOf = (gap: number): number => (gap < 1 ? gap * 360 : gap);

const MOVE = 1, LINE = 2, QUAD = 3, CUBIC = 4, CLOSE = 5, MOST_ELEMENTS = 200_000;
const RECTANGLE: Geometry = { preset: 'rect' };

// Every outline is there as a path. Those that are simple go by their name, for a person who wants to change them.
function outlineOf(source: Message | undefined, frame: Frame): { readonly geometry: Geometry; readonly isClosed: boolean } {
  const bezier = source?.message(5), size = bezier?.message(2), elements = bezier?.message(3)?.messages(1).slice(0, MOST_ELEMENTS) ?? [];
  if (!elements.length) return { geometry: RECTANGLE, isClosed: true };
  const [width, height] = [size?.float(1) || frame.width || 1, size?.float(2) || frame.height || 1], commands: GeometryCommand[] = [];
  for (const element of elements) {
    const type = element.number(1), points = element.messages(2).flatMap((point) => [point.float(1) ?? 0, point.float(2) ?? 0]), [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = points;
    if (type === MOVE) commands.push(['moveTo', a, b]);
    else if (type === LINE) commands.push(['lineTo', a, b]);
    else if (type === QUAD) commands.push(['quadTo', a, b, c, d]);
    else if (type === CUBIC) commands.push(['cubicTo', a, b, c, d, e, f]);
    else if (type === CLOSE) commands.push(['close']);
  }
  const isClosed = commands.some(([name]) => name === 'close') || meets(commands), preset = presetOf(commands, width, height);
  if (preset) return { geometry: { preset }, isClosed: preset !== 'line' };
  const custom: CustomGeometry = { paths: [{ width, height, commands, rule: 'evenodd' }] };
  return { geometry: { custom }, isClosed };
}

const endPoint = (command: GeometryCommand | undefined): readonly [number, number] | undefined => (command && command.length > 2 ? [Number(command.at(-2)), Number(command.at(-1))] : undefined);
function meets(commands: readonly GeometryCommand[]): boolean {
  const [from, to] = [endPoint(commands[0]), endPoint(commands.at(-1))];
  return commands.length > 2 && from !== undefined && to !== undefined && Math.hypot(from[0] - to[0], from[1] - to[1]) < 0.01;
}
function presetOf(commands: readonly GeometryCommand[], width: number, height: number): string | undefined {
  const points = commands.flatMap((command) => { const point = endPoint(command); return point ? [[point[0] / width, point[1] / height] as const] : []; }), drawn = commands.filter(([name]) => name !== 'moveTo' && name !== 'close');
  const near = (value: number, ...wanted: readonly number[]): boolean => wanted.some((each) => Math.abs(value - each) < 0.001), at = (name: string): boolean => drawn.every(([each]) => each === name);
  if (at('lineTo') && drawn.length === 1 && near(points[0]?.[0] ?? -1, 0) && near(points[0]?.[1] ?? -1, 0)) return 'line';
  if (at('lineTo') && (drawn.length === 3 || drawn.length === 4) && points.every(([x, y]) => near(x, 0, 1) && near(y, 0, 1)) && new Set(points.map(([x, y]) => `${Math.round(x)} ${Math.round(y)}`)).size === 4) return 'rect';
  if (at('cubicTo') && drawn.length === 4 && points.every(([x, y]) => (near(x, 0.5) && near(y, 0, 1)) || (near(y, 0.5) && near(x, 0, 1)))) return 'ellipse';
  return undefined;
}

// ---- pictures and films ----

function mediaLook(reading: Reading, style: number | undefined): { readonly line?: Line; readonly effects?: Effects; readonly opacity: number } {
  const look = style === undefined ? NO_LOOK : reading.styles.look(style, 11), opacity = look.float(2) ?? 1, line = lineLook(look.message(1), opacity), effects = effectsOf(look.message(3), look.message(4));
  return { opacity, ...(line && { line }), ...(effects && { effects }) };
}

// A mask says which part of a picture is seen: it lies where it is counted from the corner of the picture.
function pictureOf(reading: Reading, message: Message): Picture | Shape | undefined {
  const base = baseOf(reading, message.message(1)), { frame } = base, media = reading.pictureOf(message.reference(11)) ?? reading.pictureOf(message.reference(13)) ?? reading.pictureOf(message.reference(12));
  const mask = reading.file.get(message.reference(5), MASK), cut = mask && frameOf(mask.message(1)), { opacity, ...look } = mediaLook(reading, message.reference(3));
  if (media === undefined) { reading.missing.add('Pictures that are not in the file, or of a kind that cannot be shown'); return undefined; }
  const { geometry } = outlineOf(mask?.message(2), cut ?? frame), image = { type: 'image' as const, media, ...(opacity < 1 && { opacity }) };
  if (!cut || !(frame.width > 0 && frame.height > 0 && cut.width > 0 && cut.height > 0)) return { ...base, type: 'picture', image, ...look };
  const crop = { left: cut.x / frame.width, top: cut.y / frame.height, right: 1 - (cut.x + cut.width) / frame.width, bottom: 1 - (cut.y + cut.height) / frame.height };
  return {
    ...base, type: 'picture', frame: { ...frame, ...maskedPlace(frame, cut), width: cut.width, height: cut.height }, geometry,
    image: { ...image, ...(Object.values(crop).some((part) => Math.abs(part) > 0.0005) && { crop }) }, ...look,
  };
}
// Both are turned around the middle of the picture.
function maskedPlace({ x, y, width, height, rotation = 0 }: Frame, cut: Frame): { readonly x: number; readonly y: number } {
  const turn = (rotation * Math.PI) / 180, [dx, dy] = [cut.x + cut.width / 2 - width / 2, cut.y + cut.height / 2 - height / 2];
  const [middleX, middleY] = [x + width / 2 + dx * Math.cos(turn) - dy * Math.sin(turn), y + height / 2 + dx * Math.sin(turn) + dy * Math.cos(turn)];
  return { x: middleX - cut.width / 2, y: middleY - cut.height / 2 };
}

function movieOf(reading: Reading, message: Message): Picture | undefined {
  const poster = reading.pictureOf(message.reference(15)), film = reading.mediaOf(message.reference(14)), { opacity: _, ...look } = mediaLook(reading, message.reference(19)), isSound = film !== undefined && reading.media[film]!.type.startsWith('audio/');
  if (poster === undefined) { reading.missing.add('Films without a picture'); return undefined; }
  return { ...baseOf(reading, message.message(1)), type: 'picture', image: { type: 'image', media: poster }, ...look, ...(film !== undefined && { media: { kind: isSound ? 'audio' : 'video', media: film } }) };
}

function groupOf(reading: Reading, message: Message, options: DrawingOptions, depth: number): Group | undefined {
  const base = baseOf(reading, message.message(1)), { width, height } = base.frame;
  const children = message.references(2).flatMap((id) => drawingOf(reading, id, options, depth + 1) ?? []);
  return children.length ? { ...base, type: 'group', inner: { x: 0, y: 0, width, height }, children } : undefined;
}
