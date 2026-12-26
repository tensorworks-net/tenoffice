// Values that formatting is made of: colors, borders, shading, dates ([MS-DOC] 2.9).
import type { Reader } from '../../core/image/reader.ts';
import type { Color } from '../../core/color.ts';
import type { BorderLine, Revision, Shading } from '../../core/text/properties.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { choice, u16, u32 } from './sprm.ts';

// ---- colors ----

// Ico: the sixteen colors that there were before Word 97's successor. 0 is automatic.
const PALETTE = [
  '000000', '0000FF', '00FFFF', '00FF00', 'FF00FF', 'FF0000', 'FFFF00', 'FFFFFF', '000080', '008080', '008000', '800080', '800000', '808000', '808080', 'C0C0C0',
];
const AUTO: Color = { auto: true };

export const paletteColor = (ico: number): Color => (PALETTE[ico - 1] ? { rgb: PALETTE[ico - 1]! } : AUTO);

// COLORREF: red, green, blue, and whether it is automatic.
export function readColor(value: Reader): Color {
  const [red = 0, green = 0, blue = 0, auto = 0] = value.bytes(4);
  return auto ? AUTO : { rgb: ((1 << 24) | (red << 16) | (green << 8) | blue).toString(16).slice(1).toUpperCase() };
}

const channels = (rgb: string): readonly number[] => [0, 2, 4].map((at) => Number.parseInt(rgb.slice(at, at + 2), 16) || 0);

export const writeColor = (color: Color, context: WriteContext): readonly number[] => ('auto' in color ? [0, 0, 0, 255] : [...channels(context.rgb(color)), 0]);

// The nearest of the sixteen.
export function toPalette(color: Color | undefined, context: WriteContext): number {
  if (!color || 'auto' in color) return 0;
  const wanted = channels(context.rgb(color));
  const distances = PALETTE.map((rgb) => channels(rgb).reduce((sum, value, i) => sum + (value - wanted[i]!) ** 2, 0));
  return distances.indexOf(Math.min(...distances)) + 1;
}

// ---- borders ----

const LINES = [
  'none', 'single', 'thick', 'double', 'single', 'single', 'dotted', 'dashed', 'dotDash', 'dotDotDash', 'triple', 'thinThickSmallGap', 'thickThinSmallGap',
  'thinThickThinSmallGap', 'thinThickMediumGap', 'thickThinMediumGap', 'thinThickThinMediumGap', 'thinThickLargeGap', 'thickThinLargeGap',
  'thinThickThinLargeGap', 'wave', 'doubleWave', 'dashSmallGap', 'dashDotStroked', 'threeDEmboss', 'threeDEngrave', 'outset', 'inset',
];
// Borders around pages may be made of little pictures. These begin at 0x40, and their width is in points.
const ART = 0x40;
export const PICTURES = [
  'apples', 'archedScallops', 'babyPacifier', 'babyRattle', 'balloons3Colors', 'balloonsHotAir', 'basicBlackDashes', 'basicBlackDots', 'basicBlackSquares',
  'basicThinLines', 'basicWhiteDashes', 'basicWhiteDots', 'basicWhiteSquares', 'basicWideInline', 'basicWideMidline', 'basicWideOutline', 'bats', 'birds',
  'birdsFlight', 'cabins', 'cakeSlice', 'candyCorn', 'celticKnotwork', 'certificateBanner', 'chainLink', 'champagneBottle', 'checkedBarBlack',
  'checkedBarColor', 'checkered', 'christmasTree', 'circlesLines', 'circlesRectangles', 'classicalWave', 'clocks', 'compass', 'confetti', 'confettiGrays',
  'confettiOutline', 'confettiStreamers', 'confettiWhite', 'cornerTriangles', 'couponCutoutDashes', 'couponCutoutDots', 'crazyMaze', 'creaturesButterfly',
  'creaturesFish', 'creaturesInsects', 'creaturesLadyBug', 'crossStitch', 'cup', 'decoArch', 'decoArchColor', 'decoBlocks', 'diamondsGray', 'doubleD',
  'doubleDiamonds', 'earth1', 'earth2', 'eclipsingSquares1', 'eclipsingSquares2', 'eggsBlack', 'fans', 'film', 'firecrackers', 'flowersBlockPrint',
  'flowersDaisies', 'flowersModern1', 'flowersModern2', 'flowersPansy', 'flowersRedRose', 'flowersRoses', 'flowersTeacup', 'flowersTiny', 'gems',
  'gingerbreadMan', 'gradient', 'handmade1', 'handmade2', 'heartBalloon', 'heartGray', 'hearts', 'heebieJeebies', 'holly', 'houseFunky', 'hypnotic',
  'iceCreamCones', 'lightBulb', 'lightning1', 'lightning2', 'mapPins', 'mapleLeaf', 'mapleMuffins', 'marquee', 'marqueeToothed', 'moons', 'mosaic',
  'musicNotes', 'northwest', 'ovals', 'packages', 'palmsBlack', 'palmsColor', 'paperClips', 'papyrus', 'partyFavor', 'partyGlass', 'pencils', 'people',
  'peopleWaving', 'peopleHats', 'poinsettias', 'postageStamp', 'pumpkin1', 'pushPinNote2', 'pushPinNote1', 'pyramids', 'pyramidsAbove', 'quadrants',
  'rings', 'safari', 'sawtooth', 'sawtoothGray', 'scaredCat', 'seattle', 'shadowedSquares', 'sharksTeeth', 'shorebirdTracks', 'skyrocket',
  'snowflakeFancy', 'snowflakes', 'sombrero', 'southwest', 'stars', 'starsTop', 'stars3d', 'starsBlack', 'starsShadowed', 'sun', 'swirligig', 'tornPaper',
  'tornPaperBlack', 'trees', 'triangleParty', 'triangles', 'tribal1', 'tribal2', 'tribal3', 'tribal4', 'tribal5', 'tribal6', 'twistedLines1',
  'twistedLines2', 'vine', 'waveline', 'weavingAngles', 'weavingBraid', 'weavingRibbon', 'weavingStrips', 'whiteFlowers', 'woodwork', 'xIllusions',
  'zanyTriangles', 'zigZag', 'zigZagStitch',
];

export const NO_BORDER: BorderLine = { style: 'none', width: 0 };

function border(type: number, width: number, color: Color, flags: number): BorderLine {
  const style = LINES[type] ?? PICTURES[type - ART];
  if (!style || style === 'none') return NO_BORDER;
  const space = flags & 31;
  return {
    style,
    width: type < ART ? width / 8 : width,
    color,
    ...(space && { space }),
    ...((flags & 32) !== 0 && { shadow: true }),
    ...((flags & 64) !== 0 && { frame: true }),
  };
}

// Brc, and Brc80 with its color out of sixteen. All bits set are no border as well.
export function readBorder(value: Reader): BorderLine {
  const color = readColor(value), [width = 0, type = 0, flags = 0] = value.bytes(4);
  return border(type, width, color, flags);
}
export function readBorder80(value: Reader): BorderLine {
  const [width = 0, type = 0, ico = 0, flags = 0] = value.bytes(4);
  return border(type, width, paletteColor(ico), flags);
}

// Pictures are only for the borders of pages. A thick line is a single one of its width: Word does not open a file in which it has its own number.
const borderType = ({ style }: BorderLine, isOfPage: boolean): number => {
  const at = LINES.indexOf(style === 'thick' ? 'single' : style);
  return at >= 0 ? at : isOfPage && PICTURES.includes(style) ? ART + PICTURES.indexOf(style) : 1;
};
export const lineOfType = (type: number): string | undefined => LINES[type];

function borderBytes(line: BorderLine, isOfPage: boolean): readonly [width: number, type: number, flags: number] {
  const type = borderType(line, isOfPage), thinnest = line.width > 0 ? 1 : 0; // no width is not a thin line in LibreOffice, but a usual one
  return [
    Math.min(255, Math.max(thinnest, Math.round(type < ART ? line.width * 8 : line.width))), type,
    Math.min(31, Math.round(line.space ?? 0)) | (line.shadow ? 32 : 0) | (line.frame ? 64 : 0),
  ];
}
export function writeBorder(line: BorderLine, context: WriteContext, isOfPage = false): readonly number[] {
  if (line.style === 'none') return [0, 0, 0, 255, 0, 0, 0, 0];
  const [width, type, flags] = borderBytes(line, isOfPage);
  return [...writeColor(line.color ?? AUTO, context), width, type, flags, 0];
}
export function writeBorder80(line: BorderLine, context: WriteContext, isOfPage = false): readonly number[] {
  if (line.style === 'none') return [0, 0, 0, 0];
  const [width, type, flags] = borderBytes(line, isOfPage);
  return [width, type >= 0x1a && type < ART ? 1 : type, toPalette(line.color, context), flags];
}

// ---- shading ----

// Ipat: by the names of ST_Shd. Halves of a percent that it has no name for go to the nearest one.
const PATTERNS = choice<string>({
  0: 'clear', 1: 'solid', 2: 'pct5', 3: 'pct10', 4: 'pct20', 5: 'pct25', 6: 'pct30', 7: 'pct40', 8: 'pct50', 9: 'pct60', 10: 'pct70', 11: 'pct75', 12: 'pct80',
  13: 'pct90', 14: 'horzStripe', 15: 'vertStripe', 16: 'reverseDiagStripe', 17: 'diagStripe', 18: 'horzCross', 19: 'diagCross', 20: 'thinHorzStripe',
  21: 'thinVertStripe', 22: 'thinReverseDiagStripe', 23: 'thinDiagStripe', 24: 'thinHorzCross', 25: 'thinDiagCross', 37: 'pct12', 38: 'pct15',
  43: 'pct35', 44: 'pct37', 46: 'pct45', 49: 'pct55', 51: 'pct62', 52: 'pct65', 57: 'pct85', 58: 'pct87', 60: 'pct95',
});
const NEAREST: Readonly<Record<number, number>> = {
  35: 2, 36: 3, 39: 4, 40: 5, 41: 6, 42: 43, 45: 46, 47: 8, 48: 49, 50: 9, 53: 10, 54: 11, 55: 12, 56: 57, 59: 60, 61: 60,
};

function shading(color: Color, fill: Color, type: number): Shading {
  const pattern = PATTERNS.read(NEAREST[type] ?? type);
  return { fill, ...(pattern && pattern !== 'clear' && { pattern }), color };
}

// Undefined: nothing is said about it.
export function readShading(value: Reader): Shading | undefined {
  const { at } = value, isNil = value.bytes(8).every((byte) => byte === 255);
  value.at = at;
  const own = shading(readColor(value), readColor(value), value.u16());
  return isNil ? undefined : own;
}
export function readShading80(value: Reader): Shading | undefined {
  const bits = value.u16();
  return bits === 0xffff ? undefined : shading(paletteColor(bits & 31), paletteColor((bits >> 5) & 31), bits >> 10);
}
export const isPlain = ({ fill, color, pattern }: Shading): boolean => !pattern && (!fill || 'auto' in fill) && (!color || 'auto' in color);

// With the pattern 'nil' there is none, whatever the colors.
const parts = ({ pattern = 'clear', color = AUTO, fill = AUTO }: Shading): readonly [Color, Color, number] => (pattern === 'nil' ? [AUTO, AUTO, 0] : [color, fill, PATTERNS.write(pattern) ?? 0]);
export function writeShading(shading: Shading, context: WriteContext): readonly number[] {
  const [color, fill, type] = parts(shading);
  return [...writeColor(color, context), ...writeColor(fill, context), ...u16(type)];
}
export function writeShading80(shading: Shading, context: WriteContext): readonly number[] {
  const [color, fill, type] = parts(shading);
  return u16(toPalette(color, context) | (toPalette(fill, context) << 5) | (type << 10));
}

// ---- dates and tracked changes ----

// DTTM: minutes, hours, day, month, years since 1900, day of the week.
export function readDate(bits: number): string | undefined {
  const month = (bits >>> 16) & 15, day = (bits >>> 11) & 31, hour = (bits >>> 6) & 31, minute = bits & 63;
  if (!month || month > 12 || !day || hour > 23 || minute > 59) return undefined;
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${1900 + ((bits >>> 20) & 511)}-${two(month)}-${two(day)}T${two(hour)}:${two(minute)}:00Z`;
}
export function writeDate(text: string | undefined): number {
  const [, year, month, day, hour, minute] = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(text ?? '')?.map(Number) ?? [];
  if (!year || year < 1900 || !month || !day) return 0;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return ((minute || 0) | ((hour || 0) << 6) | (day << 11) | (month << 16) | (((year - 1900) & 511) << 20) | (weekday << 29)) >>> 0;
}

export const revision = (author: string | undefined, date: string | undefined): Revision => ({ ...(author !== undefined && { author }), ...(date && { date }) });

// PropRMark: that the formatting was changed, by whom and when. Undefined if it was not.
export function readChange(value: Reader, context: ReadContext): Revision | undefined {
  const changed = value.u8() !== 0, author = value.i16();
  return changed ? revision(context.authors[author], readDate(value.u32())) : undefined;
}
export const writeChange = ({ author, date }: Revision, context: WriteContext): readonly number[] =>
  [1, ...u16(context.author(author)), ...u32(writeDate(date))];

// ---- numbers ----

// MSONFC ([MS-OSHARED] 2.2.1.3), by the names of ST_NumberFormat.
export const NUMBER_FORMATS = choice<string>({
  ...[
    'decimal', 'upperRoman', 'lowerRoman', 'upperLetter', 'lowerLetter', 'ordinal', 'cardinalText', 'ordinalText', 'hex', 'chicago', 'ideographDigital',
    'japaneseCounting', 'aiueo', 'iroha', 'decimalFullWidth', 'decimalHalfWidth', 'japaneseLegal', 'japaneseDigitalTenThousand', 'decimalEnclosedCircle',
    'decimalFullWidth2', 'aiueoFullWidth', 'irohaFullWidth', 'decimalZero', 'bullet', 'ganada', 'chosung', 'decimalEnclosedFullstop', 'decimalEnclosedParen',
    'decimalEnclosedCircleChinese', 'ideographEnclosedCircle', 'ideographTraditional', 'ideographZodiac', 'ideographZodiacTraditional', 'taiwaneseCounting',
    'ideographLegalTraditional', 'taiwaneseCountingThousand', 'taiwaneseDigital', 'chineseCounting', 'chineseLegalSimplified', 'chineseCountingThousand',
    'decimal', 'koreanDigital', 'koreanCounting', 'koreanLegal', 'koreanDigital2', 'hebrew1', 'arabicAlpha', 'hebrew2', 'arabicAbjad', 'hindiVowels',
    'hindiConsonants', 'hindiNumbers', 'hindiCounting', 'thaiLetters', 'thaiNumbers', 'thaiCounting', 'vietnameseCounting', 'numberInDash', 'russianLower',
    'russianUpper',
  ],
  255: 'none',
});
