// The named styles that Excel offers in every workbook ('Title', 'Heading 1', 'Good', 'Currency'…), as it makes them today.
// They follow presetCellStyles.xml of ECMA-376, but for what has changed since 2007: titles are not bold, the text on 60%
// of an accent is dark, and Neutral is darker. A file has only those that it uses.
import type { Color, ThemeColorName } from '../core/color.ts';
import { internFormat } from './format.ts';
import type { CellBorder, CellFill, CellFont, CellFormat, NamedStyle } from './model.ts';

export const NORMAL_FONT: CellFont = {
  font: { latin: 'Calibri' },
  size: 11,
  color: { theme: 'dk1' },
  family: 2, scheme: 'minor',
};

// A fill of one color: `solidFill('FFF2CC')`, `solidFill({ theme: 'accent1' })`.
export const solidFill = (color: Color | string): CellFill => ({
  type: 'pattern', pattern: 'solid',
  color: typeof color === 'string' ? { rgb: color } : color,
});

const rgb = (color: string): Color => ({ rgb: color });
const theme = (name: ThemeColorName, lighter?: number): Color => ({
  theme: name,
  ...(lighter !== undefined && { changes: [['tintShade', lighter]] }),
});
const written = (color: Color, more: Partial<CellFont> = {}): Pick<CellFormat, 'font'> => ({
  font: { ...NORMAL_FONT, color, ...more },
});
const line = (style: CellBorder['style'], color: Color): CellBorder => ({ style, color });
const box = (border: CellBorder): Pick<CellFormat, 'borders'> => ({
  borders: { left: border, right: border, top: border, bottom: border },
});
const heading = (size: number, underline?: CellBorder): CellFormat => ({
  ...written(theme('dk2'), { bold: true, size }),
  ...(underline && { borders: { bottom: underline } }),
});

const APPLIED = { number: 'number', font: 'font', fill: 'fill', borders: 'borders' } as const;
const style = (builtin: number, format: CellFormat): NamedStyle => ({
  format: internFormat(format),
  builtin,
  applies: (Object.keys(APPLIED) as (keyof typeof APPLIED)[]).filter((part) => format[part] !== undefined),
});

const accents = ([1, 2, 3, 4, 5, 6] as const).flatMap((n): [string, NamedStyle][] => {
  const name = `accent${n}` as const,
    on = (lighter: number): CellFill => ({
      type: 'pattern', pattern: 'solid',
      color: theme(name, lighter),
      background: { indexed: 65 },
    });
  const [full, lightest, light, half] = [0, 1, 2, 3].map((i) => 29 + 4 * (n - 1) + i);
  return [
    [`Accent${n}`, style(full!, { ...written(theme('lt1')), fill: solidFill(theme(name)) })],
    [`20% - Accent${n}`, style(lightest!, { ...written(theme('dk1')), fill: on(0.7999816888943144) })],
    [`40% - Accent${n}`, style(light!, { ...written(theme('dk1')), fill: on(0.5999938962981048) })],
    [`60% - Accent${n}`, style(half!, { ...written(theme('dk1')), fill: on(0.3999755851924192) })],
  ];
});

export const NORMAL_STYLE: NamedStyle = { format: internFormat({ font: NORMAL_FONT }), builtin: 0 };

export const BUILT_IN_STYLES: Readonly<Record<string, NamedStyle>> = {
  'Normal': NORMAL_STYLE,
  'Title': style(15, written(theme('dk2'), { font: { latin: 'Calibri Light' }, size: 18, scheme: 'major' })),
  'Heading 1': style(16, heading(15, line('thick', theme('accent1')))),
  'Heading 2': style(17, heading(13, line('thick', theme('accent1', 0.4999847407452621)))),
  'Heading 3': style(18, heading(11, line('medium', theme('accent1', 0.3999755851924192)))),
  'Heading 4': style(19, heading(11)),
  'Total': style(25, {
    ...written(theme('dk1'), { bold: true }),
    borders: { top: line('thin', theme('accent1')), bottom: line('double', theme('accent1')) },
  }),
  'Good': style(26, { ...written(rgb('006100')), fill: solidFill('C6EFCE') }),
  'Bad': style(27, { ...written(rgb('9C0006')), fill: solidFill('FFC7CE') }),
  'Neutral': style(28, { ...written(rgb('9C5700')), fill: solidFill('FFEB9C') }),
  'Input': style(20, { ...written(rgb('3F3F76')), fill: solidFill('FFCC99'), ...box(line('thin', rgb('7F7F7F'))) }),
  'Output': style(21, {
    ...written(rgb('3F3F3F'), { bold: true }),
    fill: solidFill('F2F2F2'),
    ...box(line('thin', rgb('3F3F3F'))),
  }),
  'Calculation': style(22, {
    ...written(rgb('FA7D00'), { bold: true }),
    fill: solidFill('F2F2F2'),
    ...box(line('thin', rgb('7F7F7F'))),
  }),
  'Check Cell': style(23, {
    ...written(theme('lt1'), { bold: true }),
    fill: solidFill('A5A5A5'),
    ...box(line('double', rgb('3F3F3F'))),
  }),
  'Linked Cell': style(24, { ...written(rgb('FA7D00')), borders: { bottom: line('double', rgb('FF8001')) } }),
  'Warning Text': style(11, written(rgb('FF0000'))),
  'Explanatory Text': style(53, written(rgb('7F7F7F'), { italic: true })),
  'Note': style(10, { fill: solidFill('FFFFCC'), ...box(line('thin', rgb('B2B2B2'))) }),
  ...Object.fromEntries(accents),
  'Comma': style(3, { number: '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)' }),
  'Comma [0]': style(6, { number: '_(* #,##0_);_(* \\(#,##0\\);_(* "-"_);_(@_)' }),
  'Currency': style(4, { number: '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)' }),
  'Currency [0]': style(7, { number: '_("$"* #,##0_);_("$"* \\(#,##0\\);_("$"* "-"_);_(@_)' }),
  'Percent': style(5, { number: '0%' }),
  'Hyperlink': style(8, written(theme('hlink'), { underline: 'single' })),
  'Followed Hyperlink': style(9, written(theme('folHlink'), { underline: 'single' })),
};
