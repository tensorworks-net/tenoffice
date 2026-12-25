// The 74 table styles that PowerPoint knows without the file saying what they are: eleven designs, most of them in black
// and in the six accent colors, each with an id of its own.
import type { Color, ThemeColorName } from '../../color.ts';
import type { CellBorders, DrawingTableStyle, Fill, Line, StyleReference } from '../model.ts';

type Parts = DrawingTableStyle['parts'];
type Part = NonNullable<Parts[keyof Parts]>;
type Design = (accent: ThemeColorName | undefined, second?: ThemeColorName) => Omit<DrawingTableStyle, 'name'>;

const theme = (name: ThemeColorName, change?: string, value = 0): Color => ({ theme: name, ...(change && { changes: [[change, value] as const] }) });
const filled = (color: Color): Fill => ({ type: 'solid', color });
const NONE: Fill = { type: 'none' }, NO_LINE: Line = { fill: NONE };
const line = (name: ThemeColorName, width = 1): Line => ({ width, compound: 'single', fill: filled(theme(name)) });
const doubled = (name: ThemeColorName): Line => ({ width: 4, compound: 'double', fill: filled(theme(name)) });
const themed = (index: number, name: ThemeColorName, change?: string, value?: number): StyleReference => ({ index, color: theme(name, change, value) });

const BOLD: Part = { text: { bold: true } };
const colored = (name: ThemeColorName, bold = true): Part => ({ text: { ...(bold && { bold }), color: theme(name) }, fontRole: 'minor' });
const sides = <T>(outer: T, inner: T | undefined = outer, vertical = inner): Partial<Record<keyof CellBorders, T>> => ({
  left: outer, right: outer, top: outer, bottom: outer, ...(inner && { insideHorizontal: inner }), ...(vertical && { insideVertical: vertical }),
});
const both = <T>(part: T): { readonly band1Horizontal: T; readonly band1Vertical: T } => ({ band1Horizontal: part, band1Vertical: part });
const ends = <T>(part: T): { readonly firstColumn: T; readonly lastColumn: T } => ({ firstColumn: part, lastColumn: part });

const themed1: Design = (accent = 'accent1') => {
  const thin = themed(1, accent), thick = themed(2, accent), { insideHorizontal: _, insideVertical: __, ...around } = sides(thin), band: Part = { fill: filled(theme(accent, 'alpha', 0.4)) };
  const plain = { insideHorizontal: NO_LINE, insideVertical: NO_LINE };
  return {
    background: { style: { fill: themed(2, accent), effect: themed(1, accent) } },
    parts: {
      whole: { ...colored('dk1', false), fill: NONE, borderStyles: sides(thin) },
      band1Horizontal: band,
      band1Vertical: { ...band, borderStyles: { top: thin, bottom: thin } },
      lastColumn: { ...BOLD, borders: { insideVertical: NO_LINE }, borderStyles: { ...around, left: thick, insideHorizontal: thin } },
      firstColumn: { ...BOLD, borders: { insideVertical: NO_LINE }, borderStyles: { ...around, right: thick, insideHorizontal: thin } },
      lastRow: { ...BOLD, fill: NONE, borders: plain, borderStyles: { ...around, top: thick, bottom: thick } },
      firstRow: { ...colored('lt1'), fill: filled(theme(accent)), borders: plain, borderStyles: { ...around, bottom: themed(2, 'lt1') } },
    },
  };
};

const themed2: Design = (accent = 'accent1') => {
  const thin = themed(1, accent, 'tint', 0.5), thick = themed(2, 'lt1');
  return {
    background: { style: { fill: themed(3, accent), effect: themed(3, accent) } },
    parts: {
      whole: { ...colored('lt1', false), fill: NONE, borders: { insideHorizontal: NO_LINE, insideVertical: NO_LINE }, borderStyles: { left: thin, right: thin, top: thin, bottom: thin } },
      ...both({ fill: filled(theme('lt1', 'alpha', 0.2)) }),
      lastColumn: { ...BOLD, borderStyles: { left: thick } },
      firstColumn: { ...BOLD, borderStyles: { right: thick } },
      lastRow: { ...BOLD, fill: NONE, borderStyles: { top: thick } },
      southEast: { borders: { left: NO_LINE, top: NO_LINE } },
      southWest: { borders: { right: NO_LINE, top: NO_LINE } },
      firstRow: { ...BOLD, fill: NONE, borderStyles: { bottom: themed(3, 'lt1') } },
      northEast: { borders: { bottom: NO_LINE } },
    },
  };
};

const light1: Design = (accent = 'tx1') => ({
  parts: {
    whole: { ...colored('tx1', false), fill: NONE, borders: { left: NO_LINE, right: NO_LINE, top: line(accent), bottom: line(accent), insideHorizontal: NO_LINE, insideVertical: NO_LINE } },
    ...both({ fill: filled(theme(accent, 'alpha', 0.2)) }),
    ...ends(BOLD),
    lastRow: { ...BOLD, fill: NONE, borders: { top: line(accent) } },
    firstRow: { ...BOLD, fill: NONE, borders: { bottom: line(accent) } },
  },
});

const light2: Design = (accent = 'tx1') => {
  const thin = themed(1, accent), beside: Part = { borderStyles: { left: thin, right: thin } };
  return {
    parts: {
      whole: { ...colored('tx1', false), fill: NONE, borders: { insideHorizontal: NO_LINE, insideVertical: NO_LINE }, borderStyles: { left: thin, right: thin, top: thin, bottom: thin } },
      band1Horizontal: { borderStyles: { top: thin, bottom: thin } },
      band1Vertical: beside, band2Vertical: beside,
      ...ends(BOLD),
      lastRow: { ...BOLD, borders: { top: doubled(accent) } },
      firstRow: { ...colored('bg1'), fillStyle: themed(1, accent) },
    },
  };
};

const light3: Design = (accent) => ({
  parts: {
    whole: { ...colored('tx1', false), fill: NONE, borders: sides(line(accent ?? 'tx1')) },
    ...both({ fill: filled(theme(accent ?? 'tx1', 'alpha', 0.2)) }),
    ...ends(BOLD),
    lastRow: { ...BOLD, fill: NONE, borders: { top: doubled(accent ?? 'tx1') } },
    firstRow: { ...BOLD, fill: NONE, borders: { bottom: line(accent ?? 'tx1', 2) } },
  },
});

const medium1: Design = (accent = 'dk1') => ({
  parts: {
    whole: { ...colored('dk1', false), fill: filled(theme('lt1')), borders: { ...sides(line(accent)), insideVertical: NO_LINE } },
    ...both({ fill: filled(theme(accent, 'tint', 0.2)) }),
    ...ends(BOLD),
    lastRow: { ...BOLD, fill: filled(theme('lt1')), borders: { top: doubled(accent) } },
    firstRow: { ...colored('lt1'), fill: filled(theme(accent)) },
  },
});

const medium2: Design = (accent = 'dk1') => {
  const strong: Part = { ...colored('lt1'), fill: filled(theme(accent)) };
  return {
    parts: {
      whole: { ...colored('dk1', false), fill: filled(theme(accent, 'tint', 0.2)), borders: sides(line('lt1')) },
      ...both({ fill: filled(theme(accent, 'tint', 0.4)) }),
      ...ends(strong),
      lastRow: { ...strong, borders: { top: line('lt1', 3) } },
      firstRow: { ...strong, borders: { bottom: line('lt1', 3) } },
    },
  };
};

const medium3: Design = (accent = 'dk1') => ({
  parts: {
    whole: {
      ...colored('dk1', false), fill: filled(theme('lt1')),
      borders: { left: NO_LINE, right: NO_LINE, top: line('dk1', 2), bottom: line('dk1', 2), insideHorizontal: NO_LINE, insideVertical: NO_LINE },
    },
    ...both({ fill: filled(theme('dk1', 'tint', 0.2)) }),
    ...ends({ ...colored('lt1'), fill: filled(theme(accent)) }),
    lastRow: { ...BOLD, fill: filled(theme('lt1')), borders: { top: doubled('dk1') } },
    southEast: colored('dk1'), southWest: colored('dk1'),
    firstRow: { ...colored('lt1'), fill: filled(theme(accent)), borders: { bottom: line('dk1', 2) } },
  },
});

const medium4: Design = (accent) => {
  const own = accent ?? 'dk1', pale = filled(theme(own, 'tint', 0.2));
  return {
    parts: {
      whole: { ...colored('dk1', false), fill: pale, borders: sides(line(own)) },
      ...both({ fill: filled(theme(own, 'tint', 0.4)) }),
      ...ends(BOLD),
      lastRow: { ...BOLD, fill: pale, borders: { top: line(own, 2) } },
      firstRow: { ...BOLD, fill: pale },
    },
  };
};

const dark1: Design = (accent) => {
  const shaded = (share: number, inBlack: number): Fill => filled(accent ? theme(accent, 'shade', share) : theme('dk1', 'tint', inBlack));
  const noLeft: Part = { borders: { left: NO_LINE } }, noRight: Part = { borders: { right: NO_LINE } };
  return {
    parts: {
      whole: { ...colored('lt1', false), fill: accent ? filled(theme(accent)) : filled(theme('dk1', 'tint', 0.2)), borders: sides(NO_LINE) },
      ...both({ fill: shaded(0.6, 0.4) }),
      lastColumn: { ...BOLD, fill: shaded(0.6, 0.6), borders: { left: line('lt1', 2) } },
      firstColumn: { ...BOLD, fill: shaded(0.6, 0.6), borders: { right: line('lt1', 2) } },
      lastRow: { ...BOLD, fill: shaded(0.4, 0.6), borders: { top: line('lt1', 2) } },
      firstRow: { ...BOLD, fill: filled(theme('dk1')), borders: { bottom: line('lt1', 2) } },
      southEast: noLeft, southWest: noRight, northEast: noLeft, northWest: noRight,
    },
  };
};

const dark2: Design = (accent = 'dk1', second = 'dk1') => ({
  parts: {
    whole: { ...colored('dk1', false), fill: filled(theme(accent, 'tint', 0.2)), borders: sides(NO_LINE) },
    ...both({ fill: filled(theme(accent, 'tint', 0.4)) }),
    ...ends(BOLD),
    lastRow: { ...BOLD, fill: filled(theme(accent, 'tint', 0.2)), borders: { top: doubled('dk1') } },
    firstRow: { ...colored('lt1'), fill: filled(theme(second)) },
  },
});

const plain = (border: Line): Design => () => ({ parts: { whole: { ...colored('tx1', false), fill: NONE, borders: sides(border) } } });

// ---- ids ----

const ACCENTS = [undefined, 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const;

// In black, then in the accents from 1 to 6; '' where there is none.
const FAMILIES: readonly (readonly [name: string, design: Design, ids: readonly string[]])[] = [
  ['Themed Style 1', themed1, ['', '3C2FFA5D-87B4-456A-9821-1D502468CF0F', '284E427A-3D55-4303-BF80-6455036E1DE7', '69C7853C-536D-4A76-A0AE-DD22124D55A5',
    '775DCB02-9BB8-47FD-8907-85C794F793BA', '35758FB7-9AC5-4552-8A53-C91805E547FA', '08FB837D-C827-4EFA-A057-4D05807E0F7C']],
  ['Themed Style 2', themed2, ['', 'D113A9D2-9D6B-4929-AA2D-F23B5EE8CBE7', '18603FDC-E32A-4AB5-989C-0864C3EAD2B8', '306799F8-075E-4A3A-A7F6-7FBC6576F1A4',
    'E269D01E-BC32-4049-B463-5C60D7B0CCD2', '327F97BB-C833-4FB7-BDE5-3F7075034690', '638B1855-1B75-4FBE-930C-398BA8C253C6']],
  ['Light Style 1', light1, ['9D7B26C5-4107-4FEC-AEDC-1716B250A1EF', '3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5', '0E3FDE45-AF77-4B5C-9715-49D594BDF05E', 'C083E6E3-FA7D-4D7B-A595-EF9225AFEA82',
    'D27102A9-8310-4765-A935-A1911B00CA55', '5FD0F851-EC5A-4D38-B0AD-8093EC10F338', '68D230F3-CF80-4859-8CE7-A43EE81993B5']],
  ['Light Style 2', light2, ['7E9639D4-E3E2-4D34-9284-5A2195B3D0D7', '69012ECD-51FC-41F1-AA8D-1B2483CD663E', '72833802-FEF1-4C79-8D5D-14CF1EAF98D9', 'F2DE63D5-997A-4646-A377-4702673A728D',
    '17292A2E-F333-43FB-9621-5CBBE7FDCDCB', '5A111915-BE36-4E01-A7E5-04B1672EAD32', '912C8C85-51F0-491E-9774-3900AFEF0FD7']],
  ['Light Style 3', light3, ['616DA210-FB5B-4158-B5E0-FEB733F419BA', 'BC89EF96-8CEA-46FF-86C4-4CE0E7609802', '5DA37D80-6434-44D0-A028-1B22A696006F', '8799B23B-EC83-4686-B30A-512413B5E67A',
    'ED083AE6-46FA-4A59-8FB0-9F97EB10719F', 'BDBED569-4797-4DF1-A0F4-6AAB3CD982D8', 'E8B1032C-EA38-4F05-BA0D-38AFFFC7BED3']],
  ['Medium Style 1', medium1, ['793D81CF-94F2-401A-BA57-92F5A7B2D0C5', 'B301B821-A1FF-4177-AEE7-76D212191A09', '9DCAF9ED-07DC-4A11-8D7F-57B35C25682E', '1FECB4D8-DB02-4DC6-A0A2-4F2EBAE1DC90',
    '1E171933-4619-4E11-9A3F-F7608DF75F80', 'FABFCF23-3B69-468F-B69F-88F6DE6A72F2', '10A1B5D5-9B99-4C35-A422-299274C87663']],
  ['Medium Style 2', medium2, ['073A0DAA-6AF3-43AB-8588-CEC1D06C72B9', '5C22544A-7EE6-4342-B048-85BDC9FD1C3A', '21E4AEA4-8DFA-4A89-87EB-49C32662AFE0', 'F5AB1C69-6EDB-4FF4-983F-18BD219EF322',
    '00A15C55-8517-42AA-B614-E9B94910E393', '7DF18680-E054-41AD-8BC1-D1AEF772440D', '93296810-A885-4BE3-A3E7-6D5BEEA58F35']],
  ['Medium Style 3', medium3, ['8EC20E35-A176-4012-BC5E-935CFFF8708E', '6E25E649-3F16-4E02-A733-19D2CDBF48F0', '85BE263C-DBD7-4A20-BB59-AAB30ACAA65A', 'EB344D84-9AFB-497E-A393-DC336BA19D2E',
    'EB9631B5-78F2-41C9-869B-9F39066F8104', '74C1A8A3-306A-4EB7-A6B1-4F7E0EB9C5D6', '2A488322-F2BA-4B5B-9748-0D474271808F']],
  ['Medium Style 4', medium4, ['D7AC3CCA-C797-4891-BE02-D94E43425B78', '69CF1AB2-1976-4502-BF36-3FF5EA218861', '8A107856-5554-42FB-B03E-39F5DBC370BA', '0505E3EF-67EA-436B-97B2-0124C06EBD24',
    'C4B1156A-380E-4F78-BDF5-A606A8083BF9', '22838BEF-8BB2-4498-84A7-C5851F593DF1', '16D9F66E-5EB9-4882-86FB-DCBF35E3C3E4']],
  ['Dark Style 1', dark1, ['E8034E78-7F5D-4C2E-B375-FC64B27BC917', '125E5076-3810-47DD-B79F-674D7AD40C01', '37CE84F3-28C3-443E-9E96-99CF82512B78', 'D03447BB-5D67-496B-8E87-E561075AD55C',
    'E929F9F4-4A8F-4326-A1B4-22849713DDAB', '8FD4443E-F989-4FC4-A0C8-D5A2AF1F390B', 'AF606853-7671-496A-8E4F-DF71F8EC918B']],
];
const SINGLE: readonly (readonly [name: string, id: string, style: ReturnType<Design>])[] = [
  ['No Style, No Grid', '2D5ABB26-0587-4C30-8999-92F81FD0307C', plain(NO_LINE)(undefined)],
  ['No Style, Table Grid', '5940675A-B579-460E-94D1-54222C63F5DA', plain(line('tx1'))(undefined)],
  ['Dark Style 2', '5202B0CA-FC54-4496-8BCA-5EF66A818D29', dark2(undefined)],
  ['Dark Style 2 - Accent 1/Accent 2', '0660B408-B3CF-4A94-85FC-2B1E0A45F4A2', dark2('accent1', 'accent2')],
  ['Dark Style 2 - Accent 3/Accent 4', '91EBBBCC-DAD2-459C-BE2E-F6DE35CF9A28', dark2('accent3', 'accent4')],
  ['Dark Style 2 - Accent 5/Accent 6', '46F890A9-2807-4EBB-B81D-B2AA78EC7F39', dark2('accent5', 'accent6')],
];

export const DEFAULT_TABLE_STYLE = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}';

let styles: ReadonlyMap<string, DrawingTableStyle> | undefined;

// All of them by id, in the order in which PowerPoint shows them, for a menu.
export const builtInTableStyles = (): ReadonlyMap<string, DrawingTableStyle> => styles ??= new Map([
  ...SINGLE.slice(0, 2).map(([name, id, style]) => [`{${id}}`, { name, ...style }] as const),
  ...FAMILIES.flatMap(([name, design, ids]) => ids.flatMap((id, i) => (id ? [[`{${id}}`, { name: i ? `${name} - Accent ${i}` : name, ...design(ACCENTS[i]) }] as const] : []))),
  ...SINGLE.slice(2).map(([name, id, style]) => [`{${id}}`, { name, ...style }] as const),
]);

export const builtInTableStyle = (id: string): DrawingTableStyle | undefined => builtInTableStyles().get(id.toUpperCase());
