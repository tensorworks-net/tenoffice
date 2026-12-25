// The bullets of symbol fonts that are plain shapes: discs, squares, diamonds, triangles. Fonts that stand in for those
// have such characters in sizes of their own, up to three times too large. So where the font is missing these are drawn,
// as large and in the place as they are in it.
import { entryOf } from '../entries.ts';
import type { PathCommand, PathData } from '../paint/scene.ts';

export interface SymbolShape {
  readonly width: number;                  // up to what comes next
  readonly path: PathData;                 // from the start of the baseline, y down, as the width in parts of the size
}

type Point = readonly [x: number, y: number];
const K = 0.2761;                          // 4/3 (√2 − 1), of a circle one wide

const polygon = (...points: readonly Point[]): PathCommand[] => [...points.map(([x, y], i): PathCommand => [i ? 'L' : 'M', x, y]), ['Z']];
const square: readonly Point[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

// Each in a box from 0, 0 to 1, 1.
const PARTS: Readonly<Record<string, PathData>> = {
  disc: [
    ['M', 1, 0.5], ['C', 1, 0.5 + K, 0.5 + K, 1, 0.5, 1], ['C', 0.5 - K, 1, 0, 0.5 + K, 0, 0.5], ['C', 0, 0.5 - K, 0.5 - K, 0, 0.5, 0], ['C', 0.5 + K, 0, 1, 0.5 - K, 1, 0.5], ['Z'],
  ],
  discHole: [
    ['M', 1, 0.5], ['C', 1, 0.5 - K, 0.5 + K, 0, 0.5, 0], ['C', 0.5 - K, 0, 0, 0.5 - K, 0, 0.5], ['C', 0, 0.5 + K, 0.5 - K, 1, 0.5, 1], ['C', 0.5 + K, 1, 1, 0.5 + K, 1, 0.5], ['Z'],
  ],
  square: polygon(...square),
  squareHole: polygon(...square.toReversed()),
  diamond: polygon([0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]),
  right: polygon([0, 0], [1, 0.5], [0, 1]),
  left: polygon([1, 0], [1, 1], [0, 0.5]),
  up: polygon([0.5, 0], [1, 1], [0, 1]),
  down: polygon([0, 0], [1, 0], [0.5, 1]),
  slabDown: polygon([0, 0], [0.87, 0], [1, 0.13], [1, 1], [0.13, 1], [0, 0.87]),            // a square with its shadow
  slabUp: polygon([0.13, 0], [1, 0], [1, 0.87], [0.87, 1], [0, 1], [0, 0.13]),
  arrowhead: [...polygon([0, 0], [1, 0.5], [0, 1], [0.27, 0.5]), ...polygon([0.33, 0.46], [0.84, 0.46], [0.13, 0.12])],
};

// By font and code: the width, then parts with the left, lower, right and upper edge of their boxes, in 1/1000 of the size.
const RING = '891 disc 84 0 807 723 discHole', BOX = '891 square 84 0 807 723 squareHole';
const WINGDINGS: Readonly<Record<number, string>> = {
  0x6c: '747 disc 84 72 663 650', 0x6d: '953 disc 84 0 869 723 discHole 130 88 719 678', 0x6e: '747 square 84 72 663 650',
  0x6f: `${BOX} 181 96 711 626`, 0x70: `${BOX} 229 145 663 578`, 0x71: '891 slabDown 84 0 807 723 squareHole 133 145 663 675', 0x72: '891 slabUp 84 0 807 723 squareHole 132 48 663 578',
  0x73: '458 diamond 84 157 374 566', 0x75: '986 diamond 84 -47 902 771', 0x76: '891 diamond 84 215 378 508 diamond 299 429 593 723 diamond 514 215 807 508 diamond 299 0 592 293',
  0x77: '578 diamond 84 157 493 566', 0x9e: '313 disc 84 289 229 434', 0x9f: '458 disc 84 217 374 506', 0xa0: '313 square 84 289 229 434',
  0xa1: `${RING} 157 72 735 650`, 0xa2: `${RING} 229 145 663 578`, 0xa3: `${RING} 301 217 590 506`, 0xa4: `${RING} 157 72 735 650 disc 325 241 566 482`,
  0xa7: '458 square 84 217 374 506', 0xa8: `${BOX} 157 72 735 650`, 0xd8: '794 arrowhead 84 0 710 723',
};
const WINGDINGS_2: Readonly<Record<number, string>> = {
  0x95: '265 disc 84 313 181 410', 0x96: '361 disc 84 265 277 458', 0x97: '554 disc 84 168 470 554', 0x98: '891 disc 84 0 807 723',
  0x99: `${RING} 133 48 759 675`, 0x9a: `${RING} 181 96 711 626`, 0x9b: `${RING} 277 193 615 530`, 0x9e: `${RING} 157 72 735 650 disc 277 193 615 530`,
  0x9f: '265 square 84 313 181 410', 0xa0: '361 square 84 265 277 458', 0xa1: '554 square 84 168 470 554', 0xa2: '891 square 84 0 807 723',
  0xa3: `${BOX} 133 48 759 675`, 0xa4: `${BOX} 277 193 615 530`, 0xa6: `${BOX} 325 241 566 482`, 0xad: '441 diamond 84 225 357 498', 0xae: '713 diamond 84 89 629 634',
};
const WINGDINGS_3: Readonly<Record<number, string>> = {
  0x70: '979 up 72 0 907 723', 0x75: '879 right 84 -56 807 779', 0x7d: '530 right 84 0 446 723', 0x7e: '891 up 84 361 807 723',
};
const SYMBOL = { 0xb7: '460 disc 0 103 357 460' };
const FONTS: Readonly<Record<string, Readonly<Record<number, string>>>> = {
  wingdings: WINGDINGS, 'wingdings 2': WINGDINGS_2, 'wingdings 3': WINGDINGS_3, webdings: { 0x34: '1000 right 375 0 688 625', 0x67: '1000 square 0 -200 1000 800' },
  symbol: SYMBOL, 'symbol mt': SYMBOL, symbolmt: SYMBOL,
};

const drawn = new Map<string, SymbolShape>();

// What the font has for this letter, if it is one of these shapes.
export function symbolShape(family: string, letter: string): SymbolShape | undefined {
  const code = letter.length === 1 ? letter.charCodeAt(0) : 0;
  const text = entryOf(FONTS, family.toLowerCase())?.[code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code];
  if (!text) return undefined;
  let shape = drawn.get(text);
  if (!shape) drawn.set(text, (shape = draw(text)));
  return shape;
}

function draw(text: string): SymbolShape {
  const [width, ...words] = text.split(' '), path: PathCommand[] = [];
  for (let i = 0; i < words.length; i += 5) {
    const [left, bottom, right, top] = words.slice(i + 1, i + 5).map((value) => Number(value) / 1000) as [number, number, number, number];
    path.push(...entryOf(PARTS, words[i]!)!.map((command): PathCommand => {
      const x = (value: number): number => left + value * (right - left), y = (value: number): number => value * (top - bottom) - top;
      switch (command[0]) {
        case 'M': case 'L': return [command[0], x(command[1]), y(command[2])];
        case 'C': return ['C', x(command[1]), y(command[2]), x(command[3]), y(command[4]), x(command[5]), y(command[6])];
        default: return command;
      }
    }));
  }
  return { width: Number(width) / 1000, path };
}
