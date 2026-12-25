// The parts of a cell's look that styles.xml lists: fills, borders, alignment (CT_Fill, CT_Border, CT_CellAlignment).
import { attribute, child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CellAlign, CellBorder, CellBorders, CellFill } from '../model.ts';
import {
  flag, flagOn, integer, number, readColor, readFields, words, writeColor, writeFields, type Codec, type Fields,
} from './fields.ts';

// ---- fills ----

export function readFill(element: XmlElement | undefined, inDifferential = false): CellFill | undefined {
  const pattern = child(element, 'x:patternFill'), gradient = child(element, 'x:gradientFill');
  if (gradient) return readGradient(gradient);
  if (!pattern) return undefined;
  const front = readColor(child(pattern, 'x:fgColor')), back = readColor(child(pattern, 'x:bgColor'));
  const type = attribute(pattern, 'patternType') ?? (inDifferential && (front || back) ? 'solid' : 'none');
  // In differential formats what is solid has the background's color, everywhere else that of the pattern.
  const [color, background] = inDifferential && type === 'solid' && back ? [back, front] : [front, back];
  return { type: 'pattern', pattern: type, ...(color && { color }), ...(background && { background }) };
}

function readGradient(element: XmlElement): CellFill {
  const { type, degree } = element.attributes;
  const side = (name: string): number => number.read(attribute(element, name) ?? '') ?? 0;
  const angle = number.read(degree ?? '');
  return {
    type: 'gradient',
    ...(type === 'path'
      ? { box: { left: side('left'), right: side('right'), top: side('top'), bottom: side('bottom') } }
      : angle
        ? { angle }
        : {}),
    stops: [...elements(element, 'x:stop')].map((stop) => ({
      at: number.read(attribute(stop, 'position') ?? '') ?? 0,
      color: readColor(child(stop, 'x:color')) ?? { auto: true },
    })),
  };
}

export function writeFill(fill: CellFill, inDifferential = false): XmlElement {
  if (fill.type === 'gradient') {
    const { angle, box, stops } = fill;
    const sides = box && Object.fromEntries(Object.entries(box).map(([side, value]) => [side, value || undefined]));
    return xml(
      'x:fill', null,
      xml(
        'x:gradientFill',
        box ? { type: 'path', ...sides } : { degree: angle },
        stops.map(({ at, color }) => xml('x:stop', { position: at }, writeColor(color))),
      ),
    );
  }
  const { pattern, color, background } = fill, isSwapped = inDifferential && pattern === 'solid';
  const [front, back] = isSwapped ? [background, color] : [color, background];
  return xml(
    'x:fill', null,
    xml(
      'x:patternFill',
      { patternType: isSwapped && back && !front ? undefined : pattern },
      writeColor(front, 'x:fgColor'),
      writeColor(back, 'x:bgColor'),
    ),
  );
}

// ---- borders ----

// By the order they are written in. Strict files say start and end.
const SIDES = [
  ['left', 'x:left', 'x:start'],
  ['right', 'x:right', 'x:end'],
  ['top', 'x:top', 'x:top'],
  ['bottom', 'x:bottom', 'x:bottom'],
  ['diagonal', 'x:diagonal', 'x:diagonal'],
  ['insideVertical', 'x:vertical', 'x:vertical'],
  ['insideHorizontal', 'x:horizontal', 'x:horizontal'],
] as const;
const DIAGONALS: Fields<CellBorders> = { diagonalUp: ['diagonalUp', flag], diagonalDown: ['diagonalDown', flag] };
const LINES = words([
  'none', 'thin', 'medium', 'dashed', 'dotted', 'thick', 'double', 'hair', 'mediumDashed', 'dashDot', 'mediumDashDot',
  'dashDotDot', 'mediumDashDotDot', 'slantDashDot',
]);

export function readBorders(element: XmlElement): CellBorders {
  const sides = SIDES.flatMap(([side, name, other]): [string, CellBorder][] => {
    const line = child(element, name) ?? child(element, other);
    if (!line) return [];
    const style = LINES.read(attribute(line, 'style') ?? '') ?? 'none',
      color = style === 'none' ? undefined : readColor(child(line, 'x:color'));
    return [[side, { style, ...(color && { color }) }]];
  });
  return { ...Object.fromEntries(sides), ...readFields(element, DIAGONALS) };
}

export function writeBorders(borders: CellBorders, inDifferential = false): XmlElement {
  return xml('x:border', writeFields(borders, DIAGONALS), SIDES.map(([side, name]) => {
    const line = borders[side];
    if (!line) return inDifferential || side.startsWith('inside') ? undefined : xml(name);
    return xml(name, line.style === 'none' ? null : { style: line.style }, line.style !== 'none' && writeColor(line.color));
  }));
}

// ---- alignment ----

const rotation: Codec<number | 'stacked'> = { // 91 to 180 are down from the line
  read: (text) => {
    const value = number.read(text);
    return value === undefined || value === 0 || value < 0 || (value > 180 && value !== 255)
      ? undefined
      : value === 255
        ? 'stacked'
        : value > 90
          ? 90 - value
          : value;
  },
  write: (value) => (value === 'stacked' ? '255' : integer.write(value < 0 ? 90 - value : value)),
};
const READING = { context: '0', ltr: '1', rtl: '2' } as const;
export const ALIGN: Fields<CellAlign> = {
  horizontal: ['horizontal', words(['general', 'left', 'center', 'right', 'fill', 'justify', 'centerContinuous', 'distributed'])],
  vertical: ['vertical', words(['top', 'center', 'bottom', 'justify', 'distributed'])],
  rotation: ['textRotation', rotation],
  wrap: ['wrapText', flag],
  indent: ['indent', integer],
  justifyLastLine: ['justifyLastLine', flag],
  shrink: ['shrinkToFit', flag],
  readingOrder: ['readingOrder', words(['context', 'ltr', 'rtl'], READING)],
};

// Differential formats say what is not, too.
const either: Codec<boolean> = { read: (text) => flag.read(text) ?? false, write: (value) => (value ? '1' : '0') };
const ALIGN_IN_DIFFERENTIAL: Fields<CellAlign> = {
  ...ALIGN,
  wrap: ['wrapText', either],
  justifyLastLine: ['justifyLastLine', either],
  shrink: ['shrinkToFit', either],
};

export const readAlign = (element: XmlElement, inDifferential = false): CellAlign =>
  readFields(element, inDifferential ? ALIGN_IN_DIFFERENTIAL : ALIGN);
export const writeAlign = (align: CellAlign, inDifferential = false): XmlElement =>
  xml('x:alignment', writeFields(align, inDifferential ? ALIGN_IN_DIFFERENTIAL : ALIGN));

export const PROTECTION: Fields<{ readonly locked?: boolean; readonly formulaHidden?: boolean }> = {
  locked: ['locked', flagOn],
  formulaHidden: ['hidden', flag],
};
export const PROTECTION_IN_DIFFERENTIAL: typeof PROTECTION = { locked: ['locked', either], formulaHidden: ['hidden', either] };
