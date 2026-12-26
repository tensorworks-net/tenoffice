// How one slide gives way to the next, as a scene made of the scenes of both. The plain transitions are as PowerPoint
// plays them; those that need depth or many small pieces are in depth.ts, and here there is a flat one for each.
import type { Rgba } from '../../core/color.ts';
import { transformPath } from '../../core/drawing/geometry/transform.ts';
import { entryOf } from '../../core/entries.ts';
import { multiply, rectPath, rotation, solid, translation, type GroupItem, type Matrix, type PathData, type Scene } from '../../core/paint/scene.ts';
import type { Transition } from '../model.ts';
import { aspectOf, MASKS, wheel, type Mask } from './masks.ts';

export interface Size { readonly width: number; readonly height: number }
export type Options = Readonly<Record<string, string>>;
// `share` of the way, 0 to 1; at 0 there is only the old slide, at 1 only the new one.
export type Passage = (share: number, before: Scene, after: Scene, size: Size) => Scene;
// By the names of the transitions
export type Passages = Readonly<Record<string, (options: Options) => Passage>>;

const SECONDS = { fast: 0.5, medium: 0.75, slow: 1 } as const;
// Files give durations to slides that come without a transition, too: those say nothing.
export const transitionSeconds = ({ type, duration, speed = 'fast' }: Transition): number => (type === 'none' ? 0 : duration ?? (type === 'cut' ? 0 : SECONDS[speed]));

// `inDepth`: those that need more than a plane (see depth.ts). Without them a flat one goes the same way.
export function paintTransition({ type, options = {} }: Transition, share: number, before: Scene, after: Scene, size: Size, inDepth: Passages = {}): Scene {
  if (share <= 0) return before;
  if (share >= 1) return after;
  return (entryOf(inDepth, type) ?? entryOf(KINDS, type) ?? KINDS['fade']!)(options)(share, before, after, size);
}

// ---- pieces to make them of ----

const group = (items: Scene, more: Partial<GroupItem>): GroupItem => ({ type: 'group', items, ...more });
const page = ({ width, height }: Size): PathData => rectPath({ x: 0, y: 0, width, height });
const cover = (color: Rgba, size: Size, opacity = 1): GroupItem => group([{ type: 'path', path: page(size), fill: solid(color) }], { opacity });
export const soft = (share: number): number => (1 - Math.cos(Math.PI * share)) / 2; // sets off and arrives slowly
// Scaled and turned about the middle of the slide.
const about = ({ width, height }: Size, scaleX: number, scaleY = scaleX, degrees = 0): Matrix =>
  [translation(width / 2, height / 2), rotation(degrees), [scaleX, 0, 0, scaleY, 0, 0] as const, translation(-width / 2, -height / 2)].reduce(multiply);
const BLACK: Rgba = [0, 0, 0, 1], WHITE: Rgba = [255, 255, 255, 1];

const through = (mask: Mask): Passage => (share, before, after, size) => [...before, group(after, { clip: transformPath(mask(share, aspectOf(size)), [size.width, 0, 0, size.height, 0, 0]) })];

// Both slides moved, by shares of the slide, each cut at its edges.
const moved = (scene: Scene, [x, y]: readonly [number, number], size: Size): GroupItem => group(scene, { transform: translation(x * size.width, y * size.height), clip: page(size) });
export type Way = readonly [x: number, y: number];
const times = ([x, y]: Way, by: number): Way => [x * by, y * by];

// Where two edges meet within a pixel, a little of what is behind them shows: the old slide, and no line of black.
const push = (way: Way): Passage => (share, before, after, size) => [...before, moved(before, times(way, soft(share)), size), moved(after, times(way, soft(share) - 1), size)];
const coverBy = (way: Way): Passage => (share, before, after, size) => [...before, moved(after, times(way, soft(share) - 1), size)];
const uncover = (way: Way): Passage => (share, before, after, size) => [...after, moved(before, times(way, soft(share)), size)];

const fade: Passage = (share, before, after) => [...before, group(after, { opacity: share })];
const by = (color: Rgba): Passage => (share, before, after, size) => (share < 0.5 ? [...before, cover(color, size, share * 2)] : [...after, cover(color, size, 2 - share * 2)]);
const halves = (first: Passage, second: Passage): Passage => (share, ...rest) => (share < 0.5 ? first(share * 2, ...rest) : second(share * 2 - 1, ...rest));

// The slide's halves swing or slide away like doors, over the new one that comes nearer.
const doors = (upright: boolean): Passage => (share, before, after, size) => {
  const { width, height } = size, at = soft(share), way: Way = upright ? [at / 2, 0] : [0, at / 2];
  const half = (second: boolean): PathData => rectPath(upright ? { x: second ? width / 2 : 0, y: 0, width: width / 2, height } : { x: 0, y: second ? height / 2 : 0, width, height: height / 2 });
  const leaf = (second: boolean): GroupItem => group([group(before, { clip: half(second) })], { transform: translation(way[0] * width * (second ? 1 : -1), way[1] * height * (second ? 1 : -1)) });
  return [cover(BLACK, size), group(after, { transform: about(size, 0.7 + 0.3 * at), opacity: at, clip: page(size) }), group([leaf(false), leaf(true)], { clip: page(size) })];
};
const window: Passage = (share, before, after, size) => {
  const at = soft(share), { width, height } = size;
  const leaf = (second: boolean): GroupItem => group([group(after, { clip: rectPath({ x: second ? width / 2 : 0, y: 0, width: width / 2, height }) })],
    { transform: [at, 0, 0, 1, second ? width * (1 - at) : 0, 0] }); // hinged at the sides
  return [...before, leaf(false), leaf(true)];
};

// A card turned over, a cube turned: what can be seen of it from the front.
const flip = (upright: boolean): Passage => (share, before, after, size) => {
  const seen = Math.abs(Math.cos(Math.PI * share)), scene = share < 0.5 ? before : after;
  return [cover(BLACK, size), group(scene, { transform: about(size, upright ? seen : 1, upright ? 1 : seen), clip: page(size) })];
};
const cube = (way: Way): Passage => (share, before, after, size) => {
  const angle = (Math.PI / 2) * soft(share), out = Math.sin(angle), wide = Math.cos(angle), { width, height } = size;
  const side = (scene: Scene, share: number, leading: boolean): GroupItem => {
    const across = way[0] !== 0, forward = (across ? way[0] : way[1]) > 0, length = across ? width : height, at = forward === leading ? length * (1 - share) : 0;
    return group(scene, { transform: across ? [share, 0, 0, 1, at, 0] : [1, 0, 0, share, 0, at], clip: page(size) });
  };
  const total = wide + out;
  return [...before, side(before, wide / total, true), side(after, out / total, false)];
};
const zoomThrough = (inwards: boolean): Passage => (share, before, after, size) => {
  const at = soft(share);
  return [group([
    group(before, { transform: about(size, inwards ? 1 + at : 1 - at / 2), clip: page(size) }),
    group(after, { transform: about(size, inwards ? 0.5 + at / 2 : 2 - at), opacity: at, clip: page(size) }),
  ], { clip: page(size) })];
};
const newsflash: Passage = (share, before, after, size) => [...before, group(after, { transform: about(size, share, share, 720 * (1 - share)) })];

// Rows that slide in from both sides in turn.
const COMB = 10;
const comb = (across: boolean): Passage => (share, before, after, size) => {
  const { width, height } = size, teeth = Array.from({ length: COMB }, (_, i) => {
    const from = (1 - soft(share)) * (i % 2 ? -1 : 1);
    const tooth = across ? { x: 0, y: (i * height) / COMB, width, height: height / COMB } : { x: (i * width) / COMB, y: 0, width: width / COMB, height };
    return group(after, { transform: translation(across ? from * width : 0, across ? 0 : from * height), clip: rectPath(tooth) });
  });
  return [...before, group(teeth, { clip: page(size) })];
};
const drop: Passage = (share, before, after, size) => { // the old one falls out of view
  const at = share * share;
  return [...after, group([group(before, { transform: multiply(translation(0, at * size.height * 1.2), about(size, 1, 1, 12 * at)), clip: page(size) })], { clip: page(size) })];
};

// ---- the kinds ----

const WAYS: Readonly<Record<string, Way>> = { l: [-1, 0], r: [1, 0], u: [0, -1], d: [0, 1], lu: [-1, -1], ru: [1, -1], ld: [-1, 1], rd: [1, 1] };
export const wayOf = ({ dir = 'l' }: Options): Way => entryOf(WAYS, dir) ?? WAYS['l']!;
const WIPES: Readonly<Record<string, Mask>> = { l: MASKS.fromRight, r: MASKS.fromLeft, u: MASKS.fromBottom, d: MASKS.fromTop }; // named for the way they go
const STRIPS: Readonly<Record<string, Mask>> = { lu: MASKS.stripsLeftUp, ru: MASKS.stripsRightUp, ld: MASKS.stripsLeftDown, rd: MASKS.stripsRightDown };
const isUpright = ({ dir }: Options): boolean => dir === 'vert';
const plain = (passage: Passage) => (): Passage => passage;
const wipe = ({ dir = 'l' }: Options): Passage => through(entryOf(WIPES, dir) ?? MASKS.fromRight);
const pushed = (options: Options): Passage => push(wayOf(options));
const cubed = (options: Options): Passage => cube(wayOf(options));
const parted = plain(through(MASKS.barnOutVertical));

const KINDS: Passages = {
  none: plain((_, __, after) => after),
  cut: ({ thruBlk }) => (thruBlk === '1' || thruBlk === 'true' ? (share, _, after, size) => (share < 0.5 ? [cover(BLACK, size)] : after) : (_, __, after) => after),
  fade: ({ thruBlk }) => (thruBlk === '1' || thruBlk === 'true' ? by(BLACK) : fade),
  push: pushed, cover: (options) => coverBy(wayOf(options)), pull: (options) => uncover(wayOf(options)), wipe,
  split: ({ orient = 'horz', dir = 'out' }) => through(orient === 'vert' ? (dir === 'in' ? MASKS.barnInVertical : MASKS.barnOutVertical) : dir === 'in' ? MASKS.barnInHorizontal : MASKS.barnOutHorizontal),
  blinds: (options) => through(isUpright(options) ? MASKS.blindsVertical : MASKS.blindsHorizontal),
  checker: (options) => through(isUpright(options) ? MASKS.checkerDown : MASKS.checkerAcross),
  randomBar: (options) => through(isUpright(options) ? MASKS.barsVertical : MASKS.barsHorizontal),
  comb: (options) => comb(!isUpright(options)),
  circle: plain(through(MASKS.circleOut)), diamond: plain(through(MASKS.diamondOut)), plus: plain(through(MASKS.plusOut)), wedge: plain(through(MASKS.wedge)),
  dissolve: plain(through(MASKS.dissolve)), random: plain(fade), newsflash: plain(newsflash),
  strips: ({ dir = 'lu' }) => through(entryOf(STRIPS, dir) ?? MASKS.stripsLeftUp), wheel: ({ spokes }) => through(wheel(Number(spokes) || 4)), wheelReverse: ({ spokes }) => through(wheel(Number(spokes) || 1, true)),
  zoom: ({ dir = 'out' }) => through(dir === 'in' ? MASKS.boxIn : MASKS.boxOut),

  // 2010
  flash: plain((share, before, after, size) => [...(share < 0.2 ? before : after), cover(WHITE, size, share < 0.2 ? share * 5 : (1 - share) / 0.8)]),
  reveal: ({ dir = 'l', thruBlk }) => (thruBlk === '1' || thruBlk === 'true' ? by(BLACK) : (share, before, after, size) => {
    const way = times(entryOf(WAYS, dir) ?? WAYS['l']!, 0.05);
    return halves((at, old, _, room) => [cover(WHITE, room), group([moved(old, times(way, at), room)], { opacity: 1 - at })], (at, _, fresh, room) => [cover(WHITE, room), group([moved(fresh, times(way, at - 1), room)], { opacity: at })])(share, before, after, size);
  }),
  pan: pushed, conveyor: pushed, gallery: pushed, ferris: pushed, prism: cubed, flip: ({ dir }) => flip(dir !== 'u' && dir !== 'd'), switch: plain(flip(true)),
  doors: (options) => doors(options['dir'] !== 'horz'), window: plain(window), flythrough: ({ dir = 'in' }) => zoomThrough(dir === 'in'), warp: ({ dir = 'in' }) => zoomThrough(dir === 'in'),
  ripple: plain(through(MASKS.circleOut)), honeycomb: plain(through(MASKS.dissolve)), glitter: plain(through(MASKS.dissolve)), vortex: plain(through(MASKS.dissolve)), shred: plain(through(MASKS.dissolve)),

  // 2013
  curtains: parted, drape: wipe, wind: wipe, airplane: plain(uncover([1, -1])), origami: plain(uncover([1, -1])), peelOff: plain(uncover([-1, -1])),
  pageCurlSingle: plain(uncover([-1, 0])), pageCurlDouble: plain(uncover([-1, 0])), fallOver: plain(drop), crush: plain(zoomThrough(false)), fracture: plain(through(MASKS.dissolve)), prestige: plain(fade),
};
