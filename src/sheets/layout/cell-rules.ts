// What room text has in its cell and how high that makes a row: by the rules of Excel, and for OpenDocument files by those of
// LibreOffice, which measures every row again that was not set by hand, whatever height the file has for it.
import { repetitions } from '../../core/fonts/fonts.ts';
import type { TextStyle } from '../../core/text/layout.ts';
import type { CellFont, Workbook } from '../model.ts';
import { indentStep } from '../ods/indent.ts';
import { cut, type Digit, EAST_ASIAN, HUNDREDTH, lineSize, type LineSizes, openLineSize, paddingPixels, PIXEL } from './sizes.ts';

export interface Room {                    // points that are kept free
  readonly before: number;                 // on the left of text
  readonly after: number;                  // on the right
  readonly above: number;                  // and below, beside what lines have of it themselves
  readonly middle?: number;                // how far to the right of the middle text is that is centered
  readonly longer?: number;                // how much longer lines may be that are broken
}

export interface CellRules {
  readonly line: LineSizes;
  readonly letters: Pick<TextStyle, 'kerning' | 'features'>; // how they follow each other
  // Which heights in the file are only what was measured last, of rows that were not set by hand: all, or those of a file that was
  // saved where rows had other heights (geometry.ts), or none.
  readonly measuresAgain: 'always' | 'elsewhere' | 'never';
  readonly link?: CellFont;                // how links look, whatever their cells say
  readonly needed: number;                 // how much of a line has to have room for it to be shown, in the middle and at the bottom of a cell
  readonly excelText: boolean;             // Excel's line breaks and square columns of upright letters
  empty(size: number): number;             // the height of a row with nothing in it but formats with letters of a size, if it is measured again
  settled(height: number, inFile: number): number; // what becomes of a height that was measured
  room(padding: number | undefined, digit: Digit, printed?: Omit<Room, 'above'>): Room; // `digit`: of the default font; `printed`: if Excel prints it
  indentStep(normal: CellFont | undefined, space: number): number; // `space`: how wide one is in the default font
  forNumber(width: number): number;        // how wide a number may be in a column: into the room at its sides
  forGeneral(width: number, sides: Room): number; // and how much of that one in the format General fills, which has fewer digits then
  characters(room: number, digit: number, point: number, sign: number): number; // that it may have there, without its sign
  readonly mostCharacters: number;         // and however much room there is
  hashes(room: number, width: number): number; // how many there are instead of a number that has no room, each so wide
  isMeasured(text: string): boolean;       // whether that counts how high the letters of one line are, or only their size
  // The height of a row with one line in letters of a size, with several that are so high together, and with turned text.
  single(size: number, line: number, room: Room): number;
  several(lines: number, room: Room): number;
  turned(height: number, room: Room): number;
}

// The line of the grid takes another pixel on the right.
const EXCEL: CellRules = {
  line: lineSize,
  excelText: true,
  letters: { kerning: false },             // in the thumbnails that it has drawn each is as wide before any other, and none are joined
  measuresAgain: 'elsewhere', needed: 0.5, // a quarter is not enough by a thumbnail of Excel; more is our guess, for fonts that are a little lower here
  empty: () => 0,
  settled: (height) => height,
  room: (_padding, { pixels }, printed = { before: paddingPixels(pixels) * PIXEL, after: (paddingPixels(pixels) + 1) * PIXEL }) => ({ ...printed, above: 0 }),
  indentStep: (_normal, space) => 3 * space,
  forNumber: (width) => width - 2 * PIXEL,
  forGeneral: (width) => width,
  characters: (room, digit) => Math.floor(room / digit), // each counts as a digit
  mostCharacters: 11,
  hashes: (room, width) => repetitions(room, width) || 1,
  isMeasured: () => false,                 // or always, which comes to the same
  single: (_size, line) => line,
  several: (lines) => lines,
  turned: (height) => Math.ceil((height + 2 * PIXEL) / PIXEL) * PIXEL,
};

// Measured in LibreOffice 26.8. A single line is not measured there: its row only depends on the size of its letters, unless
// these are of East Asia and others together. Lengths
// are whole twips when they are added up, and whole hundredths of a millimeter in the end.
const LETTER = /[!-\u02af\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u;
const PADDING = 0.35 * (72 / 25.4);
const TWIP = 1 / 20;
const withPadding = (height: number, { above }: Room): number => cut(height + 2 * (above - PADDING), HUNDREDTH);
const onScreen = (height: number): number => Math.trunc((Math.round(height / TWIP) * TWIP) / PIXEL + 1e-6);
const single = (size: number): number => cut(1.18 * size, TWIP) + 0.85;
const OPEN_DOCUMENT: CellRules = {
  line: openLineSize, letters: { features: ['liga'] }, measuresAgain: 'always', needed: 0, link: { color: { rgb: '000080' }, underline: 'single' },
  excelText: false,
  empty: (size) => cut(Math.max(12.8, single(size)), HUNDREDTH),
  // It stays as it was if that makes no difference on the screen.
  settled: (height, inFile) => (onScreen(height) === onScreen(inFile) ? cut(Math.round(inFile / TWIP) * TWIP, HUNDREDTH) : height),
  room: (padding = PADDING) => ({ before: padding, after: padding, above: padding }),
  indentStep: (normal) => indentStep(normal),
  forNumber: (width) => width,
  forGeneral: (width, { before, after }) => width - before - after,
  characters: (room, digit, point, sign) => Math.floor((room - point - sign) / digit) + 1,
  mostCharacters: 17,
  hashes: () => 3,
  isMeasured: (text) => EAST_ASIAN.test(text) && LETTER.test(text),
  single: (size, _line, room) => withPadding(single(size), room),
  several: (lines, room) => withPadding(lines + 1.46, room),
  turned: (height, room) => withPadding(height + 1.46, room),
};

// Where widths are lengths they have been measured without the pixels that Excel adds, and by a program that sets text as LibreOffice does.
const { letters, forNumber, forGeneral, characters, mostCharacters, hashes } = OPEN_DOCUMENT;
const EXCEL_IN_LENGTHS: CellRules = { ...EXCEL, measuresAgain: 'never', letters, forNumber, forGeneral, characters, mostCharacters, hashes };

export const cellRulesOf = ({ dialect, columnUnit }: Pick<Workbook, 'dialect' | 'columnUnit'>): CellRules =>
  (dialect === 'opendocument' ? OPEN_DOCUMENT : columnUnit ? EXCEL_IN_LENGTHS : EXCEL);
