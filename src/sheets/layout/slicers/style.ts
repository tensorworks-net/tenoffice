// The styles of slicers and timelines. A workbook has its own among those for tables, with parts of other names.
import { type Color, resolveColor, type Rgba, type ThemeColorName } from '../../../core/color.ts';
import { entryOf } from '../../../core/entries.ts';
import { type Paint, solid } from '../../../core/paint/scene.ts';
import type { CellFormat, TableStyle } from '../../model.ts';
import type { Looks } from '../look.ts';

type Parts = TableStyle['parts'];
const themed = (theme: ThemeColorName, tint?: number): Color => ({ theme, ...(tint !== undefined && { changes: [['tintShade', tint]] }) });
const plain = (color: Color): CellFormat['fill'] => ({ type: 'pattern', pattern: 'solid', color });
const around = (color: Color): CellFormat['borders'] => {
  const line = { style: 'thin', color } as const;
  return { left: line, right: line, top: line, bottom: line };
};

const ACCENTS = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const;

// The ones built in: 'SlicerStyleLight1' to 6 and 'SlicerStyleDark1' to 6 in the accents of the theme, 'SlicerStyleOther1' and 2 in gray.
function presetParts(name: string): Parts {
  const [, kind = 'Light', number = '1'] = /(Light|Dark|Other)([1-6])$/.exec(name) ?? [];
  const accent = ACCENTS[Number(number) - 1]!, isGray = kind === 'Other';
  const main = isGray ? themed('lt1', number === '1' ? -0.25 : -0.5) : themed(accent), pale = isGray ? themed('lt1', -0.05) : themed(accent, 0.8);
  const faint: CellFormat['font'] = { color: { rgb: '828282' } }, edge = around({ rgb: 'CCCCCC' }), dark = kind === 'Dark';
  return {
    wholeTable: { format: { font: { color: themed('dk1') }, fill: plain(themed('lt1')), borders: around(dark ? main : themed('lt1', -0.35)) } },
    headerRow: { format: dark ? { font: { bold: true, color: themed('lt1') }, fill: plain(main) } : { font: { bold: true }, borders: { bottom: { style: 'thin', color: main } } } },
    selectedItemWithData: { format: { ...(dark && { font: { color: themed('lt1') } }), fill: plain(dark || isGray ? main : themed(accent, 0.6)), borders: edge } },
    selectedItemWithNoData: { format: { font: faint, fill: plain(pale), borders: edge } },
    unselectedItemWithData: { format: { fill: plain(dark ? pale : themed('lt1')), borders: edge } },
    unselectedItemWithNoData: { format: { font: faint, fill: plain(themed('lt1')), borders: around({ rgb: 'E0E0E0' }) } },
  };
}

export interface SlicerStyle {
  fill(part: string): Rgba | undefined;
  edge(part: string, side?: 'bottom' | 'left'): Rgba | undefined;
  text(part: string): { readonly bold: boolean; readonly paint: Paint };
}

export function slicerStyle(name: string, tableStyles: Readonly<Record<string, TableStyle>> | undefined, { colors }: Looks): SlicerStyle {
  const parts: Parts = { ...presetParts(name), ...entryOf(tableStyles, name)?.parts }, formatOfPart = (part: string): CellFormat => entryOf(parts, part)?.format ?? {};
  return {
    fill(part) {
      const { fill } = formatOfPart(part);
      return fill?.type === 'pattern' && fill.color ? resolveColor(fill.color, colors) : undefined;
    },
    edge(part, side = 'left') {
      const color = formatOfPart(part).borders?.[side]?.color;
      return color && resolveColor(color, colors);
    },
    text(part) {
      const { font = {} } = formatOfPart(part), whole = formatOfPart('wholeTable').font;
      return { bold: font.bold === true, paint: solid(resolveColor(font.color ?? whole?.color ?? themed('dk1'), colors)) };
    },
  };
}
