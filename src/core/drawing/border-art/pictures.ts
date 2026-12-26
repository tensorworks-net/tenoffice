// Motifs that stand upright all around a page. They are drawn after the names that files have for them and are no copies of
// Word's own, which are not in the files.
import { area, around, box, dot, frame, inTint, line, mirrored, ring, shifted, star, type Mark } from './shapes.ts';

const RED = 'C62828', GREEN = '3B8132', BROWN = '7A4A24', YELLOW = 'F4C430', ORANGE = 'E8741E', BLUE = '2F6DB5', PINK = 'E88BA8', PURPLE = '7B4FA0';
const GRAY = '8A8A8A', LIGHT = 'D0D0D0', WHITE = 'FFFFFF', CREAM = 'F6E7C8', SKIN = 'E9B98C', SKY = 'A9D3EE', INK = '';

const HEART = 'M10 18C4 13 1 10 1 6.5C1 3.5 3.2 2 5.5 2C7.5 2 9.3 3.2 10 5C10.7 3.2 12.5 2 14.5 2C16.8 2 19 3.5 19 6.5C19 10 16 13 10 18Z';
const LEAF = 'M10 2C15 6 15 13 10 18C5 13 5 6 10 2Z', DROP = 'M10 2C14 8 16 10 16 13C16 16.5 13 18 10 18C7 18 4 16.5 4 13C4 10 6 8 10 2Z';
const leaf = (tint: string): Mark[] => [area(tint, LEAF), line('2A5E24', 0.6, 'M10 4L10 17')];
const flower = (petals: number, tint: string, middle: string, long = 4.6, wide = 2.6): Mark[] =>
  [...around(petals, 10, 10, [dot(tint, 10, 10 - long, wide, long * 0.85)]), dot(middle, 10, 10, 2.4)];
const balloon = (tint: string, x: number, y: number): Mark[] => [line(GRAY, 0.4, `M${x} ${y + 4}L10 19`), dot(tint, x, y, 3.4, 4.2), dot(WHITE, x - 1.1, y - 1.5, 0.8, 1.1)];
const person = (tint: string, up = false, hat = ''): Mark[] => [
  dot(SKIN, 10, 5, 2.6), ...(hat ? [area(hat, 'M6 4L14 4 12 1 8 1Z')] : []), area(tint, 'M7 8L13 8 14 14 12.4 14 12 19 8 19 7.6 14 6 14Z'),
  line(SKIN, 1.5, up ? 'M7 9L3.5 4M13 9L16.5 4' : 'M7 9L5 14M13 9L15 14'),
];
const snow = (arms: number, width: number): Mark[] => around(arms, 10, 10, [line(BLUE, width, 'M10 10L10 1.5M10 5L7.6 2.8M10 5L12.4 2.8')]);
const firework = (tints: readonly string[]): Mark[] => tints.flatMap((tint, i) => around(6, 10, 10, [line(tint, 1, 'M10 7L10 2'), dot(tint, 10, 1.6, 0.8)], (i * 60) / tints.length));
const globe = (from: number): Mark[] => [dot(SKY, 10, 10, 8.4), area(GREEN, from === 0 ? 'M5 5C9 3 11 5 10 8C8 10 9 13 7 15C4 13 3 9 5 5ZM12 10C15 9 17 11 16 14C14 16 12 14 12 10Z'
  : from === 1 ? 'M8 4C13 3 16 6 15 9C12 9 13 13 11 16C8 14 9 11 7 9C6 7 6 5 8 4Z' : 'M4 7C8 5 14 4 17 8C16 12 12 10 11 13C8 13 6 11 4 11Z'), ring(BLUE, 0.7, 10, 10, 8.4)];
const cup = (tint: string): Mark[] => [area(tint, 'M3 6L15 6 14 15C13 18 5 18 4 15Z'), ring(tint, 1.4, 15.5, 10, 2.6, 3), box(tint, 2, 17.4, 14, 1.2)];
const tree = (tint: string): Mark[] => [box(BROWN, 8.8, 15.5, 2.4, 3.5), area(tint, 'M10 1L14.5 7 12.8 7 16 11.5 14 11.5 18 16 2 16 6 11.5 4 11.5 7.2 7 5.5 7Z')];
const palm = (tint: string, trunk: string): Mark[] => [line(trunk, 1.6, 'M10 19C9.5 14 10.5 10 11 7'),
  ...[0, 55, 110, -55, -110].flatMap((turn) => around(1, 11, 7, [area(tint, 'M11 7C9 4 9.5 2 11 0C12.5 2 13 4 11 7Z')], turn))];
const fish: Mark[] = [area(ORANGE, 'M2 10C5 4 11 4 15 10C11 16 5 16 2 10ZM14 10L19 5.5 19 14.5Z'), dot(WHITE, 5.5, 8.8, 1.1), dot(INK, 5.4, 8.8, 0.5), line(WHITE, 0.8, 'M9 6.4C10.5 9 10.5 11 9 13.6')];
const bird = (tint: string): Mark[] => [area(tint, 'M1 7C5 3 8 4 10 9C12 4 15 3 19 7C15 6 12.5 8 10 13C7.5 8 5 6 1 7Z')];
const moon = (tint: string): Mark[] => [area(tint, 'M13 1.5C6 2 2.5 6 2.5 10.5C2.5 15 6 18.5 13 18.5C8.5 16 7 13.5 7 10C7 6.5 8.5 4 13 1.5Z')];
const pin = (tint: string): Mark[] => [line(GRAY, 1, 'M10 11L10 19'), dot(tint, 10, 5, 3.6), area(tint, 'M7 9.5L13 9.5 14.5 12 5.5 12Z')];
const note = (tint: string): Mark[] => [area(tint, 'M2 4L18 4 18 15 14 19 2 19Z'), area(LIGHT, 'M18 15L14 15 14 19Z')];
const pumpkin: Mark[] = [box(GREEN, 9, 1.5, 2, 3.5), dot(ORANGE, 5.8, 11.5, 4.3, 6), dot(ORANGE, 14.2, 11.5, 4.3, 6), dot('F08A33', 10, 11.5, 4.6, 6.6),
  area(INK, 'M6 10L8.6 10 7.3 7.5ZM11.4 10L14 10 12.7 7.5ZM5.5 13L14.5 13 12.5 15.8 11 14.2 10 15.8 9 14.2 7.5 15.8Z')];
const house: Mark[] = [box(CREAM, 4, 9, 12, 9.5), area(RED, 'M2 9.5L10 2 18 9.5Z'), box(BROWN, 8.6, 12.5, 2.8, 6), box(SKY, 5.2, 11, 2.2, 2.4), box(SKY, 12.6, 11, 2.2, 2.4)];
const cone: Mark[] = [area('D59A4E', 'M5 9.5L15 9.5 10 19.5Z'), dot(PINK, 7.4, 7.2, 3.2), dot(CREAM, 12.6, 7.2, 3.2), dot('8A5A35', 10, 4.2, 3.3)];
const triangle = (tint: string, turn = 0): Mark[] => [star(tint, 3, 10, 11, 9, undefined, turn)];
const clock: Mark[] = [dot(CREAM, 10, 10, 8.4), ring(INK, 1.2, 10, 10, 8.4), line(INK, 1.1, 'M10 5L10 10 13.5 12')];
const bottle: Mark[] = [area('2F5D34', 'M8 1L12 1 12 6C14.5 8 14.5 9 14.5 11L14.5 19 5.5 19 5.5 11C5.5 9 5.5 8 8 6Z'), box(YELLOW, 7.8, 1, 4.4, 3.4), box(CREAM, 5.5, 11.5, 9, 4)];
const glass: Mark[] = [area(SKY, 'M4 2L16 2C16 8 13 11 10.6 11L10.6 17 14 18.5 6 18.5 9.4 17 9.4 11C7 11 4 8 4 2Z'), area(RED, 'M4.6 5L15.4 5C14.4 8.5 12 10 10 10C8 10 5.6 8.5 4.6 5Z')];

export const PICTURES: Readonly<Record<string, () => readonly Mark[]>> = {
  apples: () => [area(RED, 'M10 6C7 3.5 2 5 2 10.5C2 15 5.5 19 8 19C9 19 9.4 18.5 10 18.5C10.6 18.5 11 19 12 19C14.5 19 18 15 18 10.5C18 5 13 3.5 10 6Z'), line(BROWN, 1.2, 'M10 6C10 4 10.5 2.5 11.5 1.5'), area(GREEN, 'M11 4C12.5 1.5 15 1.5 16.5 2C15.5 4.5 13 5 11 4Z')],
  babyPacifier: () => [ring(BLUE, 1.8, 10, 15, 3.6), dot(PINK, 10, 10, 7, 2.6), dot('E3C08B', 10, 5, 2.8, 3.8)],
  babyRattle: () => [line(PINK, 2, 'M10 10L16.5 17.5'), dot(BLUE, 7, 6.5, 5.2), dot(YELLOW, 7, 6.5, 2.4), ring(PINK, 1.2, 17, 18, 1.5)],
  balloons3Colors: () => [...balloon(RED, 5.5, 6), ...balloon(YELLOW, 14.5, 6), ...balloon(BLUE, 10, 5)],
  balloonsHotAir: () => [area(RED, 'M10 1C15.5 1 18 4.5 17 8.5C16 12 13 13 12 14.5L8 14.5C7 13 4 12 3 8.5C2 4.5 4.5 1 10 1Z'), area(YELLOW, 'M10 1C12 1 13 5 12.6 9L11 14.5 9 14.5 7.4 9C7 5 8 1 10 1Z'), box(BROWN, 8, 16, 4, 3)],
  bats: () => [area(INK, 'M10 7L8.8 5 8.4 8C5 5 2 6 0.5 8.5C3 8 4 9 4.5 11C6 10 7.5 10.5 8 12.5C9 12 9.5 13 10 14.5C10.5 13 11 12 12 12.5C12.5 10.5 14 10 15.5 11C16 9 17 8 19.5 8.5C18 6 15 5 11.6 8L11.2 5Z')],
  birds: () => [area(BLUE, 'M2 9C4 5 8 5 11 8L19 5C17 12 13 16 7 15.5C5 15 4 13 4.4 11Z'), area(YELLOW, 'M2 9L0.5 10.5 4.4 11Z'), dot(WHITE, 5.4, 8.6, 0.8)],
  birdsFlight: () => bird(INK),
  cabins: () => [...house, line(GRAY, 1.6, 'M14.5 3L14.5 6')],
  cakeSlice: () => [area(CREAM, 'M2 9L18 6 18 17 2 17Z'), area(PINK, 'M2 9L14 3 18 6ZM2 12L18 10.6 18 12.8 2 14Z'), dot(RED, 13.5, 3.2, 1.6)],
  candyCorn: () => [area(YELLOW, 'M3 18C2 15.5 2.6 14 3.6 13L16.4 13C17.4 14 18 15.5 17 18Z'), area(ORANGE, 'M3.6 13L7 6.5 13 6.5 16.4 13Z'), area(CREAM, 'M7 6.5C8.5 3.5 9 2 10 2C11 2 11.5 3.5 13 6.5Z')],
  champagneBottle: () => bottle,
  christmasTree: () => [...tree(GREEN), dot(RED, 8, 9, 1), dot(YELLOW, 12, 12.5, 1), dot(BLUE, 7, 14, 1), dot(RED, 13, 15, 0.9), star(YELLOW, 5, 10, 2, 2.2, 1)],
  clocks: () => clock,
  compass: () => [ring(INK, 0.8, 10, 10, 8.6), star(GRAY, 4, 10, 10, 6, 2, 45), star(RED, 4, 10, 10, 8.4, 2), dot(WHITE, 10, 10, 1)],
  confetti: () => [box(RED, 3, 3, 3), box(BLUE, 12, 2, 3), box(YELLOW, 8, 8, 3), box(GREEN, 2, 13, 3), box(PURPLE, 14, 12, 3), dot(ORANGE, 9, 16, 1.6)],
  confettiGrays: () => [box(GRAY, 3, 3, 3), box(LIGHT, 12, 2, 3), box('555555', 8, 8, 3), box(LIGHT, 2, 13, 3), box(GRAY, 14, 12, 3), dot('555555', 9, 16, 1.6)],
  confettiOutline: () => [frame(INK, 0.7, 3, 3, 3), frame(INK, 0.7, 12, 2, 3), frame(INK, 0.7, 8, 8, 3), frame(INK, 0.7, 2, 13, 3), frame(INK, 0.7, 14, 12, 3), ring(INK, 0.7, 9, 16, 1.6)],
  confettiStreamers: () => [line(RED, 1.2, 'M2 4C5 1 6 7 9 4C12 1 12 7 15 4'), line(BLUE, 1.2, 'M4 16C7 13 8 19 11 16C14 13 15 18 18 15'), box(YELLOW, 4, 9, 2.6), dot(GREEN, 14, 10, 1.6), box(PURPLE, 9, 9, 2.4)],
  confettiWhite: () => [box(INK, 0, 0, 20), box(WHITE, 3, 3, 3), box(WHITE, 12, 2, 3), box(WHITE, 8, 8, 3), box(WHITE, 2, 13, 3), box(WHITE, 14, 12, 3), dot(WHITE, 9, 16, 1.6)],
  creaturesButterfly: () => [dot(ORANGE, 5.4, 6.8, 4.2, 4.6), dot(ORANGE, 14.6, 6.8, 4.2, 4.6), dot(YELLOW, 6.4, 14, 3, 3.4), dot(YELLOW, 13.6, 14, 3, 3.4), line(INK, 1.6, 'M10 5L10 17'), line(INK, 0.6, 'M10 5L7.5 1.5M10 5L12.5 1.5')],
  creaturesFish: () => fish,
  creaturesInsects: () => [line(INK, 0.8, 'M6 7L2 5M5.5 10.5L1.5 10.5M6 14L2 17M14 7L18 5M14.5 10.5L18.5 10.5M14 14L18 17'), dot(INK, 10, 5, 2.6), dot(GREEN, 10, 12, 4.4, 6), line(INK, 0.7, 'M10 6.5L10 18')],
  creaturesLadyBug: () => [dot(INK, 10, 5, 3.2), dot(RED, 10, 11.5, 6.6, 6.8), line(INK, 0.9, 'M10 5L10 18'), dot(INK, 6.8, 10, 1.3), dot(INK, 13.2, 10, 1.3), dot(INK, 7.6, 14.5, 1.2), dot(INK, 12.4, 14.5, 1.2)],
  cup: () => cup(INK),
  earth1: () => globe(0),
  earth2: () => globe(1),
  earth3: () => globe(2),
  eggsBlack: () => [area(INK, DROP), line(WHITE, 1, 'M5 12L7 10 9 12 11 10 13 12 15 10')],
  fans: () => shifted([...[-60, -30, 0, 30, 60].flatMap((turn, i) => around(1, 10, 17, [area(i % 2 ? CREAM : RED, 'M10 17L6.6 3.5C8.5 2.6 11.5 2.6 13.4 3.5Z')], turn)), dot(BROWN, 10, 17, 1.4)], 2.4, 2.4, 0.76),
  firecrackers: () => [area(RED, 'M6 6L14 6 14 19 6 19Z'), box(YELLOW, 6, 8, 8, 1.6), box(YELLOW, 6, 15.4, 8, 1.6), line(GRAY, 0.8, 'M10 6C10 3 12 3.5 13 2.5'), star(YELLOW, 6, 14.5, 2.5, 2.4, 1)],
  flowersBlockPrint: () => [box(INK, 0.5, 0.5, 19), ...inTint(flower(4, WHITE, WHITE, 4.4, 2.8), WHITE), dot(INK, 10, 10, 1.6)],
  flowersDaisies: () => [...flower(10, WHITE, YELLOW, 5, 1.5), ...around(10, 10, 10, [ring(GRAY, 0.4, 10, 5, 1.5, 4.2)]), dot(YELLOW, 10, 10, 2.8)],
  flowersModern1: () => [line(GREEN, 1.4, 'M10 10L10 19.5'), ...flower(5, PURPLE, YELLOW, 4, 2.6)],
  flowersModern2: () => [line(GREEN, 1.2, 'M10 9L10 19.5'), area(GREEN, 'M10 17C7 17 5 15 4.5 12.5C8 12.5 10 14 10 17Z'), area(RED, 'M4 3L7.5 5.5 10 1.5 12.5 5.5 16 3C16 8.5 13.5 11 10 11C6.5 11 4 8.5 4 3Z')],
  flowersPansy: () => [dot(PURPLE, 6.4, 6.2, 4.4), dot(PURPLE, 13.6, 6.2, 4.4), dot(YELLOW, 5.6, 12, 4), dot(YELLOW, 14.4, 12, 4), dot(YELLOW, 10, 14.4, 4.4), dot('4A2B68', 10, 11, 2.4)],
  flowersRedRose: () => [line(GREEN, 1.4, 'M10 11L10 19.5'), area(GREEN, 'M10 17C13 17 15 15.4 15.4 13C12 13 10 14.4 10 17Z'), dot(RED, 10, 6.6, 5.6), line('8E1717', 0.9, 'M7 6C8 3.5 12 3.5 13 6C13 9 8.5 9.5 8.4 7C8.6 5.4 11 5.6 11 7')],
  flowersRoses: () => [area(GREEN, 'M1.5 14C4 10 8 12 8 16C5 18 2.5 17 1.5 14ZM18.5 14C16 10 12 12 12 16C15 18 17.5 17 18.5 14Z'), dot(PINK, 10, 8.4, 6.6), line('B54F70', 0.9, 'M6 8C7 4.5 13 4.5 14 8C14 12 8 12.5 7.8 9C8 7 11.4 7 11.4 9')],
  flowersTeacup: () => [...cup(BLUE), ...shifted(flower(5, PINK, YELLOW), 4.2, 0, 0.45)],
  flowersTiny: () => [...shifted(flower(5, BLUE, YELLOW), 0.5, 0.5, 0.45), ...shifted(flower(5, PINK, YELLOW), 10, 9.5, 0.45), ...shifted(leaf(GREEN), 11, 1, 0.35), ...shifted(leaf(GREEN), 2, 11, 0.35)],
  gems: () => [area('7FC8E8', 'M5 3L15 3 19 8 10 18 1 8Z'), area('BFE6F5', 'M5 3L10 8 1 8ZM15 3L19 8 10 8Z'), line(BLUE, 0.6, 'M1 8L19 8M5 3L10 8 15 3M10 8L10 18')],
  gingerbreadMan: () => [dot('B87333', 10, 4.6, 3.6), area('B87333', 'M7 8L13 8 18 9.5 17.5 12 13 11.6 13 14 15.5 18.5 12.5 19.5 10 15.5 7.5 19.5 4.5 18.5 7 14 7 11.6 2.5 12 2 9.5Z'), dot(WHITE, 8.8, 4.2, 0.6), dot(WHITE, 11.2, 4.2, 0.6), dot(RED, 10, 9.6, 0.7), dot(RED, 10, 12, 0.7)],
  heartBalloon: () => [line(GRAY, 0.5, 'M10 14C9 16 11 17.5 10 19.5'), ...shifted([area(RED, HEART)], 1.4, 0, 0.86)],
  heartGray: () => [area(GRAY, HEART)],
  hearts: () => [area(RED, HEART)],
  heebieJeebies: () => [area(PURPLE, 'M10 1C15 1 17 5 17 9L17 19 14.6 16.6 12.4 19 10 16.6 7.6 19 5.4 16.6 3 19 3 9C3 5 5 1 10 1Z'), dot(WHITE, 7.4, 7.6, 1.9), dot(WHITE, 12.6, 7.6, 1.9), dot(INK, 7.8, 8, 0.8), dot(INK, 13, 8, 0.8)],
  holly: () => [area(GREEN, 'M10 12C8 12 7 10 5 10.6C5 8.6 2.5 8.6 1 6.5C3.5 6.5 4 4.5 6 5C6.5 3.4 8 3 9.4 3C8.6 5 11 8 10 12Z'), area(GREEN, 'M10 12C12 12 13 10 15 10.6C15 8.6 17.5 8.6 19 6.5C16.5 6.5 16 4.5 14 5C13.5 3.4 12 3 10.6 3C11.4 5 9 8 10 12Z'), dot(RED, 8, 14, 2.1), dot(RED, 12, 14, 2.1), dot(RED, 10, 17, 2.1)],
  houseFunky: () => [area(YELLOW, 'M4 9L15 7.5 16.5 18.5 3 18.5Z'), area(PURPLE, 'M1.5 9.8L8 1.5 18 7.2Z'), area(RED, 'M8 18.5L8.4 12 11.6 11.6 12 18.5Z'), box(SKY, 5, 11, 2, 2.4)],
  iceCreamCones: () => cone,
  lightBulb: () => [dot(YELLOW, 10, 7.6, 6), area(YELLOW, 'M6.6 11.5L13.4 11.5 12.4 15 7.6 15Z'), box(GRAY, 7.6, 15, 4.8, 3), line(ORANGE, 0.8, 'M8 9L9.2 7 10.8 9 12 7')],
  lightning1: () => [area(YELLOW, 'M11 1L3 11 8.6 11 6 19 17 8 11 8 15 1Z')],
  lightning2: () => [area(INK, 'M11 1L3 11 8.6 11 6 19 17 8 11 8 15 1Z')],
  mapPins: () => [area(RED, 'M10 19C5.5 13 4 10.5 4 7.4C4 4 6.6 1.4 10 1.4C13.4 1.4 16 4 16 7.4C16 10.5 14.5 13 10 19Z'), dot(WHITE, 10, 7.4, 2.4)],
  mapleLeaf: () => [area(RED, 'M10 1L12 5 14.4 4 13.6 9 17 6.4 17.6 8.4 19.4 8.6 16.4 12 17 13.6 11 13.8 10.6 19 9.4 19 9 13.8 3 13.6 3.6 12 0.6 8.6 2.4 8.4 3 6.4 6.4 9 5.6 4 8 5Z')],
  mapleMuffins: () => [area('B87333', 'M5 10L15 10 13.6 18.6 6.4 18.6Z'), line(CREAM, 0.6, 'M7.4 11L8 18M10 11L10 18M12.6 11L12 18'), area('8A5A35', 'M3 10C2 6.5 5 6 6 4.4C8 1.8 12 1.8 14 4.4C15 6 18 6.5 17 10Z'), area(RED, 'M10 3L11 5 13 5.6 10 8 7 5.6 9 5Z')],
  moons: () => moon(YELLOW),
  musicNotes: () => [area(INK, 'M7 3L17 1 17 4 7 6Z'), box(INK, 7, 3, 1.3, 12.5), box(INK, 15.7, 2, 1.3, 11.5), dot(INK, 5.4, 15.8, 2.9, 2.2), dot(INK, 14.1, 13.8, 2.9, 2.2)],
  packages: () => [box(BLUE, 2.5, 7, 15, 11.5), box(YELLOW, 8.6, 7, 2.8, 11.5), box(BLUE, 1.6, 5.4, 16.8, 3.4), ring(YELLOW, 1.4, 7, 3.4, 2.6, 1.8), ring(YELLOW, 1.4, 13, 3.4, 2.6, 1.8)],
  palmsBlack: () => palm(INK, INK),
  palmsColor: () => palm(GREEN, BROWN),
  paperClips: () => [line(GRAY, 1.1, 'M13 5L13 14C13 18 7 18 7 14L7 5C7 1.4 15.4 1.4 15.4 5L15.4 14')],
  partyFavor: () => [area(RED, 'M6 7L14 7 14 13 6 13Z'), area(YELLOW, 'M6 10L1 5.5 1 14.5ZM14 10L19 5.5 19 14.5Z'), star(WHITE, 5, 10, 10, 2.4, 1)],
  partyGlass: () => glass,
  pencils: () => [area(YELLOW, 'M7 1.5L13 1.5 13 13 7 13Z'), box(PINK, 7, 1.5, 6, 2.4), area(CREAM, 'M7 13L13 13 10 19Z'), area(INK, 'M9 17L11 17 10 19Z')],
  people: () => person(BLUE),
  peopleWaving: () => person(RED, true),
  peopleHats: () => person(GREEN, false, BROWN),
  poinsettias: () => [...around(4, 10, 10, [area(GREEN, 'M10 10C7.5 6 8.5 3 10 0.6C11.5 3 12.5 6 10 10Z')], 45), ...around(6, 10, 10, [area(RED, 'M10 10C7.6 6.6 8.4 4 10 1.8C11.6 4 12.4 6.6 10 10Z')]), dot(YELLOW, 10, 10, 1.6)],
  postageStamp: () => [box(CREAM, 2, 1, 16, 18), ...[3, 6.5, 10, 13.5, 17].flatMap((at) => [dot(WHITE, at, 1, 1), dot(WHITE, at, 19, 1), dot(WHITE, 2, at + 0.6, 1), dot(WHITE, 18, at + 0.6, 1)]), box(BLUE, 5, 4.5, 10, 11), area(WHITE, 'M5 15.5L9 9 11 12 12.4 10.4 15 15.5Z')],
  pumpkin1: () => pumpkin,
  pushPinNote1: () => [...note(YELLOW), ...shifted(pin(RED), 5, 0, 0.5)],
  pushPinNote2: () => [...note(SKY), ...shifted(pin(GREEN), 5, 0, 0.5)],
  safari: () => [dot('D9A13B', 10, 10, 8), ...around(12, 10, 10, [area('8A5A35', 'M8 3.6L10 0.4 12 3.6Z')]), dot(CREAM, 10, 12.6, 3.4, 2.8), dot(INK, 7, 8.6, 1), dot(INK, 13, 8.6, 1), area(INK, 'M8.8 11L11.2 11 10 12.6Z')],
  scaredCat: () => [area(INK, 'M2 19L4 10C4 5 9 4 11 6.5L12 3 13.6 5 15.6 5 17 3 17.4 8C17 10 15.6 11 14.4 11L14.6 19 12.8 19 12 13 7 13 5 19ZM4 11C1 9 1.4 5 3 2.6L4 3.4C3 5.4 3 7.4 5 9Z'), dot(YELLOW, 13.8, 7.2, 0.6), dot(YELLOW, 15.8, 7.2, 0.6)],
  shorebirdTracks: () => [...shifted([line(INK, 1.4, 'M10 18L10 6M10 10L4 3M10 10L16 3M10 10L10 2')], 0, 8, 0.55), ...shifted([line(INK, 1.4, 'M10 18L10 6M10 10L4 3M10 10L16 3M10 10L10 2')], 9, 0, 0.55)],
  skyrocket: () => [area(RED, 'M10 1C13.5 4 14 8 13 14L7 14C6 8 6.5 4 10 1Z'), dot(SKY, 10, 7, 1.8), area(BLUE, 'M7 10L3.5 15 7 14ZM13 10L16.5 15 13 14Z'), area(ORANGE, 'M8 14.6L12 14.6 10 19.6Z')],
  snowflakeFancy: () => [...snow(8, 0.8), ring(BLUE, 0.8, 10, 10, 2.4)],
  snowflakes: () => snow(6, 1.1),
  sombrero: () => [dot('D9A13B', 10, 14, 9.4, 3.4), area('E8B95A', 'M5.5 13.6C5.5 6 8 3.4 10 3.4C12 3.4 14.5 6 14.5 13.6Z'), area(RED, 'M5.6 11.4L14.4 11.4 14.5 13.8 5.5 13.8Z')],
  stars: () => [star(YELLOW, 5, 10, 10.6, 9.4, 3.8)],
  stars3d: () => [star(YELLOW, 5, 10, 10.6, 9.4, 3.8), ...around(5, 10, 10.6, [area('B98E14', 'M10 10.6L10 1.2 12.2 7.6Z')])],
  starsBlack: () => [star(INK, 5, 10, 10.6, 9.4, 3.8)],
  starsShadowed: () => [star(GRAY, 5, 11.4, 12, 8.2, 3.3), star(WHITE, 5, 9.4, 10, 8.2, 3.3), { ...star(INK, 5, 9.4, 10, 8.2, 3.3), width: 0.7 }],
  starsTop: () => [star(BLUE, 5, 10, 10.6, 9.4, 3.8), star(WHITE, 5, 10, 10.6, 5, 2)],
  sun: () => [...around(8, 10, 10, [area(ORANGE, 'M8.2 4.6L10 0.6 11.8 4.6Z')]), dot(YELLOW, 10, 10, 5.4)],
  swirligig: () => [...around(4, 10, 10, [area(BLUE, 'M10 10C5 8 5 3 10 1C8.5 4 10 6 10 10Z')]), dot(RED, 10, 10, 1.6)],
  trees: () => tree(GREEN),
  triangleParty: () => [...shifted(triangle(RED), 0, 0, 0.5), ...shifted(triangle(BLUE, 180), 10, 0, 0.5), ...shifted(triangle(YELLOW, 180), 0, 9.5, 0.5), ...shifted(triangle(GREEN), 10, 9.5, 0.5)],
  whiteFlowers: () => [box('5B8C5A', 0, 0, 20), ...flower(5, WHITE, YELLOW, 4.4, 2.8)],
  zanyTriangles: () => [...shifted(triangle(PURPLE, 20), 0, 0, 0.62), ...shifted(triangle(ORANGE, 200), 8, 7, 0.6), ...shifted(triangle(GREEN, 70), 11, -0.6, 0.36)],
  shapes1: () => [...shifted([dot(RED, 10, 10, 8)], 0, 0, 0.5), box(BLUE, 11, 1.5, 7), ...shifted(triangle(YELLOW), 0, 9.6, 0.5), star(GREEN, 4, 14.6, 14.6, 4.6, 2)],
  shapes2: () => [ring(INK, 1, 5, 5, 3.6), frame(INK, 1, 11.4, 1.6, 6.8), { ...star(INK, 3, 5, 15.4, 4.2), width: 1 }, { ...star(INK, 4, 14.8, 14.8, 4.4), width: 1 }],
  eclipsingSquares1: () => [box(INK, 2, 2, 11), box(GRAY, 7, 7, 11), box(WHITE, 7, 7, 6)],
  eclipsingSquares2: () => [frame(INK, 1, 2, 2, 11), box(INK, 7, 7, 11), box(WHITE, 7.5, 7.5, 5)],
  shadowedSquares: () => [box(GRAY, 5, 5, 13), box(WHITE, 2, 2, 13), frame(INK, 0.8, 2, 2, 13)],
  hypnotic: () => [8.6, 6.2, 3.8, 1.4].map((r) => ring(INK, 1.2, 10, 10, r)),
  cornerTriangles: () => [area(INK, 'M1 1L12 1 1 12ZM19 19L8 19 19 8Z')],
  diamondsGray: () => [star(GRAY, 4, 10, 10, 9), star(LIGHT, 4, 10, 10, 5)],
  doubleDiamonds: () => [{ ...star(INK, 4, 10, 10, 9), width: 0.9 }, star(INK, 4, 10, 10, 5)],
  doubleD: () => [line(INK, 1.4, 'M3 3L8 3C12 3 12 17 8 17L3 17Z'), ...mirrored([line(INK, 1.4, 'M3 3L6 3C9 3 9 17 6 17L3 17Z')])],
  ovals: () => [ring(INK, 1.4, 10, 10, 8.6, 5.4), dot(INK, 10, 10, 4.4, 2.4)],
  quadrants: () => [box(INK, 1, 1, 9), box(INK, 10, 10, 9), box(GRAY, 10, 1, 9), box(GRAY, 1, 10, 9)],
  rings: () => [ring(YELLOW, 1.6, 7, 10, 5), ring('C9981C', 1.6, 13, 10, 5)],
  circlesRectangles: () => [frame(INK, 1, 1.5, 4, 17, 12), dot(INK, 10, 10, 4)],
};
