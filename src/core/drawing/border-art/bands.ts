// Motifs that go on from tile to tile along the side of a page and are turned with it: `y` 0 is outside, 20 toward the text.
// Tiles are alike seen from both ends where they can be, so that two of them, cut along the diagonal, make a corner.
import { area, box, dot, frame, line, mirrored, moved, ring, star, type Mark } from './shapes.ts';

const RED = 'C62828', GREEN = '3B8132', BROWN = '7A4A24', YELLOW = 'F4C430', ORANGE = 'E8741E', BLUE = '2F6DB5', TEAL = '2E8B8B', SAND = 'DDB98A';
const GRAY = '8A8A8A', LIGHT = 'D0D0D0', WHITE = 'FFFFFF', CREAM = 'F6E7C8', INK = '';

const flipped = (marks: readonly Mark[]): Mark[] => marks.map((mark) => moved(mark, (x, y) => [x, 20 - y]));
const both = (marks: readonly Mark[]): Mark[] => [...marks, ...mirrored(marks)];
const fourfold = (marks: readonly Mark[]): Mark[] => [...both(marks), ...flipped(both(marks))];
const rails = (tint: string, from: number, width: number): Mark[] => [box(tint, 0, from, 20, width), box(tint, 0, 20 - from - width, 20, width)];
const tooth = (tint: string): Mark => area(tint, 'M0 18L10 3 20 18Z');
const pyramid = (left: string, right: string): Mark[] => [area(left, 'M10 3L10 18 0 18Z'), area(right, 'M10 3L20 18 10 18Z')];
const dashes = (tint: string): Mark => box(tint, 3, 8, 14, 4);
const checks = (dark: string, light: string): Mark[] => [box(light, 0, 0, 20), ...[0, 5, 10, 15].flatMap((y, row) => [0, 10].map((x) => box(dark, x + (row % 2) * 5, y, 5)))];
const strand = (tint: string, width: number, high = 4, low = 16): Mark => line(tint, width, `M0 ${low}C6 ${low} 4 ${high} 10 ${high}C16 ${high} 14 ${low} 20 ${low}`);
const waves = (tint: string, width: number): Mark => strand(tint, width, 5, 15);
const mesh = (dark: string, light: string): Mark[] => [box(light, 0, 0, 20), line(dark, 2.4, 'M0 10L10 0M0 20L20 0M10 20L20 10'), line(CREAM, 1.2, 'M0 10L10 20M10 0L20 10')];
const torn = 'M0 9L2 7 4 9.4 6 6.4 8 8.8 10 6 12 8.8 14 6.4 16 9.4 18 7 20 9L20 20 0 20Z';
const zigzag = (tint: string, width: number): Mark => line(tint, width, 'M0 16L10 4 20 16');

export const BANDS: Readonly<Record<string, () => readonly Mark[]>> = {
  archedScallops: () => [box(INK, 0, 16, 20, 1.4), line(INK, 1.4, 'M0 16C0 1 20 1 20 16'), line(INK, 1, 'M5 16C5 8 15 8 15 16')],
  basicBlackDashes: () => [dashes(INK)],
  basicBlackDots: () => [dot(INK, 10, 10, 5)],
  basicBlackSquares: () => [box(INK, 5, 5, 10)],
  basicThinLines: () => [2, 6, 10, 14, 18].map((y) => box(INK, 0, y - 0.4, 20, 0.8)),
  basicWhiteDashes: () => [box(INK, 0, 3, 20, 14), dashes(WHITE)],
  basicWhiteDots: () => [box(INK, 0, 2, 20, 16), dot(WHITE, 10, 10, 4.4)],
  basicWhiteSquares: () => [box(INK, 0, 2, 20, 16), box(WHITE, 6, 6, 8)],
  basicWideInline: () => [box(INK, 0, 2, 20, 9), box(INK, 0, 14, 20, 1.6)],
  basicWideMidline: () => [box(INK, 0, 2, 20, 1.6), box(INK, 0, 6, 20, 8), box(INK, 0, 16.4, 20, 1.6)],
  basicWideOutline: () => [box(INK, 0, 4.4, 20, 1.6), box(INK, 0, 9, 20, 9)],
  celticKnotwork: () => [strand(INK, 4.4), strand(WHITE, 2.6), ...flipped([line(INK, 4.4, 'M2 14C6 12 5 4 10 4C15 4 14 12 18 14'), line(WHITE, 2.6, 'M0 16C6 16 4 4 10 4C16 4 14 16 20 16')])],
  certificateBanner: () => [...rails(INK, 1, 1), ...[2, 6, 10, 14, 18].flatMap((x) => [ring(INK, 0.6, x, 10, 3.6, 6)])],
  chainLink: () => [ring(INK, 2, 10, 10, 6.4, 4), line(INK, 2, 'M0 10L5 10M15 10L20 10')],
  checkedBarBlack: () => [box(INK, 0, 3, 20, 14), box(WHITE, 0, 5, 5, 5), box(WHITE, 5, 10, 5, 5), box(WHITE, 10, 5, 5, 5), box(WHITE, 15, 10, 5, 5)],
  checkedBarColor: () => [box(BLUE, 0, 3, 20, 14), box(YELLOW, 0, 5, 5, 5), box(RED, 5, 10, 5, 5), box(YELLOW, 10, 5, 5, 5), box(RED, 15, 10, 5, 5)],
  checkered: () => checks(INK, WHITE),
  circlesLines: () => [box(INK, 0, 9.3, 20, 1.4), dot(WHITE, 10, 10, 5), ring(INK, 1.4, 10, 10, 5), dot(INK, 10, 10, 2)],
  classicalWave: () => [...rails(INK, 1, 1.4), line(INK, 1.8, 'M0 15.4C7 15.4 5 5 11 5C15.6 5 15.6 11.6 11.8 11.6C9.4 11.6 9.4 8.6 11.6 8.6M11 15.4L20 15.4')],
  couponCutoutDashes: () => [line(INK, 1, 'M3 10L9 10M13 10L17 10M0 10L0.5 10')],
  couponCutoutDots: () => [dot(INK, 5, 10, 1.1), dot(INK, 15, 10, 1.1)],
  crazyMaze: () => [line(INK, 1.6, 'M0 2L20 2M0 18L20 18M3 14L3 6 17 6 17 14 7 14 7 10 13 10')],
  crossStitch: () => [3.4, 10, 16.6].flatMap((x, i) => [3.4, 10, 16.6].filter((_, k) => (i + k) % 2 === 0).map((y) => line(RED, 1.3, `M${x - 2.4} ${y - 2.4}L${x + 2.4} ${y + 2.4}M${x + 2.4} ${y - 2.4}L${x - 2.4} ${y + 2.4}`))),
  decoArch: () => [9, 6.4, 3.8].map((r) => line(INK, 1.2, `M${10 - r} 18L${10 - r} ${11}C${10 - r} ${10 - r * 1.05} ${10 + r} ${10 - r * 1.05} ${10 + r} 11L${10 + r} 18`)),
  decoArchColor: () => [[9.6, TEAL], [6.8, YELLOW], [4, RED]].map(([r, tint]) => area(String(tint), `M${10 - Number(r)} 18L${10 - Number(r)} 11C${10 - Number(r)} ${10 - Number(r) * 1.1} ${10 + Number(r)} ${10 - Number(r) * 1.1} ${10 + Number(r)} 11L${10 + Number(r)} 18Z`)),
  decoBlocks: () => [box(INK, 0, 2, 20, 16), box(WHITE, 2, 4, 7, 5), box(WHITE, 11, 4, 7, 5), box(WHITE, 2, 11, 16, 1.4), box(WHITE, 2, 14.4, 16, 1.4)],
  film: () => [box(INK, 0, 1, 20, 18), ...[2.5, 7.5, 12.5, 17.5].flatMap((x) => [box(WHITE, x - 1.2, 2.4, 2.4), box(WHITE, x - 1.2, 15.2, 2.4)]), box(LIGHT, 1.4, 6.4, 17.2, 7.2)],
  gradient: () => Array.from({ length: 10 }, (_, i) => box((30 + i * 22).toString(16).padStart(2, '0').repeat(3), 0, i * 2, 20, 2.05)),
  handmade1: () => [line(INK, 1.6, 'M0 5C5 3 9 7 14 5C16 4 18 4.4 20 5M0 15C4 16.6 9 13.6 13 15C16 16 18 15.6 20 15'), line(INK, 1.2, 'M4 7L7 13M12 7L15 13')],
  handmade2: () => [line(INK, 1.4, 'M0 4C5 5 13 3 20 4M0 16C6 15 13 17 20 16'), line(INK, 1.4, 'M2 14C5 6 8 6 10 10C12 14 15 14 18 6')],
  marquee: () => [box(INK, 0, 2, 20, 16), dot(YELLOW, 5, 10, 3.2), dot(YELLOW, 15, 10, 3.2)],
  marqueeToothed: () => [box(INK, 0, 5, 20, 10), area(INK, 'M0 5L2.5 1 5 5 7.5 1 10 5 12.5 1 15 5 17.5 1 20 5ZM0 15L2.5 19 5 15 7.5 19 10 15 12.5 19 15 15 17.5 19 20 15Z'), dot(WHITE, 5, 10, 2.6), dot(WHITE, 15, 10, 2.6)],
  mosaic: () => [box(LIGHT, 0, 1, 20, 18), ...[[0.6, 2, BLUE], [10.4, 2, TEAL], [5.4, 7.6, YELLOW], [15.4, 7.6, RED], [0.6, 13.2, TEAL], [10.4, 13.2, BLUE]].map(([x, y, tint]) => box(String(tint), Number(x), Number(y), 4.2, 4.6))],
  northwest: () => [...rails(INK, 1, 1.6), area(RED, 'M0 15.6L0 9 5 4.4 10 9 15 4.4 20 9 20 15.6 15 11 10 15.6 5 11Z')],
  papyrus: () => [box(SAND, 0, 1, 20, 18), line(GREEN, 1.4, 'M10 18L10 9'), area(GREEN, 'M10 10C5 10 3 6 3.4 3L10 7 16.6 3C17 6 15 10 10 10Z'), line(BROWN, 0.8, 'M0 2L20 2M0 18L20 18')],
  pyramids: () => pyramid(LIGHT, GRAY),
  pyramidsAbove: () => fourfold([area(LIGHT, 'M1 1L10 1 10 10Z'), area(GRAY, 'M1 1L1 10 10 10Z')]),
  sawtooth: () => [tooth(INK)],
  sawtoothGray: () => [tooth(GRAY)],
  seattle: () => [box(BLUE, 0, 15.6, 20, 2.4), box(GRAY, 1, 8, 4, 7.6), box(INK, 6, 5, 3.4, 10.6), line(INK, 1, 'M13 15.6L13.6 6 14.2 15.6'), dot(INK, 13.6, 6, 2.8, 0.9), line(INK, 0.6, 'M13.6 6L13.6 2'), box(GRAY, 16.4, 9.4, 3, 6.2)],
  sharksTeeth: () => [area(INK, 'M0 2L20 2 20 5C17 7 16 12 15 17C14 12 13 7 10 5C7 7 6 12 5 17C4 12 3 7 0 5Z')],
  southwest: () => [...rails(BROWN, 1, 2), area(TEAL, 'M10 4.4L15.6 10 10 15.6 4.4 10Z'), area(ORANGE, 'M10 7.4L12.6 10 10 12.6 7.4 10Z'), ...both([area(RED, 'M0 6L4 10 0 14Z')])],
  tornPaper: () => [area(LIGHT, torn), line(GRAY, 0.6, torn.slice(0, torn.indexOf('L20 20')))],
  tornPaperBlack: () => [area(INK, torn)],
  triangles: () => [area(INK, 'M0 18L5 10 10 18ZM10 18L15 10 20 18Z'), area(INK, 'M5 2L15 2 10 9Z')],
  triangle1: () => [tooth(INK), area(WHITE, 'M6 15.6L10 9 14 15.6Z')],
  triangle2: () => [tooth(INK), ...flipped([area(GRAY, 'M0 18L-5 10.5 0 3 5 10.5Z')])],
  triangleCircle1: () => [tooth(INK), dot(WHITE, 10, 13, 2.6)],
  triangleCircle2: () => [{ ...tooth(INK), width: 1.2 }, dot(INK, 10, 13, 2.6)],
  tribal1: () => [...rails(INK, 1, 1.4), area(INK, 'M0 15L5 5 10 15ZM10 15L15 5 20 15Z')],
  tribal2: () => [...rails(INK, 1, 1.4), line(INK, 1.8, 'M0 14L5 6 10 14 15 6 20 14'), dot(INK, 5, 13.4, 1.4), dot(INK, 15, 13.4, 1.4)],
  tribal3: () => [box(INK, 0, 3, 20, 14), star(WHITE, 4, 10, 10, 6.4), star(INK, 4, 10, 10, 3), ...both([area(WHITE, 'M0 5L3.6 10 0 15Z')])],
  tribal4: () => [line(INK, 1.6, 'M0 4L20 4M0 16L20 16'), ...[3, 7, 11, 15].map((x) => line(INK, 1.4, `M${x} 13L${x + 2.4} 7`))],
  tribal5: () => [...rails(INK, 2, 3), ...fourfold([box(INK, 2, 6.6, 3, 3.4), box(INK, 7, 6.6, 3, 1.6)])],
  tribal6: () => [...rails(INK, 1, 1), ring(INK, 1.4, 10, 10, 5), dot(INK, 10, 10, 1.8), ...both([dot(INK, 0, 10, 1.4)])],
  twistedLines1: () => [strand(INK, 1.4), ...flipped([strand(INK, 1.4)])],
  twistedLines2: () => [strand(INK, 3.4), ...flipped([strand(GRAY, 1.6)])],
  vine: () => [waves(GREEN, 1.3), ...both([area(GREEN, 'M5 10C1 9 1 5 2.4 2.6C6 4 7 7 5 10Z')]), area(GREEN, 'M10 6C7.6 10 8.4 14 10 16.6C11.6 14 12.4 10 10 6Z')],
  waveline: () => [waves(INK, 2)],
  weavingAngles: () => [area(INK, 'M0 2L10 2 20 12 20 18 14 18 4 8 0 8Z'), area(GRAY, 'M0 12L4 12 9 17 8 18 0 18ZM14 2L20 2 20 8 17 8 12 3Z')],
  weavingBraid: () => [strand(BROWN, 4), ...flipped([strand('B98A55', 4)]), line(BROWN, 4, 'M4.6 10.4C6 7 7 4 10 4')],
  weavingRibbon: () => [area(RED, 'M0 4L6 4 14 16 8 16ZM14 16L20 4 20 12 17 16Z'), area('E57373', 'M8 16L14 16 20 4 14 4ZM0 4L6 16 3 16 0 12Z')],
  weavingStrips: () => mesh(INK, LIGHT),
  woodwork: () => [box('B07A45', 0, 1, 20, 18), line(BROWN, 0.8, 'M0 4C6 6 14 2 20 4M0 16C6 14 14 18 20 16M0 7C5 9 5 11 0 13M20 7C15 9 15 11 20 13'), ring(BROWN, 0.8, 10, 10, 3, 1.8), ...rails(BROWN, 0.6, 0.8)],
  xIllusions: () => [frame(INK, 1, 0.5, 2.5, 19, 15), line(INK, 2.4, 'M3 4.6L17 15.4M17 4.6L3 15.4')],
  zigZag: () => [zigzag(INK, 2.4)],
  zigZagStitch: () => [zigzag(INK, 1.2), line(INK, 1.2, 'M0 19L10 7 20 19')],
};
