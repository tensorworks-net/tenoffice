// WordArt: text bent into a form. The letters become outlines; those of a font that has none to give stay letters, each turned
// and stretched to come closest. Most forms are given by two lines, one for the top and one for the bottom of the text, which is
// stretched between them; in a few the letters walk along a line.
import type { Frame, Shape } from '../model.ts';
import { documentFonts, type DocumentFonts } from '../../fonts/document-fonts.ts';
import type { Fonts } from '../../fonts/fonts.ts';
import { isNowhere, itemBounds, pathBounds, pointBounds, union, NOWHERE } from '../../paint/bounds.ts';
import type { GroupItem, Item, Paint, PathCommand, PathData, Rect, Scene, TextItem } from '../../paint/scene.ts';
import { paintBlock, type BlockLayout, type TextStyle } from '../../text/layout.ts';
import { flatten, offsetPolyline, pathOf, splitSegment, subpaths, type Point, type Polyline, type Segment } from '../geometry/path.ts';
import { transformPath } from '../geometry/transform.ts';
import { resolveGeometry } from '../geometry/shape.ts';
import type { DrawingEnvironment } from './environment.ts';
import { movedLetter } from './depth/perspective.ts';
import { inkOf, lettersOf, textOutline } from './glyphs.ts';
import { standing, textLayout } from './text.ts';

// In these the letters keep their form and size: 'Follow Path' in PowerPoint's menu.
const FOLLOWING: ReadonlySet<string> = new Set(['textArchUp', 'textArchDown', 'textCircle', 'textButton']);

// It fills all of its shape, whatever is said of the room around text.
const NO_ROOM = { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 } as const;

// Word 2021 draws missing faces as Arial even if the file names an alternative. The same outlines in .doc,
// VML and .rtf, also for DejaVu Serif in the watermark of tdf91687. Installed and embedded fonts still come first.
const forArt = new WeakMap<DocumentFonts, DocumentFonts>();
function oldFonts({ fonts, wordFonts }: DrawingEnvironment): Fonts {
  if (!wordFonts || !fonts.with) return fonts;
  const own = documentFonts({ kind: 'word', ...wordFonts })!;
  let art = forArt.get(own);
  if (!art) forArt.set(own, (art = { hints: new Map(), embedded: own.embedded, instead: 'Arial' }));
  return fonts.with(art);
}

// Undefined if the text cannot be bent, because the form is missing.
export function paintWarped(shape: Shape, frame: Frame, environment: DrawingEnvironment): Scene | undefined {
  const { warp, fromWordArt = false, fullLines = false } = shape.body ?? {}, form = warp && environment.presets?.warp(warp.preset);
  if (!form) return undefined;
  if (fromWordArt && environment.wordFonts) environment = { ...environment, fonts: oldFonts(environment) };
  const layout = textLayout({ ...shape, body: { ...shape.body, ...NO_ROOM, wrap: false, anchor: 'top' } }, environment, frame);
  if (!layout) return undefined;
  const { room: { width, height }, matrix, block } = layout;
  if (!(width > 0 && height > 0)) return undefined;
  // Round ones are made in a circle and pressed flat with their angles. In shapes an angle is what one sees of the ellipse.
  const tall = /^text(Arch|Circle|Button)/.test(warp.preset) ? width : height;
  const { paths } = resolveGeometry({ custom: { ...form, adjust: { ...form.adjust, ...warp.adjust } } }, width, tall);
  const tracks = paths.map(({ path }) => new Track(flatten(transformPath(path, [1, 0, 0, height / tall, 0, 0]), 0.02)[0]));
  const fitCapitals = fromWordArt && fullLines && !!environment.wordFonts;
  const lines = linesOf(block, { x: 0, y: 0, width, height }, environment.fonts, fitCapitals);

  const items: Item[] = [], following = FOLLOWING.has(warp.preset), bands = following ? tracks.length : Math.max(1, Math.floor(tracks.length / 2));
  // Old lines with a form each fill it with the room around their letters even if they are trimmed (tdf153258 in Word).
  const isFull = fullLines || (fromWordArt && bands > 1), all = boundsOf(lines, isFull, bands === 1), left = Math.min(all.x, ...lines.filter(({ isIndented }) => isIndented).map(({ x }) => x));
  const whole = { ...all, x: left, width: all.x + all.width - left };
  // With fewer places than lines, the last ones share a place, one below the other.
  for (let band = 0; band < bands; band++) {
    const here = bands > 1 ? (band === bands - 1 ? lines.slice(band) : lines.slice(band, band + 1)) : lines;
    const own = boundsOf(here, isFull, bands === 1), bounds = { ...own, x: whole.x, width: whole.width }; // the longest line fills the width, others keep to it
    if (isNowhere(own) || !(bounds.width > 0)) continue;
    const step = Math.max(bounds.width / 60, bounds.height / 12);
    const bends = following ? along(tracks[band]!, here, fromWordArt) : between(tracks[band * 2]!, tracks[band * 2 + 1] ?? tracks[band * 2]!, bounds);
    here.forEach(({ letters }, i) => {
      const bend = typeof bends === 'function' ? bends : bends[i]!;
      items.push(...withEffects(letters.map(({ items: made, effects }) => ({ items: made(bend, step, bounds), effects }))));
    });
  }
  const turned = fullLines && Math.abs((frame.rotation ?? 0) % 90) === 45 ? [inTheMiddle(items, width, height, frame.rotation!)] : items;
  return items.length ? standing({ type: 'group', items: turned, transform: matrix }, { x: 0, y: 0, width, height }, shape.body!, environment) : undefined;
}

// What stands across a page, as most watermarks do, Word has in the middle of its box: at 45 and 225 degrees between the sides of the page, at 135
// and 315 between its top and bottom, by what is seen of the letters. (Asked with 30 of them. It moves those at other angles too, by no simple rule.)
function inTheMiddle(items: readonly Item[], width: number, height: number, degrees: number): GroupItem {
  const cos = Math.cos((degrees * Math.PI) / 180), sin = Math.sin((degrees * Math.PI) / 180);
  const seen = pointBounds(outlinesIn(items).flatMap((path) => flatten(transformPath(path, [cos, sin, -sin, cos, 0, 0]), 0.1).flatMap(({ points }) => points)));
  const across = seen.x + (seen.width - width * cos + height * sin) / 2, down = seen.y + (seen.height - width * sin - height * cos) / 2;
  return { type: 'group', items, transform: [1, 0, 0, 1, ...(cos * sin > 0 ? [-across * cos, across * sin] as const : [-down * sin, -down * cos] as const)] };
}
const outlinesIn = (items: readonly Item[]): PathData[] => items.flatMap((item) => (item.type === 'path' ? [item.path] : item.type === 'group' ? outlinesIn(item.items) : []));

// ---- the text before it is bent ----

interface Letters {
  readonly bounds: Rect;                   // of what is seen of them
  readonly items: (bend: Bend, step: number, all: Rect) => readonly Item[];
  readonly effects: TextStyle['effects'];
}

interface WrittenLine extends Rect {       // with the room around its letters
  readonly letters: readonly Letters[];
  readonly isIndented: boolean;            // by spaces, which take their part of the form
  readonly size: number;                   // of its largest letters
  readonly share: number;                  // of the room it leaves, how much is before it: 0 at the left, 0.5 in the middle, 1 at the right
}

// Whole lines have the room around their letters. Word leaves out what the first is higher than its letters are large: one line fills the form with
// the size of its font (measured in Word 2021 with six fonts and one to three lines, to 0.3 of 100).
const boundsOf = (lines: readonly WrittenLine[], full: boolean, together: boolean): Rect => (full
  ? lines.map(({ x, y, width, height, size }, i): Rect => { const above = together && i === 0 ? Math.max(0, height - size) : 0; return { x, y: y + above, width, height: height - above }; })
  : lines.flatMap(({ letters }) => letters.map(({ bounds }) => bounds))).reduce<Rect>(union, NOWHERE);

function linesOf(block: BlockLayout, room: Rect, fonts: Fonts, fitCapitals: boolean): WrittenLine[] {
  const written: WrittenLine[] = [];
  for (const part of block.parts) {
    for (const line of part.lines) {
      const letters: Letters[] = [], left = room.width - line.width
      for (const fragment of line.fragments) {
        const { style } = fragment, own = paintBlock({ ...block, parts: [{ ...part, lines: [{ ...line, fragments: [fragment] }] }] });
        letters.push(...lettersIn(own, fonts, style, style.fillAt?.(room) ?? style.fill, fitCapitals));
      }
      const share = Math.abs(left) < 0.5 ? 0.5 : Math.min(1, Math.max(0, Math.round((2 * (part.x + line.x)) / left) / 2));
      const x = part.x + line.x, y = part.y + line.top, size = Math.max(0, ...line.fragments.map(({ style }) => style.size));
      written.push({ letters, x, y, width: line.width, height: line.height, isIndented: /^\s/.test(line.fragments[0]?.text ?? ''), size, share });
    }
  }
  return written;
}

// `fill` is for outlines, which take their color from where they come to be; letters bring theirs, by their place in all of the text.
function lettersIn(scene: Scene, fonts: Fonts, style: TextStyle, fill: Paint, fitCapitals: boolean): Letters[] {
  const { effects } = style;
  return scene.flatMap((item): Letters[] => {
    if (item.type === 'group') return lettersIn(item.items, fonts, style, fill, fitCapitals);
    if (item.type === 'image') return [];
    // On untrimmed watermarks a substitute needs the original capital height as well as the width (tdf91687).
    // The same ratio would distort lower case. In particular Arial has taller capitals but a smaller x than Liberation Sans.
    const cap = fitCapitals && item.type === 'text' && /^\p{Lu}[\p{Lu}\s]*$/u.test(item.text) && fonts.knows?.(item.font)
      ? fonts.metrics(item.font).capHeight : undefined;
    const path = item.type === 'path' ? item.path : textOutline(item, fonts, cap), { stroke } = item;
    if (!path) return /\S/.test((item as TextItem).text) ? [lettersAsTheyAre(item as TextItem, fonts, style)] : [];
    if (!path.length) return [];
    const drawn = item.type === 'path' ? item : { type: 'path', ...(item.fill && { fill }), ...(stroke && { stroke }) } as const;
    return [{ bounds: pathBounds(path), effects, items: (bend, step) => [{ ...drawn, path: bent(path, bend, step) }] }];
  });
}

const lettersAsTheyAre = (text: TextItem, fonts: Fonts, { fillAt, effects }: TextStyle): Letters => ({
  bounds: inkOf(text, fonts), effects,
  items: (bend, _, all) => lettersOf(fillAt && text.fill ? { ...text, fill: fillAt(all) } : text, fonts).flatMap((letter) => movedLetter(letter, bend, fonts)),
});

// Letters of one look throw one shadow, from where they are now.
function withEffects(letters: readonly { readonly items: readonly Item[]; readonly effects: Letters['effects'] }[]): Item[] {
  const items: Item[] = [];
  let last: { readonly effects: Letters['effects']; readonly members: Item[]; place: Rect } | undefined;
  const close = (): void => {
    if (!last) return;
    const effects = typeof last.effects === 'function' ? last.effects(last.place) : last.effects ?? [];
    items.push(...(effects.length ? [{ type: 'group', items: last.members, effects } satisfies GroupItem] : last.members));
    last = undefined;
  };
  for (const { items: made, effects } of letters) {
    if (last?.effects !== effects) close();
    last ??= { effects, members: [], place: NOWHERE };
    last.members.push(...made);
    last.place = made.reduce<Rect>((place, item) => union(place, item.type === 'path' ? pathBounds(item.path) : itemBounds(item)), last.place);
  }
  close();
  return items;
}

// ---- bending ----

type Bend = (x: number, y: number) => Point;

const between = (top: Track, bottom: Track, { x: left, y: above, width, height }: Rect): Bend => (x, y) => {
  const share = (x - left) / width, down = height > 0 ? (y - above) / height : 0;
  const [a, b] = [top.at(share * top.length).point, bottom.at(share * bottom.length).point];
  return [a[0] + (b[0] - a[0]) * down, a[1] + (b[1] - a[1]) * down];
};

// Where the track goes through a line of text, in sizes of its letters from the line's top: there the letters are as far from each other as
// they are on a straight line. Measured in PowerPoint 2021 with ten fonts, above and below an arch, to 0.01.
const THROUGH = 0.78;
const middleOf = ({ y, size }: WrittenLine): number => y + THROUGH * size;

// Each line of the text has a line of its own beside the track, all of them on the outer side: where a track goes around clockwise the
// last one is on it, where it goes the other way the first. Text that is too long is made smaller; that of old WordArt always fills the
// track.
function along(track: Track, lines: readonly WrittenLine[], fill: boolean): Bend[] {
  const middles = lines.map(middleOf), onTrack = track.turns < 0 ? middles[0]! : middles.at(-1)!;
  const beside = (scale: number): Track[] => middles.map((middle) => track.beside((onTrack - middle) * scale));
  let scale = 1, tracks = beside(scale);
  for (let i = 0; i < 3; i++) { // how long the outer ones are depends on how far out they are
    const fits = Math.min(...lines.map(({ width }, j) => (width > 0 ? tracks[j]!.length / width : Infinity)));
    const next = fill && fits < Infinity ? fits : Math.min(1, fits);
    if (Math.abs(next - scale) < 1e-3) break;
    tracks = beside(scale = next);
  }
  return lines.map(({ x: left, width, share }, i) => {
    const own = tracks[i]!, start = (own.length - width * scale) * share;
    return (x, y) => {
      const { point, direction: [dx, dy] } = own.at(start + (x - left) * scale), up = (middles[i]! - y) * scale;
      return [point[0] + dy * up, point[1] - dx * up];
    };
  });
}

function bent(path: PathData, bend: Bend, step: number): PathData {
  return subpaths(path).flatMap(({ segments, closed }): PathCommand[] => {
    const pieces = segments.flatMap((segment) => cut(segment, step)).map((segment) => segment.map(([x, y]) => bend(x, y)));
    return [...pathOf({ segments: pieces, closed })];
  });
}

// Pieces short enough to stay smooth when their points alone are moved. Straight ones become curves, for they will bend.
function cut(segment: Segment, step: number): Segment[] {
  const [a, b] = [segment[0]!, segment.at(-1)!], count = Math.min(64, Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)));
  let rest: Segment = segment.length > 2 ? segment : [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b];
  const pieces: Segment[] = [];
  for (let left = count; left > 1; left--) {
    const [piece, after] = splitSegment(rest, 1 / left);
    pieces.push(piece);
    rest = after;
  }
  return [...pieces, rest];
}

// A line that can be asked for the place and direction at a distance from its start. Beyond its ends it goes straight on.
class Track {
  readonly length: number;
  readonly turns: number;                  // clockwise above 0, 0 for one that is straight
  readonly #points: readonly Point[];
  readonly #starts: Float64Array;

  constructor(line: Polyline = { points: [[0, 0]], closed: false }) {
    this.#points = line.points.length > 1 ? line.points : [line.points[0]!, [line.points[0]![0] + 1e-6, line.points[0]![1]]];
    this.#starts = new Float64Array(this.#points.length);
    let turns = 0;
    for (let i = 1; i < this.#points.length; i++) {
      const [a, b] = [this.#points[i - 1]!, this.#points[i]!];
      this.#starts[i] = this.#starts[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (i > 1) turns += Math.sign((a[0] - this.#points[i - 2]![0]) * (b[1] - a[1]) - (a[1] - this.#points[i - 2]![1]) * (b[0] - a[0]));
    }
    this.length = this.#starts.at(-1)!;
    this.turns = Math.sign(turns);
  }

  // The one that runs this far to the left of it.
  beside(by: number): Track {
    return by ? new Track(flatten(offsetPolyline({ points: this.#points, closed: false }, -by))[0]) : this;
  }

  at(distance: number): { readonly point: Point; readonly direction: Point } {
    let low = 0, high = this.#starts.length - 2;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.#starts[middle]! <= distance) low = middle;
      else high = middle - 1;
    }
    const a = this.#points[low]!, b = this.#points[low + 1]!, length = this.#starts[low + 1]! - this.#starts[low]! || 1;
    const direction: Point = [(b[0] - a[0]) / length, (b[1] - a[1]) / length], beyond = distance - this.#starts[low]!;
    return { point: [a[0] + direction[0] * beyond, a[1] + direction[1] * beyond], direction };
  }
}
