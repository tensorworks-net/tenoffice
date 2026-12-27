// Transitions in depth: slides that turn, swing, roll and fall in space, and slides that go to pieces. They are loaded only
// for presentations that have some (`loadPainters` of slides/layout); without them a flat one goes the same way.
//
// All of it is made of groups that show a strip or a piece of a slide, each moved, scaled and cut: any canvas paints that,
// and has the slide itself painted already. What is turned or bent about an upright line is upright strips, each as high as
// its distance from the eye makes it; about a level line, level ones.
import { multiply, rectPath, rotation, solid, translation, type GroupItem, type Item, type Matrix, type PathData, type Scene } from '../../core/paint/scene.ts';
import { chance } from './chance.ts';
import { soft, wayOf, type Options, type Passage, type Passages, type Size, type Way } from './transition.ts';

const group = (items: Scene, more: Partial<GroupItem>): GroupItem => ({ type: 'group', items, ...more });
const page = ({ width, height }: Size): PathData => rectPath({ x: 0, y: 0, width, height });
const shade = (path: PathData, light: number, color: 0 | 255 = 0): Item[] => (light < 0.995 ? [{ type: 'path', path, fill: solid([color, color, color, 1 - light]) }] : []);
const night = (size: Size): Item[] => shade(page(size), 0);
const inside = (size: Size, items: Scene): Scene => [group(items, { clip: page(size) })];
const polygon = (points: readonly (readonly [number, number])[]): PathData => [...points.map(([x, y], i) => [i ? 'L' : 'M', x, y] as const), ['Z']];
const { PI, cos, sin, min, max, abs, floor, ceil } = Math;
const within = (value: number): number => min(1, max(0, value));

// ---- sheets ----

// Where a line of a sheet is, in shares of the slide's length: along it, away from the eye behind the slide's place, and
// how much of the light it gets.
interface Spot { readonly at: number; readonly away: number; readonly light?: number }
interface Sheet {
  readonly show: Scene;
  readonly back?: Scene;                   // seen where it is turned away. Absent: nothing is
  readonly from?: number;                  // the part of the slide that it is. Default: all
  readonly to?: number;
  readonly spot: (along: number) => Spot;  // of the line at that share of the slide's length
  readonly down?: number;                  // moved the other way, in shares of that length
  readonly bends?: number;                 // so many strips at least. Default: as a flat one needs
  readonly isMirrored?: boolean;           // on the floor below it
  readonly isFromEnd?: boolean;            // painted from its end on, where its beginning may come to lie over the rest
}

const EYE = 2;                             // slides' widths before them
const STEP = 0.75;                         // points: smaller ones in a slanting edge nobody sees
const LAP = 2;                             // more than a pixel, also on small canvases
const MOST = 120;

function sheet({ show, back, from = 0, to = 1, spot, down = 0, bends = 1, isMirrored = false, isFromEnd = false }: Sheet, upright: boolean, { width, height }: Size): Item[] {
  const [length, across] = upright ? [width, height] : [height, width], eye = (EYE * width) / length;
  const scaleOf = ({ away }: Spot): number => eye / max(0.05, eye + away), seen = (one: Spot): number => (0.5 + (one.at - 0.5) * scaleOf(one)) * length;
  const lightOf = (one: Spot, other: Spot): number => (((one.light ?? 1) + (other.light ?? 1)) / 2) * (isMirrored ? 0.25 : 1);
  const line = (i: number, of: number): number => from + ((to - from) * i) / of;
  const rises = Array.from({ length: 9 }, (_, i) => scaleOf(spot(line(i, 8)))), slant = rises.reduce((sum, rise, i) => sum + abs(rise - (rises[i - 1] ?? rise)), 0) * (across / 2);
  const count = max(bends, min(MOST, ceil(slant / STEP))), wide = ((to - from) * length) / count, items: Item[] = [];
  for (let turn = 0; turn < count; turn++) {
    const i = isFromEnd ? count - 1 - turn : turn;
    const u = line(i, count), v = line(i + 1, count), one = spot(u), other = spot(v), a = seen(one), b = seen(other), scene = a < b ? show : back;
    if (!scene || abs(b - a) < 0.01) continue;
    // What is on the back stands on it the other way around, and so reads rightly when the sheet is turned.
    const [start, low] = scene === back ? [1 - v, b] : [u, a], grow = abs(b - a) / wide, scale = (scaleOf(one) + scaleOf(other)) / 2;
    // Neighbors overlap, or what is behind them would shine through between two.
    const more = i < count - 1 ? LAP / grow : 0, strip = { x: start * length - (scene === back ? more : 0), width: wide + more };
    const path = rectPath(upright ? { ...strip, y: 0, height: across } : { x: 0, y: strip.x, width: across, height: strip.width });
    const top = across / 2 + (down - 0.5) * across * scale, [size, place] = isMirrored ? [-scale, top + 2 * across * scale] : [scale, top], move = low - start * length * grow;
    // The shade ends where the next one begins: twice as much of it would be seen as a line.
    const own = { x: start * length, width: wide }, shaded = bends > 1 ? shade(rectPath(upright ? { ...own, y: 0, height: across } : { x: 0, y: own.x, width: across, height: wide }), lightOf(one, other)) : [];
    items.push(group([...scene, ...shaded], { transform: upright ? [grow, 0, 0, size, move, place] : [size, 0, 0, grow, place, move], clip: path }));
  }
  if (bends > 1 || !items.length) return items;
  // All of a flat one has the same light.
  const ends = [spot(from), spot(to)] as const, corners = ends.map((end) => { const scale = scaleOf(end), top = across / 2 + (down - 0.5 + (isMirrored ? 1 : 0)) * across * scale; return [seen(end), top, top + across * scale] as const; });
  const [[a, b, c], [d, e, f]] = corners as [readonly [number, number, number], readonly [number, number, number]];
  return [...items, ...shade(polygon(([[a, b], [d, e], [d, f], [a, c]] as const).map(([x, y]) => (upright ? [x, y] : [y, x]))), lightOf(...ends))];
}
// The same the other way around.
const mirrored = (spot: Sheet['spot']): Sheet['spot'] => (along) => { const there = spot(1 - along); return { ...there, at: 1 - there.at }; };

interface Side { readonly isUpright: boolean; readonly isForward: boolean } // it goes to the left or up
const sideOf = ({ dir = 'l' }: Options): Side => ({ isUpright: dir !== 'u' && dir !== 'd', isForward: dir !== 'r' && dir !== 'd' });
const sided = (spot: Sheet['spot'], { isForward }: Side): Sheet['spot'] => (isForward ? spot : mirrored(spot));

// Two sides of a cube, seen from outside or from within it, that turns by one side. It draws back so far that it never comes nearer
// than the slide.
const cube = (side: Side, isWithin: boolean): Passage => (share, before, after, size) => {
  const turn = (PI / 2) * soft(share), c = cos(turn), s = sin(turn), back = isWithin ? -0.5 : Math.SQRT1_2 * cos(PI / 4 - turn);
  const old = (u: number): Spot => ({ at: 0.5 + (u - 0.5) * c - s / 2, away: isWithin ? (u - 0.5) * s + c / 2 + back : -(u - 0.5) * s - c / 2 + back, light: 0.5 + c / 2 });
  const fresh = (u: number): Spot => ({ at: 0.5 + (u - 0.5) * s + c / 2, away: isWithin ? (0.5 - u) * c + s / 2 + back : (u - 0.5) * c - s / 2 + back, light: 0.5 + s / 2 });
  return inside(size, [...night(size), ...sheet({ show: before, spot: sided(old, side) }, side.isUpright, size), ...sheet({ show: after, spot: sided(fresh, side) }, side.isUpright, size)]);
};

// A card with a slide on each side.
const card = (side: Side): Passage => (share, before, after, size) => {
  const turn = PI * soft(share), c = cos(turn), s = sin(turn);
  return inside(size, [...night(size), ...sheet({ show: before, back: after, spot: sided((u) => ({ at: 0.5 + (u - 0.5) * c, away: (0.5 - u) * s + 0.8 * s, light: 1 - 0.4 * s }), side) }, side.isUpright, size)]);
};

// Two cards change places, one passing behind the other.
const exchange = (side: Side): Passage => (share, before, after, size) => {
  const turn = PI * soft(share), aside = 0.55 * sin(turn);
  const one = (show: Scene, by: number, away: number): Item[] => sheet({ show, spot: sided((u) => ({ at: u + by, away, light: 1 - away / 2 }), side) }, side.isUpright, size);
  const old = one(before, aside, 0.35 * (1 - cos(turn))), fresh = one(after, -aside, 0.35 * (1 + cos(turn)));
  return inside(size, [...night(size), ...(share < 0.5 ? [...fresh, ...old] : [...old, ...fresh])]);
};

// Slides pass by one after the other, over a floor in which they are reflected: on a belt, or on a wall that is walked along.
const passing = (side: Side, lean: number): Passage => (share, before, after, size) => {
  const gone = soft(share) * 1.15, far = 0.4 * sin(PI * soft(share));
  const both = (isMirrored: boolean): Item[] => ([[before, -gone], [after, 1.15 - gone]] as const).flatMap(([show, by]) => {
    const turn = lean * by, spot = (u: number): Spot => ({ at: 0.5 + by + (u - 0.5) * cos(turn), away: far + (u - 0.5) * sin(turn) + abs(by) * lean * 0.3 });
    return sheet({ show, spot: sided(spot, side), isMirrored }, true, size);
  });
  return inside(size, [...night(size), ...both(true), ...both(false)]);
};

// The slide's halves swing away like doors, and whoever looks goes through.
const doors = (isUpright: boolean): Passage => (share, before, after, size) => {
  const at = soft(share), turn = at * 1.75, near = 0.9 * at * at, leaf = (u: number): Spot => ({ at: u * cos(turn), away: u * sin(turn) - near, light: 1 - 0.5 * at });
  const fresh = sheet({ show: after, spot: (u) => ({ at: u, away: 1.2 * (1 - at), light: 0.4 + 0.6 * at }) }, isUpright, size);
  return inside(size, [...night(size), ...fresh, ...sheet({ show: before, to: 0.5, spot: leaf }, isUpright, size), ...sheet({ show: before, from: 0.5, spot: mirrored(leaf) }, isUpright, size)]);
};
// Those of the new one close before the old one.
const shutters = (isUpright: boolean): Passage => (share, before, after, size) => {
  const turn = (1 - soft(share)) * (PI / 2), leaf = (u: number): Spot => ({ at: u * cos(turn), away: -u * sin(turn), light: 0.5 + 0.5 * cos(turn) });
  return inside(size, [...before, ...shade(page(size), 1 - share / 2), ...sheet({ show: after, to: 0.5, spot: leaf }, isUpright, size), ...sheet({ show: after, from: 0.5, spot: mirrored(leaf) }, isUpright, size)]);
};

// It falls on its back, faster and faster, and out of sight.
const fall: Passage = (share, before, after, size) => {
  const turn = (PI / 2) * share * share;
  return inside(size, [...after, ...sheet({ show: before, spot: (v) => ({ at: 1 + 0.3 * share ** 4 - (1 - v) * cos(turn), away: (1 - v) * sin(turn), light: 1 - share / 2 }) }, false, size)]);
};

// ---- paper and cloth ----

// The back of a sheet of paper, through which the front is seen a little.
const paperBack = (show: Scene, size: Size): Scene => [group([...show, ...shade(page(size), 0.2, 255)], { transform: [-1, 0, 0, 1, size.width, 0] })];

// A page is rolled up from its outer edge.
const curl = (side: Side): Passage => (share, before, after, size) => {
  const radius = 0.09, edge = 1 - (1 + 1.2 * radius) * soft(share), half = PI * radius;
  const spot = (u: number): Spot => {
    const over = u - edge, turn = over / radius;
    if (over <= 0) return { at: u, away: 0 };
    return over < half ? { at: edge + radius * sin(turn), away: radius * (cos(turn) - 1), light: 1 - 0.35 * sin(turn) } : { at: edge - over + half, away: -2 * radius };
  };
  const { width, height } = size, shadow = { x: side.isForward ? edge * width : (1 - edge) * width - 0.12 * width, y: 0, width: 0.12 * width, height };
  const fades = [{ at: 0, color: [0, 0, 0, 0.45] }, { at: 1, color: [0, 0, 0, 0] }] as const, [from, to] = side.isForward ? [shadow.x, shadow.x + shadow.width] : [shadow.x + shadow.width, shadow.x];
  return inside(size, [
    ...after, { type: 'path', path: rectPath(shadow), fill: { type: 'linear', from: [from, 0], to: [to, 0], stops: fades } },
    ...sheet({ show: before, back: paperBack(before, size), spot: sided(spot, side), bends: 90, isFromEnd: !side.isForward }, true, size),
  ]);
};
// A leaf of an open book: on its back is the new slide's other half.
const leaf = (side: Side): Passage => (share, before, after, size) => {
  const turn = PI * soft(share), { width, height } = size, half = (right: boolean): PathData => rectPath({ x: right ? width / 2 : 0, y: 0, width: width / 2, height });
  const spot = (u: number): Spot => { const bend = turn - 0.5 * sin(turn) * (u - 0.5) * 2; return { at: 0.5 + (u - 0.5) * cos(bend), away: (0.5 - u) * sin(bend), light: 1 - 0.35 * sin(turn) }; };
  return inside(size, [...before, group(after, { clip: half(side.isForward) }), ...sheet({ show: before, back: after, ...(side.isForward ? { from: 0.5 } : { to: 0.5 }), spot: sided(spot, side), bends: 24, isFromEnd: !side.isForward }, true, size)]);
};
// A corner is taken to the one opposite, and the slide off with it.
const peel = (isRight: boolean): Passage => (share, before, after, size) => {
  const { width, height } = size, long = Math.hypot(width, height), [x, y] = [(isRight ? -width : width) / long, -height / long], far = soft(share) * long; // the way it goes, and how far the edge has come
  const [cx, cy] = [(isRight ? width : 0) + x * far, height + y * far], beside = 3 * long;
  const half = (by: number): PathData => [['M', cx - y * beside, cy + x * beside], ['L', cx + y * beside, cy - x * beside], ['L', cx + y * beside + x * by, cy - x * beside + y * by], ['L', cx - y * beside + x * by, cy + x * beside + y * by], ['Z']];
  const reach = 2 * (cx * x + cy * y), over: Matrix = [1 - 2 * x * x, -2 * x * y, -2 * x * y, 1 - 2 * y * y, reach * x, reach * y]; // mirrored at that edge
  return inside(size, [...after, group(before, { clip: half(beside) }), group([...before, ...shade(page(size), 0.2, 255)], { transform: over, clip: half(-beside) })]);
};

const FOLDS = 7;
// Drawn aside like a curtain: `to` is where its folds are gathered.
const drawn = (show: Scene, share: number, size: Size, from: number, to: number, isRight: boolean): Item[] => {
  const at = soft(share), left = (u: number): Spot => {
    const wave = sin(u * 2 * PI * FOLDS);
    return { at: u * (1 - at) - 0.12 * at * at, away: 0.03 * at * (1 + wave), light: 1 - 0.3 * min(1, at * 4) * (0.5 + 0.5 * wave) };
  };
  return sheet({ show, from, to, spot: isRight ? mirrored(left) : left, bends: 70 }, true, size);
};
const curtains: Passage = (share, before, after, size) => inside(size, [...after, ...drawn(before, share, size, 0, 0.5, false), ...drawn(before, share, size, 0.5, 1, true)]);
const drape = (side: Side): Passage => (share, before, after, size) => inside(size, [...after, ...drawn(before, share, size, 0, 1, !side.isForward)]);
// It flutters like a flag and is blown away.
const wind = (side: Side): Passage => (share, before, after, size) => {
  const wave = (u: number): number => 2 * PI * (1.4 * u - 2 * share), high = 0.09 * min(1, share * 3);
  const spot = (u: number): Spot => ({ at: u - 1.3 * share * share, away: high * sin(wave(u)) * (0.3 + u), light: 1 - 0.3 * min(1, share * 3) * (0.5 + 0.5 * cos(wave(u))) });
  return inside(size, [...after, ...sheet({ show: before, spot: sided(spot, side), bends: 80 }, true, size)]);
};
// Folded in the middle, and off it flies.
const plane = (isRight: boolean): Passage => (share, before, after, size) => {
  const fold = 1.35 * soft(within(share * 2)), fly = within(share * 2 - 1) ** 2, by = (isRight ? 1 : -1) * 1.3 * fly;
  const wing = (u: number): Spot => ({ at: 0.5 + (u - 0.5) * cos(fold) + by, away: -abs(u - 0.5) * sin(fold) + 0.5 * soft(within(share * 2)) + 2 * fly, light: u < 0.5 ? 1 : 1 - 0.3 * sin(fold) });
  return inside(size, [...after, ...sheet({ show: before, back: paperBack(before, size), to: 0.5, spot: wing, down: -0.9 * fly }, true, size), ...sheet({ show: before, back: paperBack(before, size), from: 0.5, spot: wing, down: -0.9 * fly }, true, size)]);
};

// ---- pieces ----

// A piece of a slide: its outline, its middle, and how it is moved, turned, scaled and seen.
interface Piece { readonly path: PathData; readonly x: number; readonly y: number; readonly i: number }
interface Look { readonly x?: number; readonly y?: number; readonly degrees?: number; readonly wide?: number; readonly high?: number; readonly opacity?: number; readonly light?: number }

const about = (x: number, y: number, degrees: number, wide: number, high: number): Matrix => [rotation(degrees, x, y), translation(x, y), [wide, 0, 0, high, 0, 0] as const, translation(-x, -y)].reduce(multiply);
const placed = (show: Scene, { path, x, y }: Piece, { x: right = 0, y: down = 0, degrees = 0, wide = 1, high = wide, opacity = 1, light = 1 }: Look): GroupItem[] =>
  (abs(wide) < 0.01 || abs(high) < 0.01 || opacity <= 0 ? [] : [group([...show, ...shade(path, light)], { transform: multiply(translation(right, down), about(x, y, degrees, wide, high)), clip: path, ...(opacity < 1 && { opacity }) })]);

// Tiles that cover the slide: `corners` of each about its middle, in a grid whose every other row is moved by half.
const tiles = ({ width, height }: Size, across: number, down: number, corners: readonly (readonly [number, number])[], isShifted: boolean): Piece[] =>
  Array.from({ length: (down + 1) * (across + 1) }, (_, i) => {
    const row = floor(i / (across + 1)), x = (((i % (across + 1)) + (isShifted && row % 2 ? 0.5 : 0)) * width) / across, y = (row * height) / down;
    return { path: polygon(corners.map(([dx, dy]) => [x + (dx * width) / across, y + (dy * height) / down])), x, y, i };
  });
const DIAMOND = [[0, -1.02], [0.51, 0], [0, 1.02], [-0.51, 0]] as const, HEXAGON = [[0, -0.68], [0.51, -0.34], [0.51, 0.34], [0, 0.68], [-0.51, 0.34], [-0.51, -0.34]] as const;
const SQUARE = [[-0.005, -0.005], [1.005, -0.005], [1.005, 1.005], [-0.005, 1.005]] as const;
const squares = (size: Size, across: number, down: number): Piece[] => tiles(size, across, down, SQUARE, false).filter(({ i }) => (i % (across + 1)) < across && i < down * (across + 1))
  .map((piece) => ({ ...piece, x: piece.x + size.width / across / 2, y: piece.y + size.height / down / 2 }));

// Tiles turn over one after the other, in a wave that goes over the slide.
const glitter = ([x, y]: Way, corners: typeof DIAMOND | typeof HEXAGON): Passage => (share, before, after, size) => {
  const { width, height } = size, all = tiles(size, 16, corners === DIAMOND ? 10 : 12, corners, true);
  const done: PathData[number][] = [], turning = all.flatMap((piece) => {
    const along = (x ? (x > 0 ? piece.x / width : 1 - piece.x / width) : y > 0 ? piece.y / height : 1 - piece.y / height), own = within(share * 3.5 - along * 2 - 0.5 * chance(piece.i));
    if (own >= 1) { done.push(...piece.path); return []; }
    return own > 0 ? [{ piece, own }] : [];
  });
  return inside(size, [
    ...before, group(after, { clip: done }), { type: 'path', path: turning.flatMap(({ piece }) => piece.path), fill: solid([0, 0, 0, 1]) },
    ...turning.flatMap(({ piece, own }) => placed(own < 0.5 ? before : after, piece, { wide: abs(cos(PI * own)), high: 1, light: 0.6 + 0.4 * abs(cos(PI * own)) })),
  ]);
};

// The old slide goes to pieces, and before all are gone the new one comes together, the same way back. `look`: of a piece that is so far gone.
const scattered = (cut: (size: Size) => readonly Piece[], look: (gone: number, piece: Piece, size: Size) => Look): Passage => (share, before, after, size) => {
  const all = cut(size), at = (show: Scene, gone: number): Item[] => (gone < 1 ? all.flatMap((piece) => placed(show, piece, look(gone, piece, size))) : []);
  return inside(size, [...night(size), ...at(before, share * 1.7), ...at(after, (1 - share) * 1.7)]);
};
const honeycomb = scattered((size) => tiles(size, 9, 7, HEXAGON, true), (gone, { x, y, i }, { width, height }) => {
  const own = soft(within(gone * 1.6 - 0.6 * chance(i))), far = 0.5 * own;
  return { x: (x - width / 2) * far, y: (y - height / 2) * far, degrees: 60 * own, wide: 1 - own };
});
const vortex = scattered((size) => squares(size, 16, 9), (gone, { x, y }, { width, height }) => {
  const [dx, dy] = [x - width / 2, y - height / 2], radius = Math.hypot(dx, dy) / Math.hypot(width / 2, height / 2), own = soft(within(gone * 1.6 - 0.6 * (1 - radius))), turn = 1.6 * PI * own;
  return { x: (dx * cos(turn) - dy * sin(turn)) * (1 - own) - dx, y: (dx * sin(turn) + dy * cos(turn)) * (1 - own) - dy, degrees: (turn * 180) / PI, wide: 1 - 0.9 * own, light: 1 - own / 2 };
});
const shred = ({ pattern, dir }: Options): Passage => scattered((size) => (pattern === 'rectangle' ? squares(size, 14, 8) : squares(size, 26, 1)), (gone, { x, y, i }, { width, height }) => {
  const own = within(gone * 1.4 - 0.4 * chance(i)), out = dir === 'out' ? 1.4 : -0.7;
  return { x: (x - width / 2) * own * own * out, y: (y - height / 2) * own * own * out, wide: cos(own * PI * 1.5) * (1 + own * out * 0.5), high: 1 + own * out * 0.5, light: 0.5 + 0.5 * abs(cos(own * PI * 1.5)), opacity: min(1, 3 - 3 * own) };
});

// Splinters: squares whose corners have been pushed about, each cut in two.
const splinters = ({ width, height }: Size): Piece[] => {
  const across = 8, down = 5, corner = (column: number, row: number): readonly [number, number] => {
    const i = row * (across + 1) + column, push = (edge: boolean, from: number): number => (edge ? 0 : (chance(from) - 0.5) * 0.7);
    return [((column + push(column === 0 || column === across, i)) * width) / across, ((row + push(row === 0 || row === down, i + 500)) * height) / down];
  };
  return Array.from({ length: across * down * 2 }, (_, i): Piece => {
    const column = floor(i / 2) % across, row = floor(i / 2 / across), points = i % 2 ? [corner(column, row), corner(column + 1, row + 1), corner(column, row + 1)] : [corner(column, row), corner(column + 1, row), corner(column + 1, row + 1)];
    return { path: polygon(points), x: points.reduce((sum, [x]) => sum + x, 0) / 3, y: points.reduce((sum, [, y]) => sum + y, 0) / 3, i };
  });
};
const breaking = (look: (own: number, piece: Piece, size: Size) => Look): Passage => (share, before, after, size) =>
  inside(size, [...after, ...splinters(size).flatMap((piece) => placed(before, piece, look(share, piece, size)))]);
const fracture = breaking((share, { x, y, i }, { width, height }) => {
  const own = within(share * 1.35 - 0.35 * chance(i + 1000)), out = own * own;
  return { x: (x - width / 2) * out * 0.8, y: (y - height / 2) * out * 0.5 + height * 1.6 * out, degrees: (chance(i) - 0.5) * 300 * own, wide: (1 + out) * cos(own * 4 * chance(i + 300)), high: 1 + out };
});
// Crumpled to a ball, which is thrown away.
const crush = breaking((share, { x, y, i }, { width, height }) => {
  const own = soft(within(share * 1.7)), off = within(share * 2.4 - 1.4) ** 2;
  return { x: (width / 2 - x) * own * 0.85, y: (height / 2 - y) * own * 0.85 + off * height * 0.8, degrees: (chance(i) - 0.5) * 240 * own, wide: 1 - 0.55 * own, light: 1 - 0.5 * own * chance(i + 700) };
});

// A drop has fallen on the slide: the new one is behind the first wave.
const ripple: Passage = (share, before, after, size) => {
  const { width, height } = size, x = width / 2, y = height / 2, most = Math.hypot(x, y), front = share * most * 1.35, WAVES = 14, wide = (0.35 * most) / WAVES;
  const circle = (radius: number): PathData => (radius > 0 ? polygon(Array.from({ length: 48 }, (_, i) => [x + radius * cos((i * PI) / 24), y + radius * sin((i * PI) / 24)] as const)) : []);
  return inside(size, [
    ...before, group(after, { clip: circle(front - WAVES * wide) }),
    ...Array.from({ length: WAVES }, (_, i): Item => {
      const at = front - i * wide, grow = 1 + 0.05 * sin((i / WAVES) * 4 * PI) * (1 - i / WAVES) * (1 - share);
      return group(after, { clip: [...circle(at / grow), ...circle((at - wide - 1) / grow)], clipRule: 'evenodd', transform: about(x, y, 0, grow, grow) });
    }).reverse(),
  ]);
};
// Slides hang on a wheel, upright all the way.
const wheel = ({ isForward }: Side): Passage => (share, before, after, size) => {
  const RADIUS = 2, apart = Math.asin(1.1 / RADIUS), turn = apart * soft(share), to = (isForward ? -1 : 1) * RADIUS;
  const hung = (show: Scene, angle: number): Item => group(show, { transform: translation(to * sin(angle) * size.width, RADIUS * (1 - cos(angle)) * size.height), clip: page(size) });
  return inside(size, [...night(size), hung(before, turn), hung(after, turn - apart)]);
};

const isUpright = ({ dir }: Options): boolean => dir === 'vert';
const isInverse = (options: Options, name: 'invX' | 'invY'): boolean => options[name] === '1' || options[name] === 'true';
const paged = (options: Options): Side => ({ isUpright: true, isForward: !isInverse(options, 'invX') });
const isSaid = (value: string | undefined): boolean => value === '1' || value === 'true';

export const IN_DEPTH: Passages = {
  // 2010
  prism: (options) => (isSaid(options['isContent']) && !isSaid(options['isInverted']) ? card(sideOf(options)) : cube(sideOf(options), isSaid(options['isInverted']))),
  flip: (options) => card(sideOf(options)), switch: (options) => exchange(sideOf(options)), gallery: (options) => passing(sideOf(options), 0.6), conveyor: (options) => passing(sideOf(options), 0),
  doors: (options) => doors(isUpright(options)), window: (options) => shutters(isUpright(options)), ferris: (options) => wheel(sideOf(options)),
  glitter: (options) => glitter(wayOf(options), options['pattern'] === 'hexagon' ? HEXAGON : DIAMOND), honeycomb: () => honeycomb, vortex: () => vortex, shred, ripple: () => ripple,
  // 2013
  fallOver: () => fall, drape: (options) => drape(paged(options)), curtains: () => curtains, wind: (options) => wind(paged(options)), fracture: () => fracture, crush: () => crush,
  peelOff: (options) => peel(!isInverse(options, 'invX')), pageCurlSingle: (options) => curl(paged(options)), pageCurlDouble: (options) => leaf(paged(options)),
  airplane: (options) => plane(!isInverse(options, 'invX')), origami: (options) => plane(isInverse(options, 'invX')),
};
