// The icons of conditional formats, as drawings of 16 by 16. In each set the first is for the lowest values.
import type { Rgba } from '../../../core/color.ts';
import { type Item, type PathData, rectPath, rotation, type Scene, solid } from '../../../core/paint/scene.ts';

const rgb = (hex: string): Rgba => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(1) as unknown as Rgba;
const GREEN = rgb('5CAA4B'), YELLOW = rgb('F2B933'), RED = rgb('D9534A'), GRAY = rgb('7F7F7F'), LIGHT = rgb('D0D0D0');
const PINK = rgb('F3A9A3'), BLACK = rgb('404040');
const BLUE = rgb('4A86C8'), PALE = rgb('C9D6E6'), WHITE = rgb('FFFFFF'), GOLD = rgb('F4C142');

const filled = (path: PathData, color: Rgba): Item => ({ type: 'path', path, fill: solid(color) });
const outlined = (path: PathData, color: Rgba, width = 1): Item => ({ type: 'path', path, stroke: { paint: solid(color), width, join: 'round', cap: 'round' } });
const polygon = (...points: readonly (readonly [number, number])[]): PathData => [...points.map(([x, y], i) => [i ? 'L' : 'M', x, y] as const), ['Z']];
const box = (x: number, y: number, width: number, height: number): PathData => rectPath({ x, y, width, height });

function circle(radius: number, x = 8, y = 8): PathData {
  const k = radius * 0.5523;
  return [
    ['M', x + radius, y], ['C', x + radius, y + k, x + k, y + radius, x, y + radius], ['C', x - k, y + radius, x - radius, y + k, x - radius, y],
    ['C', x - radius, y - k, x - k, y - radius, x, y - radius], ['C', x + k, y - radius, x + radius, y - k, x + radius, y], ['Z'],
  ];
}

// Points right; `turn` is in degrees clockwise.
const arrow = (color: Rgba, turn: number): Scene => [{
  type: 'group', transform: rotation(turn, 8, 8), items: [filled(polygon([1.5, 5.8], [8, 5.8], [8, 2], [14.5, 8], [8, 14], [8, 10.2], [1.5, 10.2]), color)],
}];
const arrows = (colors: readonly Rgba[], turns: readonly number[]): Scene[] => turns.map((turn, i) => arrow(colors[i]!, turn));
const flag = (color: Rgba): Scene => [filled(box(3, 1.5, 1.3, 13), GRAY), filled(polygon([4.3, 2], [13.5, 5.3], [4.3, 8.8]), color)];
const light = (color: Rgba): Scene => [filled(circle(6.2), color)];
const framed = (color: Rgba): Scene => [filled(box(1, 1, 14, 14), BLACK), filled(circle(5.2), color)];

const CHECK: PathData = [['M', 4.4, 8.4], ['L', 7, 11], ['L', 11.8, 5.2]];
const CROSS: PathData = [['M', 5.2, 5.2], ['L', 10.8, 10.8], ['M', 10.8, 5.2], ['L', 5.2, 10.8]];
const exclaim = (color: Rgba): Scene => [filled(box(7.1, 3.8, 1.8, 5.4), color), filled(circle(1.1, 8, 11.4), color)];
const signs: Scene[] = [
  [filled(polygon([8, 1], [15, 8], [8, 15], [1, 8]), RED)], [filled(polygon([8, 1.8], [15, 14], [1, 14]), YELLOW)], [filled(circle(6.4), GREEN)],
];

// As the bars that show how strong a signal is.
const rating = (count: number): Scene => [0, 1, 2, 3].map((i) => filled(box(1.5 + i * 3.4, 11 - i * 3, 2.6, 3.5 + i * 3), i < count ? BLUE : PALE));
const boxes = (count: number): Scene => [[1.5, 8.5], [8.5, 8.5], [1.5, 1.5], [8.5, 1.5]].map(([x, y], i) => filled(box(x!, y!, 6, 6), i < count ? BLUE : PALE));

const quarter = (count: number): Scene => {
  if (count === 4) return [filled(circle(6.4), BLACK)];
  const from = -90, sweep: PathData = [['M', 8, 8], ['L', 8, 1.6], ...Array.from({ length: count * 9 }, (_, i) => {
    const angle = ((from + (i + 1) * 10) * Math.PI) / 180;
    return ['L', 8 + 6.4 * Math.cos(angle), 8 + 6.4 * Math.sin(angle)] as const;
  }), ['Z']];
  return [filled(circle(6.4), WHITE), ...(count ? [filled(sweep, BLACK)] : []), outlined(circle(6.4), BLACK)];
};

const starPoints = (half: boolean): (readonly [number, number])[] => Array.from({ length: half ? 6 : 10 }, (_, i) => {
  const angle = ((half ? 90 : -90) + i * 36) * (Math.PI / 180), radius = (half ? i % 2 : (i + 1) % 2) ? 7 : 2.9;
  return [8 + radius * Math.cos(angle), 8.4 + radius * Math.sin(angle)] as const;
});
const star = (part: 0 | 1 | 2): Scene => [
  filled(polygon(...starPoints(false)), part === 2 ? GOLD : WHITE), ...(part === 1 ? [filled(polygon(...starPoints(true)), GOLD)] : []),
  outlined(polygon(...starPoints(false)), GOLD, 0.8),
];

const UP = -90, DOWN = 90;
const GRAYS = Array<Rgba>(5).fill(GRAY);
const SETS: Readonly<Record<string, () => readonly Scene[]>> = {
  '3Arrows': () => arrows([RED, YELLOW, GREEN], [DOWN, 0, UP]),
  '3ArrowsGray': () => arrows(GRAYS, [DOWN, 0, UP]),
  '3Flags': () => [RED, YELLOW, GREEN].map(flag),
  '3TrafficLights1': () => [RED, YELLOW, GREEN].map(light),
  '3TrafficLights2': () => [RED, YELLOW, GREEN].map(framed),
  '3Signs': () => signs,
  '3Symbols': () => [[...light(RED), outlined(CROSS, WHITE, 1.8)], [...light(YELLOW), ...exclaim(WHITE)], [...light(GREEN), outlined(CHECK, WHITE, 1.8)]],
  '3Symbols2': () => [[outlined(CROSS, RED, 2.6)], exclaim(YELLOW), [outlined(CHECK, GREEN, 2.6)]],
  '3Stars': () => [star(0), star(1), star(2)],
  '3Triangles': () => [[filled(polygon([2, 5], [14, 5], [8, 12]), RED)], [filled(box(2, 6.6, 12, 2.8), YELLOW)], [filled(polygon([2, 11], [14, 11], [8, 4]), GREEN)]],
  '4Arrows': () => arrows([RED, YELLOW, YELLOW, GREEN], [DOWN, 45, -45, UP]),
  '4ArrowsGray': () => arrows(GRAYS, [DOWN, 45, -45, UP]),
  '4RedToBlack': () => [BLACK, LIGHT, PINK, RED].map(light),
  '4Rating': () => [1, 2, 3, 4].map(rating),
  '4TrafficLights': () => [BLACK, RED, YELLOW, GREEN].map(light),
  '5Arrows': () => arrows([RED, YELLOW, YELLOW, YELLOW, GREEN], [DOWN, 45, 0, -45, UP]),
  '5ArrowsGray': () => arrows(GRAYS, [DOWN, 45, 0, -45, UP]),
  '5Rating': () => [0, 1, 2, 3, 4].map(rating),
  '5Quarters': () => [0, 1, 2, 3, 4].map(quarter),
  '5Boxes': () => [0, 1, 2, 3, 4].map(boxes),
};
export const ICON_SETS: readonly string[] = Object.keys(SETS);

const drawn = new Map<string, readonly Scene[]>();

// An icon with its top left at a place.
export function iconScene(set: string, icon: number, x: number, y: number, size: number): Scene {
  let scenes = drawn.get(set);
  if (!scenes) drawn.set(set, (scenes = SETS[set]?.() ?? []));
  const items = scenes[icon];
  return items ? [{ type: 'group', items, transform: [size / 16, 0, 0, size / 16, x, y] }] : [];
}
