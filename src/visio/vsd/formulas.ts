// Formulas as binary drawings have them: what they are made of in the order in which it is worked out, so `Width*0.5` is Width,
// 0.5, times. Parentheses are in them as well, so that they can be written as somebody typed them. Whatever is not known here
// makes a formula unreadable as a whole, and then its cell has a value only.
import { fromBase64 } from '../../core/base64.ts';
import { entryOf } from '../../core/entries.ts';
import { decodeCharacters } from '../../core/image/charsets.ts';
import { readGuid } from '../../core/package/cfb.ts';
import { UNITS as SIZES } from '../formula/units.ts';
import { viewOf } from './container.ts';
import { GROUP_ROWS, layoutsFor } from './layouts.ts';

export interface PointName { readonly name: string; readonly index: number }
export type NamedPoints = ReadonlyMap<number, ReadonlyMap<string, PointName>>;

export interface Names {
  readonly isWide: boolean;                // texts have two bytes a letter
  readonly isOld: boolean;                 // through version 5: what refers to something has two bytes and not four
  readonly charset?: number;               // default character set of the drawing before Unicode
  readonly pageName?: (id: number) => string | undefined;
  readonly sheet?: number;                 // the shape that the formula is of
  readonly points?: NamedPoints;           // by target shape, for both local and cross-shape references
  nameOf(number: number): string | undefined; // of a row
}

// ---- units ----

// What the unit of a number is called, by Visio's own numbers for them (VisUnitCodes).
const UNIT_NAMES: Readonly<Record<number, string>> = {
  0x21: 'PER', 0x24: 'AC', 0x25: 'HA', 0x28: 'DATE', 0x2a: 'DE', 0x2b: 'EW', 0x2c: 'ED', 0x2d: 'EH', 0x2e: 'EM', 0x2f: 'ES', 0x30: 'DT', 0x31: 'P_PT', 0x32: 'PT', 0x33: 'P', 0x34: 'C_D', 0x35: 'D', 0x36: 'C', 0x3f: 'DP', 0x40: 'DL',
  0x41: 'IN', 0x42: 'FT', 0x43: 'F_I', 0x44: 'MI', 0x45: 'CM', 0x46: 'MM', 0x47: 'M', 0x48: 'KM', 0x49: 'IN_F', 0x4a: 'MI_F', 0x4b: 'YD', 0x4c: 'NM', 0x50: 'DA', 0x51: 'DEG', 0x52: 'AD', 0x53: 'RAD', 0x54: 'AM', 0x55: 'AS', 0x6f: 'CY',
};
export const PLAIN_NUMBER = 0x20;
export const unitName = (code: number): string | undefined => UNIT_NAMES[code];

// Those that are a way to show a number, and what one writes in a formula for them.
const WRITTEN: Readonly<Record<string, string>> = { PER: '%', IN_F: 'IN', MI_F: 'MI', F_I: 'FT', P_PT: 'P', C_D: 'C', DA: 'DEG', AD: 'DEG' };
const NO_SIZE = new Set(['DP', 'DL', 'DT']);

const numberText = (value: number, digits = 15): string => String(Number(value.toPrecision(digits)));

function withUnit(value: number, code: number): string | undefined {
  const name = unitName(code);
  if (name === undefined || !Number.isFinite(value) || name === 'CY') return undefined;
  if (name === 'DATE') return `DATETIME(${numberText(value)})`;
  const written = entryOf(WRITTEN, name) ?? name, size = NO_SIZE.has(name) ? 1 : entryOf(SIZES, written === '%' ? 'PER' : written)?.size;
  return size === undefined ? undefined : `${numberText(value / size, size === 1 ? 15 : 13)}${written}`;
}

// ---- cells and functions ----

const words = (list: string): readonly string[] => list.split(' ');

// The cells of the sheet that a formula stands in or of another one, by number.
const CELLS: Readonly<Record<number, string>> = {
  0x00: 'PinX', 0x01: 'PinY', 0x02: 'Width', 0x03: 'Height', 0x04: 'LocPinX', 0x05: 'LocPinY', 0x06: 'Angle', 0x07: 'FlipX', 0x08: 'FlipY', 0x09: 'ResizeMode', 0x0a: 'BeginX', 0x0b: 'BeginY', 0x0c: 'EndX', 0x0d: 'EndY',
  0x0e: 'LineWeight', 0x0f: 'LineColor', 0x10: 'LinePattern', 0x11: 'FillForegnd', 0x12: 'FillBkgnd', 0x13: 'FillPattern', 0x14: 'ShdwForegnd', 0x15: 'ShdwBkgnd', 0x16: 'ShdwPattern', 0x1d: 'TxtPinX', 0x1e: 'TxtPinY', 0x1f: 'TxtWidth', 0x20: 'TxtHeight', 0x21: 'TxtLocPinX',
  0x22: 'TxtLocPinY', 0x23: 'TxtAngle', 0x28: 'ImgWidth', 0x29: 'ImgHeight', 0x2d: 'BeginArrow', 0x2e: 'EndArrow', 0x2f: 'EndArrowSize', 0x30: 'Rounding', 0x31: 'VerticalAlign', 0x32: 'TopMargin', 0x33: 'BottomMargin', 0x34: 'LeftMargin', 0x35: 'RightMargin', 0x3c: 'LockDelete', 0x42: 'LockTextEdit', 0x48: 'LockFromGroupFormat', 0x4b: 'TheData', 0x4c: 'TheText', 0x4d: 'EventDblClick', 0x4e: 'EventXFMod', 0x4f: 'EventDrop',
  0x51: 'DrawingScale', 0x52: 'PageScale', 0x53: 'PageWidth', 0x54: 'PageHeight', 0x55: 'ShdwOffsetX', 0x56: 'ShdwOffsetY', 0x57: 'NoObjHandles', 0x58: 'NonPrinting', 0x59: 'NoCtlHandles', 0x5a: 'NoAlignBox', 0x5b: 'UpdateAlignBox', 0x5c: 'HideText', 0x62: 'LineCap', 0x65: 'WalkPreference', 0x66: 'BegTrigger', 0x67: 'EndTrigger', 0x9e: 'TextDirection',
  0xcd: 'LineColorTrans', 0xce: 'FillForegndTrans', 0xcf: 'FillBkgndTrans', 0xd0: 'ShdwForegndTrans', 0xd1: 'ShdwBkgndTrans', 0xdd: 'ShapeShdwType', 0xde: 'ShapeShdwOffsetX', 0xdf: 'ShapeShdwOffsetY',
  0xe0: 'ShapeShdwObliqueAngle', 0xe1: 'ShapeShdwScaleFactor', 0xf5: 'DropOnPageScale',
};

// The cells of rows, in Visio's order. Rows of the first kind are called by their number, those of the second by their name.
const NUMBERED: Readonly<Record<number, readonly [section: string, cells: readonly string[]]>> = { 0x06: ['Scratch', words('X Y A B C D')], 0x07: ['Connections', words('X Y A B C D')] };
const NAMED: Readonly<Record<number, readonly [section: string, cells: readonly string[]]>> = {
  0x09: ['Controls', words('X Y XDyn YDyn XCon YCon CanGlue - Prompt')], 0xf2: ['User', words('Value Prompt')], 0xf3: ['Prop', words('Value Prompt Label Format SortKey Type Invisible Verify DataLinked - - - - - LangID Calendar')],
  0xf0: ['Actions', words('Menu - - Action Checked Disabled ReadOnly Invisible BeginGroup FlyoutChild - - - - TagName ButtonFace SortKey')], 0xf4: ['Hyperlink', words('Description Address SubAddress ExtraInfo Frame NewWindow - Default Invisible - - - - - - SortKey')],
};
const CHARACTER = [...words('Font Color Style Case Pos FontScale - Size DblUnderline Overline Strikethru - - DoubleStrikethrough - - Letterspace ColorTrans'), ...Array<string>(33).fill('-'), ...words('AsianFont ComplexScriptFont LocalizeFont ComplexScriptSize - - LangID')];
const SINGLE: Readonly<Record<number, readonly [section: string, cells: readonly string[]]>> = {
  0x03: ['Char', CHARACTER],
  0x04: ['Para', words('IndFirst IndLeft IndRight SpLine SpBefore SpAfter HorzAlign Bullet BulletStr BulletFont LocalizeBulletFont BulletFontSize TextPosAfterBullet Flags')], 0x08: ['Fields', words('Value EditMode Format Type UICat UICod UIFmt Calendar - - ObjectKind')],
};
const BY_PLACE = new Set([0x09, 0xf0]);     // which had no names before Visio 2003
const WHOLE_SHAPE = 1, layouts = layoutsFor(11).cells, FIRST_GEOMETRY = 0x0a, LAST_GEOMETRY = 0xef, GEOMETRY = words('X Y A B C D E');

// What a cell of a row is called: 'Geometry1.X2', 'Scratch.A1', 'User.Margin', 'Char.Size'.
const CONNECTION_CELLS = words('X Y DirX DirY Type AutoGen - Prompt');
function cellOfRow(row: number, section: number, index: number, names: Names, owner: number | undefined): string | undefined {
  const pick = (cells: readonly string[]): string | undefined => (cells[index] === '-' ? undefined : cells[index]);
  if (section >= FIRST_GEOMETRY && section <= LAST_GEOMETRY) {
    const cell = pick(GEOMETRY), geometry = `Geometry${section - FIRST_GEOMETRY + 1}`;
    return row === 0 ? (entryOf({ 0: 'NoFill', 1: 'NoLine', 2: 'NoShow', 3: 'NoSnap', 4: 'Path' }, String(index)) ?? '').replace(/^(?=.)/, `${geometry}.`) || undefined : cell && `${geometry}.${cell}${row}`;
  }
  if (section === 0x05 && index > 0 && index <= 180) { // one position/alignment/leader triple per tab stop
    const tab = Math.floor((index - 1) / 3), cell = ['Position', 'Alignment', 'Leader'][(index - 1) % 3];
    return `Tabs.${cell}${tab}${row ? `[${row + 1}]` : ''}`;
  }
  if (section === WHOLE_SHAPE) return layouts.get(GROUP_ROWS[row] ?? 0)?.fields[index]?.cell;
  // Section 7 uses the index of an ordinary point but a document name ID for a named point.
  // Both kinds have the same token. The target shape determines how to interpret the number.
  if (section === 7 && owner !== undefined) {
    const points = names.points?.get(owner), name = points && names.nameOf(row), point = name && points?.get(name);
    if (point) {
      const cell = pick(CONNECTION_CELLS);
      return cell && `Connections.${point.name}.${cell}`;
    }
  }
  const numbered = NUMBERED[section], named = NAMED[section], single = SINGLE[section];
  if (numbered) return pick(numbered[1]) && `${numbered[0]}.${pick(numbered[1])}${row + 1}`;
  if (single) return pick(single[1]) && `${single[0]}.${pick(single[1])}${row ? `[${row + 1}]` : ''}`;
  const name = named && (!names.isWide && BY_PLACE.has(section) ? `Row_${row + 1}` : names.nameOf(row)), cell = named && pick(named[1]);
  return name && cell && `${named[0]}.${name}.${cell}`;
}

// By number: the name, and how many arguments there are if a formula does not say it.
const FUNCTIONS: Readonly<Record<number, readonly [name: string, count: number]>> = {
  0x08: ['SUM', 0], 0x09: ['MAX', 0], 0x0a: ['MIN', 0], 0x0b: ['PNT', 2], 0x0c: ['PNTX', 1], 0x0d: ['PNTY', 1], 0x0e: ['LOC', 1], 0x0f: ['ABS', 1], 0x11: ['SQRT', 1], 0x12: ['ATAN2', 2], 0x14: ['RAD', 1], 0x15: ['DEG', 1], 0x16: ['IF', 3], 0x1d: ['AND', 0], 0x1e: ['OR', 0], 0x1f: ['NOT', 1],
  0x20: ['BITAND', 2], 0x21: ['BITOR', 2], 0x22: ['BITXOR', 2], 0x24: ['COS', 1], 0x26: ['SIN', 1], 0x28: ['TAN', 1], 0x2d: ['TEXTWIDTH', 0], 0x2e: ['TEXTHEIGHT', 2], 0x31: ['REF', 0], 0x33: ['PAR', 1], 0x34: ['_ELLIPSE_THETA', 6], 0x35: ['_ELLIPSE_ECC', 7], 0x37: ['EVALTEXT', 1], 0x3c: ['NOW', 0], 0x3d: ['INT', 1], 0x3e: ['_MOD', 2], 0x3f: ['ROUND', 2], 0x40: ['TRUNC', 2],
  0x41: ['GUARD', 1], 0x42: ['MAGNITUDE', 4], 0x4a: ['NA', 0], 0x4b: ['DEFAULTEVENT', 0], 0x4c: ['OPENTEXTWIN', 0], 0x4d: ['OPENGROUPWIN', 0], 0x51: ['RUNADDON', 1], 0x53: ['ISERROR', 1], 0x54: ['ISERR', 1], 0x58: ['ACOS', 1], 0x59: ['ASIN', 1], 0x5a: ['ATAN', 1], 0x5b: ['SIGN', 0], 0x5d: ['ANG360', 1], 0x5f: ['CEILING', 0], 0x60: ['GRAVITY', 0], 0x61: ['RECTSECT', 5], 0x62: ['MODULUS', 2],
  0x64: ['USERUI', 3], 0x65: ['_UCON_C1', 5], 0x66: ['_UCON_C2', 2], 0x67: ['_UCON_D1', 5], 0x68: ['_UCON_D2', 2],
  0x69: ['_UCON_X1', 10], 0x6a: ['_UCON_X2', 8], 0x6b: ['_UCON_Y1', 10], 0x6c: ['_UCON_Y2', 8],
  0x6d: ['_UCON_SIMPLE', 8], 0x6e: ['_UCON_BEGTYP', 5], 0x6f: ['_UCON_ENDTYP', 5], 0x70: ['_WALKGLUE', 3], 0x73: ['_XFTRIGGER', 1],
  0x74: ['_UCON_C3', 2], 0x75: ['_UCON_D3', 2], 0x76: ['_UCON_X3', 9], 0x77: ['_UCON_Y3', 9], 0x78: ['_UCON_GEOTYP', 2],
  0x79: ['RUNADDONWARGS', 2], 0x7a: ['DEPENDSON', 0], 0x7c: ['FORMAT', 2], 0x7d: ['CHAR', 1], 0x7e: ['SETF', 2], 0x7f: ['LOOKUP', 0], 0x80: ['INDEX', 0], 0x82: ['DOCMD', 1], 0x83: ['RGB', 3], 0x84: ['HSL', 3], 0x85: ['RED', 1], 0x86: ['GREEN', 1], 0x87: ['BLUE', 1], 0x88: ['HUE', 1],
  0x89: ['SAT', 1], 0x8a: ['LUM', 1], 0x8b: ['USE', 0], 0x8c: ['DATEVALUE', 1], 0x8e: ['DATETIME', 0], 0x97: ['CY', 0], 0x9a: ['FORMATEX', 0], 0x9b: ['CALLTHIS', 0], 0x9c: ['HYPERLINK', 0], 0x9d: ['INTERSECTX', 6], 0x9e: ['INTERSECTY', 6], 0x9f: ['POLYLINE', 0], 0xa1: ['NURBS', 0], 0xa2: ['LOCTOLOC', 3], 0xa3: ['LOCTOPAR', 3], 0xa4: ['ANGLETOLOC', 3], 0xa5: ['ANGLETOPAR', 3], 0xa6: ['DOCCREATION', 0], 0xa8: ['DOCLASTEDIT', 0], 0xa9: ['DOCLASTSAVE', 0], 0xaa: ['PAGECOUNT', 0],
  0xab: ['CREATOR', 0], 0xac: ['DESCRIPTION', 0], 0xad: ['DIRECTORY', 0], 0xae: ['FILENAME', 0], 0xaf: ['KEYWORDS', 0], 0xb0: ['SUBJECT', 0], 0xb1: ['TITLE', 0], 0xb2: ['MANAGER', 0], 0xb3: ['CATEGORY', 0], 0xb4: ['COMPANY', 0], 0xb7: ['PAGENAME', 0], 0xb8: ['PAGENUMBER', 0], 0xbc: ['LISTSEP', 0], 0xbd: ['ID', 0], 0xc0: ['NAME', 0], 0xc1: ['MASTERNAME', 0],
  0xc2: ['FIELDPICTURE', 1], 0xc3: ['STRSAME', 0], 0xc5: ['SHAPETEXT', 0], 0xc8: ['FORMULAEXISTS', 1], 0xca: ['FIND', 0], 0xcb: ['LEFT', 0], 0xd3: ['BOUND', 0], 0xd8: ['SETATREF', 0], 0xd9: ['SETATREFEXPR', 0], 0xda: ['SETATREFEVAL', 1], 0xdb: ['THEME', 1], 0xdc: ['TINT', 2], 0xdd: ['SHADE', 2], 0xde: ['TONE', 2], 0xdf: ['LUMDIFF', 2],
  0xe2: ['BLEND', 3], 0xe3: ['THEMEGUARD', 1], 0xe4: ['CELLISTHEMED', 1], 0xe5: ['THEMERESTORE', 1], 0xe6: ['EVALCELL', 0], 0xe7: ['ARG', 0], 0xec: ['MSOTINT', 2],
  0xee: ['PATHLENGTH', 0], 0xef: ['POINTALONGPATH', 0], 0xf1: ['NEARESTPOINTONPATH', 3], 0xf5: ['LISTORDER', 0], 0x10f: ['THEMEVAL', 0], 0x110: ['ISTHEMED', 0],
};

// ---- reading ----

const OPERATORS: Readonly<Record<number, string>> = { 0x03: '+', 0x04: '-', 0x05: '*', 0x06: '/', 0x07: '^', 0x08: '&', 0x09: '<', 0x0a: '<=', 0x0b: '=', 0x0c: '>=', 0x0d: '>', 0x0e: '<>' };
const PLUS = 0x12, MINUS = 0x13, PERCENT = 0x14, GUID = 0x5f, TEXT = 0x60, TRUTH = 0x61, WHOLE = 0x62, LONG_TEXT = 0x69, CELL_OF_OTHER_ROW = 0x70, CELL_OF_ROW = 0x72, CELL_OF_OTHER = 0x74, CELL = 0x75, REFERENCE = 0x76, END_OF_IF = 0x90, AND = 0x91, OR = 0x92, ELSE = 0x93, NOTHING = 0xf0; // where a reference was to something that is gone
const IF_ERROR = 0x94, TEST_ERROR = 0x95, INDIRECT = 0xeb;
const NURBS = 0x8a, POLYLINE = 0x8b, FIXED = new Set([0x7a, 0x80]), COUNTED = new Set([0x7b, 0x81]), JUMPS = new Set([0xa0, 0xa1, 0xa2, 0xa3]), POINT = 0xe1, PARENTHESES = 0xe4, MISSING = 0xe5, END = 0xfe;
const CELL_NUMBERS = 0x60, FUNCTION_NUMBERS = 0x40, LONGEST = 65_536;

// A stencil can have hundreds of thousands of coordinates of the form Width*0.25 or Height*1. Read them
// straight from the record, sharing the strings for repeated scales within this drawing.
export type ScaleReader = (view: DataView, at: number, end: number) => string | undefined;

export function scalesFor(isOld: boolean): ScaleReader {
  const size = isOld ? 2 : 4, width = CELL_NUMBERS * 2 ** (isOld ? 8 : 24) + 2, height = width + 1;
  const x = new Map<number, string>(), y = new Map<number, string>(), multiply = 0x05;
  return (view, at, end) => {
    const count = end - at - size - 4;
    if ((count !== 8 && count !== 2) || view.getUint8(at) !== CELL || view.getUint8(end - 2) !== multiply || view.getUint8(end - 1) !== END) return undefined;
    const cell = isOld ? view.getUint16(at + 1, true) : view.getUint32(at + 1, true);
    if ((cell !== width && cell !== height) || view.getUint8(at + 1 + size) !== (count === 8 ? PLAIN_NUMBER : WHOLE)) return undefined;
    const value = count === 8 ? view.getFloat64(at + 2 + size, true) : view.getUint16(at + 2 + size, true);
    if (!Number.isFinite(value)) return undefined;
    const scales = cell === width ? x : y, known = scales.get(value);
    if (known !== undefined) return known;
    const formula = (cell === width ? 'Width*' : 'Height*') + numberText(value);
    if (scales.size < 8192) scales.set(value, formula);
    return formula;
  };
}

export function readFormula(data: Uint8Array, names: Names): string | undefined {
  if (data.length > LONGEST) return undefined;
  const view = viewOf(data), stack: string[] = [], size = names.isOld ? 2 : 4;
  let at = 0;
  const number = (from: number): number => (names.isOld ? view.getUint16(from, true) : view.getUint32(from, true));
  const numberOf = (kind: number, from: number): number => number(from) - kind * 2 ** (names.isOld ? 8 : 24); // of a cell or a function: the last byte says which
  const take = (count: number): readonly string[] | undefined => (count <= stack.length ? stack.splice(stack.length - count, count) : undefined);
  const put = (text: string | undefined): boolean => text !== undefined && stack.push(text) > 0;
  const call = (name: string | undefined, count: number): boolean => {
    const given = name === undefined ? undefined : take(count);
    if (name === 'PAGENAME' && given?.[0]?.endsWith('!SheetRef()')) {
      return put(`${given[0].slice(0, -'SheetRef()'.length)}PAGENAME(${given.slice(1).join(',')})`);
    }
    return put(given && `${name}(${given.join(',')})`);
  };
  const sheet = (id: number): string => (id ? `Sheet.${id}!` : 'ThePage!');
  const cell = (from: number): string | undefined => CELLS[numberOf(CELL_NUMBERS, from)];
  const ofRow = (from: number, owner = names.sheet): string | undefined => cellOfRow(number(from), data[from + size]!, data[from + size + 1]!, names, owner);

  const step = (token: number): boolean => {
    const from = at, operator = OPERATORS[token];
    if (operator) {
      const pair = take(2);
      return put(pair && pair.join(operator));
    }
    if (token === PLAIN_NUMBER || unitName(token) !== undefined) {
      at += 8;
      const value = view.getFloat64(from, true);
      return put(token === PLAIN_NUMBER ? (Number.isFinite(value) ? numberText(value) : undefined) : withUnit(value, token));
    }
    if (token === MINUS || token === PLUS || token === PERCENT || token === PARENTHESES) {
      const [last] = take(1) ?? [];
      return put(last === undefined ? last : token === MINUS ? `-${last}` : token === PLUS ? `+${last}` : token === PERCENT ? `${last}%` : `(${last})`);
    }
    if (JUMPS.has(token)) { at += size; return true; } // where to go on, for whoever works the formula out
    if (token === ELSE || token === NOTHING) return true;
    if (token === END_OF_IF) return call('IF', 3);
    if (token === TEST_ERROR) { // IFERROR tests a copy of the value with ISERROR and keeps the original.
      if (data[at++] !== 0x80 || numberOf(FUNCTION_NUMBERS, at) !== 0x53) return false;
      at += size;
      return stack.length > 0;
    }
    if (token === IF_ERROR) return call('IFERROR', 2);
    if (token === AND || token === OR) { // the number counts what they are of and the jumps between
      at += names.isOld ? 1 : 4;
      return call(token === AND ? 'AND' : 'OR', ((names.isOld ? view.getUint8(from) : view.getUint32(from, true)) + 1) / 2);
    }
    if (FIXED.has(token)) {
      at += size;
      const known = FUNCTIONS[numberOf(FUNCTION_NUMBERS, from)];
      return call(known?.[0], known?.[1] ?? 0);
    }
    if (COUNTED.has(token)) {
      const counted = names.isOld ? 1 : 4;
      at += counted + size;
      return call(FUNCTIONS[numberOf(FUNCTION_NUMBERS, from + counted)]?.[0], names.isOld ? view.getUint8(from) : view.getUint32(from, true));
    }
    if (token === INDIRECT) {
      // A function such as CONTAINERSHEETREF finds the sheet. The last argument names its row.
      // The type and section of the reference follow as a Base64-encoded descriptor.
      if (!names.isWide || data[at++] !== TEXT || data[at++] !== 32 || at + 66 > data.length) return false;
      const bytes = fromBase64(lettersIn(data.subarray(at, at + 64), true)), descriptor = viewOf(bytes);
      at += 66;
      if (bytes.length !== 24) return false;
      const count = descriptor.getUint32(0, true), fn = descriptor.getUint32(4, true), owner = descriptor.getUint32(8, true);
      if (fn === 0x400000f3 && count === 0 && bytes[16] === WHOLE_SHAPE) {
        const name = cellOfRow(descriptor.getUint32(12, true), WHOLE_SHAPE, bytes[17]!, names, owner);
        return put(name && `${owner === 0xffffffff || owner === names.sheet ? '' : sheet(owner)}LISTSHEETREF()!${name}`);
      }
      if (count !== 3 || fn !== 0x400000f8 || bytes[16] !== 0xf2 || bytes[17] !== 0) return false;
      const [index, category, named] = take(3) ?? [], row = named && /^"([\p{L}_][\p{L}\p{N}_]*)"$/u.exec(named)?.[1];
      return put(row && `CONTAINERSHEETREF(${index},${category})!User.${row}`);
    }
    if (token === CELL) { at += size; return put(cell(from)); }
    if (token === CELL_OF_OTHER) {
      at += 2 * size;
      const name = cell(from);
      return put(name && sheet(number(from + size)) + name);
    }
    if (token === CELL_OF_ROW) { at += size + 3; return put(ofRow(from)); }
    if (token === CELL_OF_OTHER_ROW) {
      at += 2 * size + 3;
      const owner = number(from), name = ofRow(from + size, owner);
      return put(name && sheet(owner) + name);
    }
    if (token === REFERENCE) {
      at += 3 * size + 5;
      // A document reference has owner zero just like the page. Only references passed by address (e.g. to SETF)
      // need GetRef; org charts and timelines read the cells' values in conditions.
      const flags = view.getUint16(from, true), owner = number(from + 2 + size), row = from + 2 + 2 * size;
      // A reference with neither row nor column names a whole shape or page. PAGENAME takes
      // that page as an implicit first argument. DEPENDSON keeps the explicit SheetRef().
      if (!names.isOld && number(row) === 0xffffffff && view.getUint16(row + size) === 0xffff) {
        if (flags === 0x400) return put(sheet(owner) + 'SheetRef()');
        if (flags !== 2) return false;
        const page = names.pageName?.(number(from + 2));
        if (!page) return false;
        const quoted = page.includes(']') || /^['"]/.test(page) ? `"${page.replaceAll('"', '""')}"` : page;
        return put(`Pages[${quoted}]!${sheet(owner)}SheetRef()`);
      }
      const name = ofRow(row, owner), prefix = flags & 4 ? 'TheDoc!' : owner === names.sheet ? '' : sheet(owner);
      return put(name && (flags === 4 || flags === 0x200 ? prefix + name : `GetRef(${prefix}${name})`));
    }
    if (token === NURBS || token === POLYLINE) { // with all of its numbers, and not as something to be worked out
      const curve = curveAt(data, token === NURBS ? from : from - 10, token === NURBS);
      at = curve?.end ?? data.length;
      return put(curve?.text);
    }
    if (token === WHOLE) { at += 2; return put(String(view.getUint16(from, true))); }
    if (token === TRUTH) { at += 1; return put(data[from] ? 'TRUE' : 'FALSE'); }
    if (token === MISSING) return put('');
    if (token === GUID) { // USE can refer to the UniqueID of a data graphic or a theme, even after its master is renamed.
      at += 16;
      return at <= data.length && put(`"{${readGuid(data, from).toUpperCase()}}"`);
    }
    if (token === TEXT || token === LONG_TEXT) {
      const count = token === TEXT ? data[from]! : view.getUint32(from, true), letter = names.isWide ? 2 : 1, start = from + (token === TEXT ? 1 : 4);
      at = start + (count + 1) * letter;
      // The token stores the two quotes of a literal quote. Preserve each pair and escape only stray single quotes.
      return put(at > data.length ? undefined : `"${lettersIn(data.subarray(start, at - letter), names.isWide, names.charset).replace(/""?/g, '""')}"`);
    }
    if (token === POINT) {
      // A point literal has a unit for each coordinate. The drawing's own length unit is implicit.
      const component = (at: number): string | undefined => {
        const code = data[at]!, value = view.getFloat64(at + 1, true);
        if (!Number.isFinite(value)) return undefined;
        return code === PLAIN_NUMBER || unitName(code) === 'DL' ? numberText(value) : withUnit(value, code);
      };
      const x = component(from), y = component(from + 9);
      at += 18;
      return put(x !== undefined && y !== undefined ? `PNT(${x},${y})` : undefined);
    }
    return false;
  };

  try {
    while (at < data.length) {
      const token = data[at++]!;
      if (token === END) return stack.length === 1 ? stack[0] : undefined;
      if (!step(token)) return undefined;
    }
  } catch (error) {
    if (error instanceof RangeError) return undefined; // it ends in the middle
    throw error;
  }
  return undefined;
}

// What a formula comes to that is nothing but a number or a text: such cells have a value and no formula.
export function constantIn(data: Uint8Array, names: Pick<Names, 'isWide' | 'charset'>): { readonly value: number | string; readonly unit?: string } | undefined {
  const token = data[0], isAlone = (length: number): boolean => data[1 + length] === END;
  if (token === PLAIN_NUMBER && isAlone(8)) return { value: viewOf(data).getFloat64(1, true) };
  if (token === WHOLE && isAlone(2)) return { value: viewOf(data).getUint16(1, true) };
  if (token === TRUTH && isAlone(1)) return { value: data[1]! };
  if ((token === TEXT && data.length >= 2) || (token === LONG_TEXT && data.length >= 5)) {
    const start = token === TEXT ? 2 : 5, count = token === TEXT ? data[1]! : viewOf(data).getUint32(1, true);
    const size = names.isWide ? 2 : 1, end = start + count * size;
    return count <= LONGEST && isAlone(end - 1 + size) ? { value: lettersIn(data.subarray(start, end), names.isWide, names.charset).replaceAll('""', '"') } : undefined;
  }
  const unit = token === undefined ? undefined : unitName(token);
  return unit !== undefined && isAlone(8) ? { value: viewOf(data).getFloat64(1, true), unit } : undefined;
}

// The numbers of a curve: for a spline where its knots end, its degree, whether x and y are parts of the size of the shape (0) or lengths
// (1), and its points, each with two numbers more. A polyline has two bytes and the points. Also where such data stands by itself.
export function curveAt(data: Uint8Array, at: number, isSpline: boolean): { readonly text: string; readonly end: number } | undefined {
  const view = viewOf(data), kinds = at + 10, first = kinds + 6, size = isSpline ? 32 : 16;
  if (first > data.length) return undefined;
  const count = view.getUint32(kinds + 2, true), end = first + count * size;
  if (!count || end > data.length) return undefined;
  const numbers = Array.from({ length: count * size / 8 }, (_, i) => view.getFloat64(first + i * 8, true));
  if (numbers.some((number) => !Number.isFinite(number))) return undefined;
  const head = [...(isSpline ? [view.getFloat64(at, true), view.getUint16(at + 8, true)] : []), data[kinds]!, data[kinds + 1]!];
  return { text: `${isSpline ? 'NURBS' : 'POLYLINE'}(${[...head, ...numbers].map((number) => numberText(number)).join(',')})`, end };
}

const WIDE = new TextDecoder('utf-16le');
export const lettersIn = (data: Uint8Array, isWide: boolean, charset = 0): string => (isWide ? WIDE.decode(data) : decodeCharacters(data, charset));
