// Where the text of a cell goes: aligned, indented, shrunk to fit, turned, with letters one below the other. Text that is
// too wide goes on over empty neighbors, numbers never do.
import { type Item, type Matrix, type Rect, type Scene, translation } from '../../core/paint/scene.ts';
import { isRichText, type RichText } from '../../core/text/text.ts';
import { internFormat } from '../format.ts';
import type { Scalar } from '../model.ts';
import { type BlockOptions, type TextBlock, textBlock } from './block.ts';
import { wrappingRoom } from './in-pixels.ts';
import { charactersWidth, fittedLine, lineOf, type LineOptions, paintLine, readsRightToLeft, type TextLine } from './line.ts';
import { isSlanted, type Look, type Looks } from './look.ts';
import { iconSize } from './marks.ts';
import { PIXEL } from './sizes.ts';
import { paintStacked, stackedText } from './stacked.ts';
import type { CellView } from './view.ts';

export interface PlacedText extends Rect {  // what the text covers, before it is turned
  readonly transform?: Matrix;             // of turned text: the box is around it as it is seen
  readonly scene: Scene;
  readonly overflows: boolean;             // may go on over empty neighbors
  readonly content: Content;               // the text itself, whose lines count from x and y, or before `transform`
  readonly spread: number;                 // the room between its lines
}

type Side = 'left' | 'center' | 'right';

// The text of a cell without a place: a line, or a block of them.
export type Content =
  | { readonly line: TextLine; readonly look: Look; readonly width: number; readonly height: number }
  | { readonly block: TextBlock; readonly look: Look; readonly width: number; readonly height: number };

const isWord = (value: Scalar | undefined): value is string => typeof value === 'string';

// Which side `general` is: text begins where it is read from, numbers end on the right, TRUE and errors are in the middle.
// Slanted words are where they touch the lower edge, but words on their side are on the other one: so the pictures of Excel at
// `textRotation` in the standard (ECMA-376, 18.8.1).
export function sideOf({ value, look }: Pick<CellView, 'value' | 'look'>): Side {
  const { horizontal, rotation, rtl, format } = look;
  if (horizontal === 'left' || horizontal === 'right') return horizontal;
  if (horizontal === 'fill') return 'left';
  if (horizontal === 'justify') return (rtl ?? (isWord(value) && readsRightToLeft(value))) ? 'right' : 'left';
  if (horizontal !== 'general') return 'center';
  if (rotation === 'stacked') return 'center';
  if (rotation !== 0 && isWord(value)) return rotation === 90 || (rotation < 0 && rotation !== -90) ? 'right' : 'left';
  if (isWord(value)) return (rtl ?? readsRightToLeft(value)) ? 'right' : 'left';
  return typeof value !== 'number' ? 'center' : format.number === '@' ? 'left' : 'right'; // a number in the format of texts stands like one
}

type Spread = 'justify' | 'distributed';
const isSpread = (align: string): align is Spread => align === 'justify' || align === 'distributed';

// How the lines of level text are aligned.
const acrossText = (look: Look, side: Side): Side | Spread => (isSpread(look.horizontal) ? look.horizontal : side);

const richOf = ({ source }: CellView): RichText | undefined => (isRichText(source) ? source : undefined);
// Whether there are lines in a cell that is not wrapped.
const keepsBreaks = ({ value, source }: CellView, options: LineOptions): boolean =>
  options.keepsBreaks === true && (isRichText(source) ? source.blocks.length > 1 : isWord(value) && /[\r\n]/.test(value));
const joined = memoRich(({ blocks }) =>
  ({ blocks: [{ type: 'paragraph', props: {}, content: blocks.flatMap((block) => ('content' in block ? block.content : [])) }] }));

function memoRich(make: (text: RichText) => RichText): (text: RichText) => RichText {
  const known = new WeakMap<RichText, RichText>();
  return (text) => {
    if (text.blocks.length < 2) return text;
    let result = known.get(text);
    if (!result) known.set(text, (result = make(text)));
    return result;
  };
}

const blocks = new WeakMap<Look, Map<string | RichText, Map<string, TextBlock>>>();
const MOST_BLOCKS = 5000;

function blockOf(text: string | RichText, look: Look, looks: Looks, options: BlockOptions): TextBlock {
  let known = blocks.get(look);
  if (!known) blocks.set(look, (known = new Map()));
  if (known.size > MOST_BLOCKS) known.clear();
  let sizes = known.get(text);
  if (!sizes) known.set(text, (sizes = new Map()));
  const key = `${options.width}|${options.wrap}|${options.align}|${options.justifyLast}|${options.sounds ?? ''}`;
  let block = sizes.get(key);
  if (!block) sizes.set(key, (block = textBlock(text, look, looks, options)));
  return block;
}

// What the cell shows, as wide as it is, or broken into lines of a width. `room` is what a number has to fit into.
function contentOf(cell: CellView, look: Look, looks: Looks, align: Side | Spread, width: number, room: number, options: LineOptions): Content | undefined {
  const { value, sounds } = cell, rich = richOf(cell), above = sounds !== undefined && { sounds };
  if (value === undefined || value === '') return undefined;
  const keeps = !look.wrap && keepsBreaks(cell, options);
  if (isWord(value) && (look.wrap || rich || keeps || above)) {
    const shown = rich ? undefined : lineOf(value, look, looks, options), text = rich ?? shown!.shown.text;
    const more = { ...(shown?.paint && { paint: shown.paint }), ...above };
    const most = width + (look.room.longer ?? 0);
    if (look.wrap && (rich || above || shown!.width > most || /[\r\n]/.test(text as string) || align === 'distributed')) {
      const justifyLast = align === 'distributed' || (align === 'justify' && look.format.align?.justifyLastLine === true);
      const block = blockOf(text, look, looks, { width: Math.max(most, 1), align, ...(justifyLast && { justifyLast }), ...more });
      return { block, look, width: look.rotation === 0 || align !== 'left' ? most : block.width, height: block.height };
    }
    if (keeps) {
      const natural = blockOf(text, look, looks, more);
      const block = align === 'left' ? natural : blockOf(text, look, looks, { width: natural.width, wrap: false, align, ...more });
      return { block, look, width: natural.width, height: block.height };
    }
    if (rich || above) {
      const block = blockOf(rich ? joined(rich) : text, look, looks, more);
      return { block, look, width: block.width, height: block.height };
    }
  }
  const line = look.rotation === 0 && !look.shrink ? fittedLine(value, look, looks, room, options) : lineOf(value, look, looks, options);
  return { line, look, width: line.width, height: look.line.height };
}

const smaller = (look: Look, looks: Looks, scale: number): Look => {
  const size = Math.max(1, Math.floor(look.text.size * scale * 4) / 4);
  return looks.of(internFormat({ ...look.format, font: { ...look.format.font, size } }));
};

function draw(content: Content, looks: Looks, x: number, y: number, room: number, spread = 0): Scene {
  if ('block' in content) {
    return content.block.lines.flatMap(({ scene }, i): Item[] => (scene.length ? [{ type: 'group', items: scene, transform: translation(x, y + i * spread) }] : []));
  }
  const { line, look } = content;
  const spans = look.format.font?.accounting && look.text.underline ? [x, x + Math.max(room, line.width)] as const : undefined;
  return paintLine(line, look, looks.fonts, x, y + look.line.ascent, line.fill ? Math.max(room, line.width) : line.width, spans);
}

// The text of a cell in its box, which for merged cells is all of theirs.
export function placeText(cell: CellView, box: Rect, looks: Looks, options: LineOptions = {}): PlacedText | undefined {
  const { value } = cell, side = sideOf(cell);
  let { look } = cell;
  const icon = cell.conditions?.icon && side === 'left' ? iconSize(look) + PIXEL : 0;
  const left = look.room.before + icon + (side === 'left' ? look.indent : 0), right = look.room.after + (side === 'right' ? look.indent : 0);
  const { rotation } = look;
  if (rotation === 'stacked') return placeStacked(cell, box, looks, side, left, right, options);
  if (rotation !== 0) return placeTurned(cell, rotation, box, looks, side, options);

  const room = Math.max(0, box.width - left - right);
  const roomOfNumber = Math.max(0, looks.rules.forNumber(box.width) - (side === 'center' ? 0 : look.indent));
  let content = contentOf(cell, look, looks, acrossText(look, side), room, roomOfNumber, options);
  if (!content) return undefined;
  if (look.shrink && content.width > room && room > 0) {
    look = smaller(look, looks, room / content.width);
    content = contentOf(cell, look, looks, acrossText(look, side), room, room, options)!;
  }
  if (look.horizontal === 'fill' && 'line' in content && content.width > 0) return placeRepeated(content, look, looks, box, left, room);

  const { height } = content, fills = 'line' in content && content.line.fill !== undefined;
  const width = fills ? Math.max(room, content.width) : content.width;
  const over = Math.max(0, width - room);
  const x = box.x + (side === 'left' ? left : side === 'right' ? box.width - right - width : left + (room - width) / 2 + (look.room.middle ?? 0));
  const isText = isWord(value), seen = seenOf(content, box.height, looks), y = box.y + topOf(look, box.height, seen.height, looks);
  const spread = isSpread(look.vertical) ? roomBetween(content, box.height) : 0, top = spread ? box.y : y;
  return {
    x, y: top, width, height: spread ? box.height : height, scene: draw(seen, looks, x, top, room, spread), content, spread,
    overflows: over > 0 && isText && !look.wrap && !look.shrink,
  };
}

// Text that is higher than its cell shows its beginning: as many lines as have room, and these are what is aligned.
function seenOf(content: Content, whole: number, { rules: { needed } }: Looks): Content {
  const { vertical } = content.look;
  if (!('block' in content) || content.height <= whole || (vertical !== 'bottom' && vertical !== 'center')) return content;
  const { block, block: { lines } } = content; // those without a `line` are how the one below is pronounced
  const count = Math.max(lines.findIndex(({ line }) => line), lines.findLastIndex(({ line, top, height }) => line && top + needed * height < whole)) + 1;
  if (count === lines.length) return content;
  const last = lines[count - 1]!, height = last.top + last.height;
  return { ...content, height, block: { ...block, height, lines: lines.slice(0, count) } };
}

// How far down in a box something of a height begins.
function topOf({ vertical, room: { above } }: Look, whole: number, height: number, { rules }: Looks): number {
  const spare = whole - height;
  if (vertical === 'bottom') return spare - above;
  if (vertical === 'center' || (rules.excelText && vertical === 'distributed' && spare > 0)) return Math.round(spare / 2 / PIXEL) * PIXEL;
  return above;
}

// The room between several lines, so that they fill a height.
const roomBetween = (content: Content, height: number): number =>
  ('block' in content && content.block.lines.length > 1 && height > content.height ? (height - content.height) / (content.block.lines.length - 1) : 0);

// As many times as it fits.
function placeRepeated(content: Content & { readonly line: TextLine }, look: Look, looks: Looks, box: Rect, left: number, room: number): PlacedText {
  const { width, height } = content, count = Math.max(1, Math.floor(room / width + 1e-6)), x = box.x + left;
  const y = box.y + topOf(look, box.height, height, looks);
  const scene = Array.from({ length: count }, (_, i) => draw(content, looks, x + i * width, y, width)).flat();
  return { x, y, width: count * width, height, scene, content, spread: 0, overflows: false };
}

function placeStacked(cell: CellView, box: Rect, looks: Looks, side: Side, left: number, right: number, options: LineOptions): PlacedText | undefined {
  const { value, look } = cell;
  if (value === undefined || value === '') return undefined;
  const line = lineOf(value, look, looks, options), text = stackedText(line.shown.text, look, looks, box.height);
  const width = isSpread(look.horizontal) && text.columns.length > 1 ? Math.max(text.width, box.width - left - right) : text.width;
  // On paper Excel distributes East Asian columns left from their unstretched right edge.
  // Those that run out of room are clipped. Keep every column visible on the screen.
  const extra = looks.printing && text.rightToLeft && look.horizontal === 'distributed' ? width - text.width : 0;
  const x = box.x + (side === 'left' ? left : side === 'right' ? box.width - right - width : (box.width - width) / 2) - extra;
  const height = isSpread(look.vertical) ? Math.max(text.height, box.height) : text.height, y = box.y + Math.max(0, topOf(look, box.height, height, looks));
  return { x, y, width, height, scene: paintStacked(text, look, looks, x, y, width, height), content: { line, look, width, height }, spread: 0, overflows: false };
}

// ---- turned text ----

const RADIANS = Math.PI / 180;

// Lines of turned text are aligned with each other by what says how high it is in the cell, and spread over its width by what
// says at which side it is, if it stands upright.
const alongText = ({ vertical }: Look, up: boolean): Side | Spread =>
  (vertical === 'center' || isSpread(vertical) ? vertical : vertical === (up ? 'top' : 'bottom') ? 'right' : 'left');

// In a cell with borders the text runs along their slanted sides, which stand on its lower edge: turned up it begins there,
// turned down it ends there. The strip that it takes up between the sides is `height / sin` wide, so if it is turned only a little
// it gets far away from its cell, in Excel too ("by design", says Microsoft's article 169722). Without borders the cell keeps
// its shape, and the text stays in it as far as there is room.
function placeTurned(cell: CellView, degrees: number, box: Rect, looks: Looks, side: Side, options: LineOptions): PlacedText | undefined {
  const { look } = cell, up = degrees > 0, sin = Math.sin(Math.abs(degrees) * RADIANS);
  const cos = Math.abs(degrees) === 90 ? 0 : Math.cos(degrees * RADIANS);
  const margin = PIXEL;
  const content = contentOf(cell, look, looks, alongText(look, up), Math.max(1, box.height - 2 * margin) / sin, Infinity, options);
  if (!content) return undefined;
  const edge = PIXEL + (cos ? 0 : look.indent), across = box.width - 2 * edge;
  const spread = !cos && isSpread(look.horizontal) ? roomBetween(content, across) : 0;
  const { width } = content, height = spread ? across : content.height, slants = isSlanted(look);
  const strip = slants ? height / sin : width * cos + height * sin;
  const start = box.x + (side === 'left' ? edge : side === 'right' ? box.width - edge - strip : (box.width - strip) / 2);
  // Along the text from the lower edge, if there is room left above it.
  const spare = box.height - 2 * margin - width * sin - height * cos;
  const { vertical } = look, atTop = vertical === 'top' || (vertical === 'justify' && !up);
  const along = vertical === 'center' || vertical === 'distributed' ? spare / 2 / sin : atTop ? spare / sin : 0;
  const bottom = box.y + box.height - margin - height * cos - along * sin;
  const lean = slants ? (height * cos * cos) / sin + along * cos : 0;
  const x = up ? start + lean : slants ? start + strip - lean - width * cos : start + height * sin;
  const y = up ? bottom : bottom - width * sin, s = up ? -sin : sin;
  const transform: Matrix = [cos, s, -s, cos, x, y];
  const corners = [[0, 0], [width, 0], [0, height], [width, height]].map(([a, b]) => [x + a! * cos - b! * s, y + a! * s + b! * cos] as const);
  const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y), left = Math.min(...xs), top = Math.min(...ys);
  return {
    x: left, y: top, width: Math.max(...xs) - left, height: Math.max(...ys) - top, transform, content, spread, overflows: cos > 0,
    scene: [{ type: 'group', items: draw(content, looks, 0, 0, width, spread), transform }],
  };
}

// ---- how much room text needs ----

// How many lines a text can take at most: any two that follow each other are longer than one, or they would be one.
const mostLines = (text: string, look: Look, { fonts }: Looks, room: number): number => {
  const width = 1.1 * charactersWidth(text, look, fonts), breaks = text.match(/[\r\n]/g)?.length ?? 0;
  return width <= room && !breaks ? 1 : Math.floor((2 * width) / room) + 1 + 2 * breaks;
};

function onScreen(cell: CellView, width: number, looks: Looks) {
  const { look, value } = cell;
  return look.wrap && look.rotation === 0 && isWord(value) && looks.rules.measuresAgain === 'elsewhere' && look.room.longer === undefined
    ? wrappingRoom(width, looks.digit, looks.fonts, look.font, value, look.indent && sideOf(cell) === 'center' ? 0 : look.indent) : undefined;
}

// Where the file already gives a multiline height, correct it only with measured line breaks.
export function measuredHeight(cell: CellView, width: number, looks: Looks): number {
  if (richOf(cell) || cell.sounds) return 0;
  const screen = onScreen(cell, width, looks);
  return screen?.exact && screen.lines ? looks.rules.several(screen.lines * cell.look.line.height, cell.look.room) : 0;
}

// The height that a row needs for one of its cells, whose column is so wide. Not told exactly if it is no more than `known`.
export function neededHeight(cell: CellView, width: number, looks: Looks, options: LineOptions = {}, known = 0): number {
  const { look, value } = cell, { rotation } = look;
  const isPlain = !richOf(cell) && !cell.sounds, isLine = isPlain && !look.wrap && rotation === 0 && !keepsBreaks(cell, options);
  const { rules } = looks, { room: around } = look, single = rules.single(look.text.size, look.line.height, around);
  if (value === undefined || value === '' || (cell.isLink && rotation === 0)) return single; // LibreOffice takes a link for one line, and cuts its others off
  if (isPlain && rotation === 0 && isWord(value) && rules.isMeasured(value)) {
    return Math.max(single, rules.several(blockOf(value, look, looks, look.wrap ? { width: Math.max(1, width - around.before - around.after) } : {}).height, around));
  }
  if (isLine) return single;
  const screen = isPlain ? onScreen(cell, width, looks) : undefined;
  const side = sideOf(cell), indent = side === 'center' ? 0 : look.indent, room = Math.max(1, (screen?.room ?? width - around.before - around.after) - indent);
  const lines = screen?.lines ?? 1;
  const least = lines > 1 ? rules.several(lines * look.line.height, around) : single;
  if (screen?.exact) return least;
  if (rotation === 'stacked') {
    return rules.several(stackedText(lineOf(value, look, looks, options).shown.text, look, looks, Infinity).height, around);
  }
  if (rotation === 0 && isWord(value) && isPlain) {
    const count = mostLines(value, look, looks, room), most = count === 1 ? single : rules.several(count * look.line.height, around);
    if (most <= Math.max(known, single)) return Math.max(least, most);
  }
  const content = rotation === 0 ? contentOf(cell, look, looks, acrossText(look, side), room, Infinity, options)
    : contentOf(cell, look, looks, 'left', Infinity, Infinity, options);
  if (!content) return single;
  if (rotation === 0) {
    if (isPlain && ('line' in content || content.block.lines.length === 1)) return least;
    const height = rules.several(content.height, around);
    return lines > 1 ? Math.max(height, least) : height;
  }
  return rules.turned(content.width * Math.sin(Math.abs(rotation) * RADIANS) + content.height * Math.cos(rotation * RADIANS), around);
}

// The width that a column needs for one of its cells: what "AutoFit" sets.
export function neededWidth(cell: CellView, looks: Looks, options: LineOptions = {}): number {
  const { look, value } = cell, { rotation } = look;
  if (value === undefined || value === '') return 0;
  const sides = look.room.before + look.room.after + look.indent + (cell.conditions?.icon ? iconSize(look) : 0), rich = richOf(cell);
  if (rotation === 'stacked') return sides + stackedText(lineOf(value, look, looks, options).shown.text, look, looks, Infinity).width;
  const broken = rich ?? (isWord(value) && (look.wrap || options.keepsBreaks) && /[\r\n]/.test(value) ? value : undefined);
  const size = broken ? blockOf(broken, look, looks, {}) : { width: lineOf(value, look, looks, options).width, height: look.line.height };
  const angle = Math.abs(rotation) * RADIANS;
  return sides + size.width * Math.cos(angle) + size.height * Math.sin(angle);
}
