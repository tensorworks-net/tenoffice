// A painted slide without its colors, as a presentation is printed in gray or in pure black and white. How each drawing takes
// part is its own to say (`bwMode` in files); one that does not is as PowerPoint does it: letters and lines are black, fills
// are gray, or white if there is no gray, pictures and charts are gray, and what is behind the slide is not printed.
import type { Rgba } from '../../color.ts';
import { itemBounds, transformRect } from '../../paint/bounds.ts';
import { IDENTITY, multiply, solid, transformPoint, type Effect, type GroupItem, type ImageFilter, type Item, type Matrix, type Paint, type PathItem, type Rect, type Scene, type TextItem } from '../../paint/scene.ts';
import type { Drawing } from '../model.ts';

export type ColorlessView = 'gray' | 'blackWhite';

type Tone = 'own' | 'gray' | 'light' | 'inverse' | 'black' | 'white';
interface Tones {
  readonly fill: Tone;
  readonly line: Tone;
  readonly text: Tone | 'readable';        // black, but light letters stay white on something dark
  readonly picture?: Tone;                 // absent: gray
  readonly framed?: boolean;               // white fills without a line get one, or nothing would be left of them
}

const same = (tone: Tone): Tones => ({ fill: tone, line: tone, text: tone, picture: tone });
const AUTOMATIC: Readonly<Record<ColorlessView, Tones>> = {
  gray: { fill: 'gray', line: 'black', text: 'readable' },
  blackWhite: { fill: 'white', line: 'black', text: 'readable', framed: true },
};
// The names of PowerPoint's menu: Grayscale, Light Grayscale, Inverse Grayscale, Gray with White Fill, Black with Grayscale
// Fill, Black with White Fill, Black, White. The text on those that are all of one color is still to be read.
const MODES = new Map<string | undefined, Tones>([
  ['clr', same('own')], ['gray', same('gray')], ['ltGray', same('light')], ['invGray', same('inverse')],
  ['grayWhite', { fill: 'white', line: 'gray', text: 'gray' }], ['blackGray', { fill: 'gray', line: 'black', text: 'readable' }],
  ['blackWhite', { fill: 'white', line: 'black', text: 'readable', picture: 'black' }],
  ['black', { ...same('black'), text: 'readable' }], ['white', { ...same('white'), text: 'readable' }],
]);

export function withoutColors(scene: Scene, view: ColorlessView): Scene {
  return new Colorless(view).scene(scene, AUTOMATIC[view], IDENTITY);
}

const lumaOf = ([red, green, blue]: Rgba): number => 0.299 * red + 0.587 * green + 0.114 * blue; // as pictures get gray
const IN: Readonly<Record<Exclude<Tone, 'own'>, (luma: number) => number>> = {
  gray: (luma) => luma, light: (luma) => (luma + 255) / 2, inverse: (luma) => 255 - luma, black: () => 0, white: () => 255,
};
const toned = (color: Rgba, tone: Tone): Rgba => {
  if (tone === 'own') return color;
  const luma = Math.round(IN[tone](lumaOf(color)));
  return [luma, luma, luma, color[3]];
};
const LIGHT: ImageFilter = { type: 'luminance', brightness: 0.4, contrast: 0 };
const PICTURES: Readonly<Record<Tone, readonly ImageFilter[]>> = {
  own: [], gray: [{ type: 'grayscale' }], light: [{ type: 'grayscale' }, LIGHT], inverse: [{ type: 'duotone', dark: [255, 255, 255, 1], light: [0, 0, 0, 1] }],
  black: [{ type: 'threshold', at: 0.5 }], white: [{ type: 'duotone', dark: [255, 255, 255, 1], light: [255, 255, 255, 1] }],
};

class Colorless {
  readonly #view: ColorlessView;
  readonly #behind: { readonly bounds: Rect; readonly isDark: boolean }[] = []; // what has been painted so far, on the page

  constructor(view: ColorlessView) {
    this.#view = view;
  }

  // `inText`: what is filled is a letter that is drawn, as many bullets are, unless there are letters beside it: then it is
  // a highlight.
  scene(items: Scene, tones: Tones, matrix: Matrix, inText = false): Scene {
    const hasText = items.some(({ type }) => type === 'text');
    return items.flatMap((item): Item[] => {
      if (item.source === 'background') return []; // of a slide, also of one on a page of several
      switch (item.type) {
        case 'group': return this.#group(item, tones, matrix, inText);
        case 'text': return [this.#text(item, tones, matrix)];
        case 'image':
          this.#behind.push({ bounds: transformRect(matrix, item.bounds), isDark: tones.picture !== 'white' });
          return [{ ...item, filters: [...item.filters ?? [], ...PICTURES[tones.picture ?? 'gray']] }];
        case 'path': return [inText && !hasText ? this.#letter(item, tones, matrix) : this.#path(item, tones, matrix, hasText)];
      }
    });
  }

  #group(item: GroupItem, tones: Tones, matrix: Matrix, inText: boolean): Item[] {
    const drawing = drawingOf(item), isText = !drawing && (inText || TEXTS.test(item.tag?.role ?? '')), own = drawing ? this.#tonesOf(drawing, item) : tones;
    if (!own) return [];
    const effects = item.effects && effectsIn(own, item.effects, isText || isAllText(item.items), this.#view), { effects: _, ...rest } = item;
    return [{ ...rest, items: this.scene(item.items, own, item.transform ? multiply(matrix, item.transform) : matrix, isText), ...(effects?.length && { effects }) }];
  }

  #tonesOf(drawing: Drawing, item: GroupItem): Tones | undefined {
    const mode = drawing.type === 'object' ? drawing.look?.blackWhite : 'blackWhite' in drawing ? drawing.blackWhite : undefined;
    if (mode === 'hidden') return undefined;
    const tones = MODES.get(mode);
    if (tones) return tones;
    if (drawing.type === 'chart') return same('gray');
    const automatic = AUTOMATIC[this.#view];
    return automatic.framed && hasLine(item.items) ? { ...automatic, framed: false } : automatic;
  }

  #path(item: PathItem, tones: Tones, matrix: Matrix, isOfText: boolean): PathItem {
    const { fill, stroke } = item, bounds = transformRect(matrix, itemBounds(item));
    const painted = fill && paint(fill, tones.fill);
    const line = stroke && { ...stroke, paint: paint(stroke.paint, isOfText ? this.#readable(tones, stroke.paint, center(bounds)) : tones.line) };
    if (painted && isOpaque(painted)) this.#behind.push({ bounds, isDark: meanOf(painted) < 128 });
    const frame = tones.framed && painted && !line && !isOfText && isOpaque(painted) ? { stroke: { paint: solid([0, 0, 0, 1]), width: 0.75 } } : undefined;
    return { ...item, ...(painted && { fill: painted }), ...(line && { stroke: line }), ...frame };
  }

  #letter(item: PathItem, tones: Tones, matrix: Matrix): PathItem {
    const { fill, stroke } = item, tone = this.#readable(tones, fill ?? stroke?.paint, center(transformRect(matrix, itemBounds(item))));
    return { ...item, ...(fill && { fill: paint(fill, tone) }), ...(stroke && { stroke: { ...stroke, paint: paint(stroke.paint, tone) } }) };
  }

  #text(item: TextItem, tones: Tones, matrix: Matrix): TextItem {
    const { fill, stroke, x, y, width, font } = item, tone = this.#readable(tones, fill ?? stroke?.paint, transformPoint(matrix, x + width / 2, y - font.size * 0.3));
    return { ...item, ...(fill && { fill: paint(fill, tone) }), ...(stroke && { stroke: { ...stroke, paint: paint(stroke.paint, fill ? tones.line : tone) } }) };
  }

  #readable({ text }: Tones, own: Paint | undefined, [x, y]: readonly [number, number]): Tone {
    if (text !== 'readable') return text;
    if (!own || meanOf(own) < 160) return 'black';
    const behind = this.#behind.findLast(({ bounds }) => x >= bounds.x && x <= bounds.x + bounds.width && y >= bounds.y && y <= bounds.y + bounds.height);
    return behind?.isDark ? 'white' : 'black';
  }
}

const center = ({ x, y, width, height }: Rect): [number, number] => [x + width / 2, y + height / 2];

// ---- colors ----

function paint(own: Paint, tone: Tone): Paint {
  switch (own.type) {
    case 'solid': return solid(toned(own.color, tone));
    case 'pattern': return tone === 'black' || tone === 'white' ? solid(toned([0, 0, 0, 1], tone)) : { ...own, tile: own.tile.map((item) => inTile(item, tone)) };
    default: return { ...own, stops: own.stops.map(({ at, color }) => ({ at, color: toned(color, tone) })) };
  }
}

function inTile(item: Item, tone: Tone): Item {
  switch (item.type) {
    case 'group': return { ...item, items: item.items.map((one) => inTile(one, tone)) };
    case 'image': return { ...item, filters: [...item.filters ?? [], ...PICTURES[tone]] };
    default: return { ...item, ...(item.fill && { fill: paint(item.fill, tone) }), ...(item.stroke && { stroke: { ...item.stroke, paint: paint(item.stroke.paint, tone) } }) };
  }
}

const colorsOf = (own: Paint): readonly Rgba[] => (own.type === 'solid' ? [own.color] : own.type === 'pattern' ? [] : own.stops.map(({ color }) => color));
const meanOf = (own: Paint): number => {
  const colors = colorsOf(own);
  return colors.length ? colors.reduce((sum, color) => sum + lumaOf(color), 0) / colors.length : 128;
};
const isOpaque = (own: Paint): boolean => colorsOf(own).every((color) => color[3] > 0.5);

// Letters have no shadows and the like then; what is of drawings has the gray of its color, or is black.
const effectsIn = ({ fill }: Tones, effects: readonly Effect[], ofText: boolean, view: ColorlessView): Effect[] => (fill === 'own' ? [...effects] : effects.flatMap((effect): Effect[] => {
  if (ofText && effect.type !== 'blur' && effect.type !== 'softEdge') return [];
  return ['color' in effect ? { ...effect, color: toned(effect.color, view === 'gray' ? 'gray' : 'black') } : effect];
}));

// ---- what is what in a scene ----

// `paintDrawing` leaves the drawing with its items.
const TYPES = new Set<unknown>(['shape', 'picture', 'group', 'chart', 'table', 'object', 'ink', 'diagram'] satisfies readonly Drawing['type'][]);
const drawingOf = ({ source }: GroupItem): Drawing | undefined =>
  (typeof source === 'object' && source !== null && 'type' in source && 'id' in source && TYPES.has(source.type) ? source as Drawing : undefined);

const TEXTS = /^(P|H\d|Lbl)$/;
const isAllText = (items: Scene): boolean => items.every((item) => item.type === 'text' || (item.type === 'group' && isAllText(item.items)));

// Whether a drawing has a line of its own, not counting those of the drawings in it.
const hasLine = (items: Scene): boolean => items.some((item) => (item.type === 'path' ? item.stroke !== undefined : item.type === 'group' && !drawingOf(item) && hasLine(item.items)));
