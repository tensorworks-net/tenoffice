// What the strokes of a shape lie on: its page, or something that is filled. Those that lie on a filling are to be seen on it in
// every theme, also in one that has the same color for lines and for what is filled.
import type { Draw, Part, Piece } from './build.ts';
import { stepsOf, type At } from './outline.ts';

type Spot = readonly [x: number, y: number];
interface Area { readonly round?: readonly [x: number, y: number, across: number, down: number]; readonly corners: readonly Spot[]; readonly isStrong: boolean }
interface Lying { readonly fill?: Part['fill']; readonly draw?: Draw; readonly box?: Part['box'] }

const piecesOf = (draw: Draw = []): readonly Piece[] => ([draw].flat() as readonly (string | Piece)[]).map((one) => (typeof one === 'string' ? { path: one } : one));
const isLine = ({ path }: Piece): boolean => path.startsWith('-');
const isStrong = (fill: Part['fill'] = 'fill'): boolean => fill === 'fill' || fill === 'soft', isInk = (fill: Part['fill']): boolean => fill === 'line' || fill === 'open';

// The middle of each stroke, for its ends touch what is beside it. Places that are formulas say nothing.
function strokesOf(path: string, [dx, dy]: Spot): Spot[] {
  const all: Spot[] = [], put = (x: At, y: At): void => { if (typeof x === 'number' && typeof y === 'number') all.push([x + dx, y + dy]); };
  let from: readonly [At, At] | undefined;
  for (const step of stepsOf(path)) {
    if (step[0] === 'Z') continue;
    if (step[0] === 'O' || step[0] === 'W') { put(step[1], step[2]); continue; }
    const to = [step.at(-2)!, step.at(-1)!] as readonly [At, At];
    if (step[0] !== 'M' && from && from.every((one) => typeof one === 'number') && to.every((one) => typeof one === 'number')) put(((from[0] as number) + (to[0] as number)) / 2, ((from[1] as number) + (to[1] as number)) / 2);
    from = to;
  }
  return all;
}

const isAt = (all: readonly At[]): all is readonly number[] => all.every((one) => typeof one === 'number');
function areaOf(path: string, [dx, dy]: Spot, strong: boolean): Area | undefined {
  const corners: Spot[] = [];
  for (const step of stepsOf(path)) {
    if (step[0] === 'Z') continue;
    const [name, ...places] = step;
    if (!isAt(places)) continue;
    const [x, y, across, along] = places as [number, number, number, number];
    if (name === 'O' || name === 'W') return { round: [x + dx, y + dy, across, name === 'O' ? along : across], corners: [[x + dx - across, y + dy], [x + dx + across, y + dy]], isStrong: strong };
    const from = corners.at(-1), through = [from, ...Array.from({ length: places.length / 2 }, (_, i): Spot => [places[2 * i]! + dx, places[2 * i + 1]! + dy])].filter((one) => one !== undefined);
    // Three places on a curve say enough of where it goes
    for (const t of name === 'C' || name === 'Q' ? [0.25, 0.5, 0.75] : []) if (from) corners.push(alongCurve(through, t));
    corners.push(through.at(-1)!);
  }
  return corners.length > 1 ? { corners, isStrong: strong } : undefined;
}
// By halving, as de Casteljau did.
const alongCurve = (all: readonly Spot[], t: number): Spot => (all.length === 1 ? all[0]! : alongCurve(all.slice(1).map(([x, y], i): Spot => [all[i]![0] + (x - all[i]![0]) * t, all[i]![1] + (y - all[i]![1]) * t]), t));

function holds({ round, corners }: Area, [x, y]: Spot): boolean {
  if (round) return ((x - round[0]) / round[2]) ** 2 + ((y - round[1]) / round[3]) ** 2 < 1;
  let isIn = false;
  for (const [i, [ax, ay]] of corners.entries()) { const [bx, by] = corners.at(i - 1)!; if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) isIn = !isIn; }
  return isIn;
}

// Whether something is on what is filled with the color of the shape, by what lies uppermost there.
const isStrongAt = (spot: Spot, areas: readonly Area[]): boolean => areas.findLast((area) => holds(area, spot))?.isStrong ?? false;
// Most of a line, or any of the edge of something that is itself filled.
const isOn = (spots: readonly Spot[], areas: readonly Area[]): boolean => spots.filter((spot) => isStrongAt(spot, areas)).length > spots.length / 2;
const isOver = (own: readonly Area[], areas: readonly Area[]): boolean => own.some(({ corners }) => corners.some((spot, i) => isStrongAt(spot, areas) || isStrongAt(alongCurve([corners.at(i - 1)!, spot], 0.5), areas)));

const cornerOf = ({ box }: Lying): Spot => [box?.[0] ?? 0, box?.[1] ?? 0];
const areasOf = (one: Lying): readonly Area[] => (one.fill === 'none' ? [] : piecesOf(one.draw).flatMap((piece) => { const area = isLine(piece) ? undefined : areaOf(piece.path, cornerOf(one), isStrong(one.fill)); return area ? [area] : []; }));

// How many of the strokes that a shape has beside its outline lie within that. Of something in two pieces, the edge of the second is one.
export function strokesWithin(one: Lying): 'none' | 'some' | 'all' {
  if (!isStrong(one.fill)) return 'none';
  const before: Area[] = [], found: boolean[] = [];
  for (const piece of piecesOf(one.draw)) {
    const area = isLine(piece) ? undefined : areaOf(piece.path, [0, 0], true);
    if (!area) found.push(...strokesOf(piece.path, [0, 0]).map((spot) => isStrongAt(spot, before))); else { if (isOver([area], before)) found.push(true); before.push(area); }
  }
  return found.length && found.every(Boolean) ? 'all' : found.some(Boolean) ? 'some' : 'none';
}

// The parts of a shape, each with whether it lies on a filling. Lines of one part of which some do and some do not become two.
export function partsOn(whole: Lying, parts: readonly Part[]): readonly { readonly part: Part; readonly isOnFill: boolean }[] {
  const areas = [...areasOf(whole)];
  return parts.flatMap((part) => {
    const own = areasOf(part), corner = cornerOf(part), below = [...areas];
    areas.push(...own);
    if (own.length) return [{ part, isOnFill: ((isStrong(part.fill) || isInk(part.fill)) && isOver(own, below)) || strokesWithin(part) === 'all' }];
    const strokes = piecesOf(part.draw).flatMap(({ path, ...how }): Piece[] => path.split(/(?=M(?![^{]*\}))/).filter((one) => one !== '-').map((one) => ({ ...how, path: one.startsWith('-') ? one : `-${one}` })));
    const on = strokes.map(({ path }) => isOn(strokesOf(path, corner), below)), isMixed = on.includes(true) && on.includes(false) && part.label === undefined && !part.user;
    if (!isMixed) return [{ part, isOnFill: on.filter(Boolean).length > on.length / 2 }];
    return [true, false].map((isOnFill) => ({ part: { ...part, draw: strokes.filter((_, i) => on[i] === isOnFill) }, isOnFill }));
  });
}
