// The controls for letters are the same in all applications, and speak of characters and paragraphs. Here it is said what these are for cells.
import type { Patch } from '../../core/text/delta.ts';
import type { Formatting } from '../../core/text/edit/format.ts';
import type { Alignment, CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import type { FormatChange } from '../../sheets/edit/formats.ts';
import type { CellAlign, CellFormat, Workbook } from '../../sheets/model.ts';

const TO_CELLS: Readonly<Partial<Record<Alignment, CellAlign['horizontal']>>> = { start: 'left', left: 'left', center: 'center', end: 'right', right: 'right', justify: 'justify' };
const FROM_CELLS: ReadonlyMap<CellAlign['horizontal'], Alignment> = new Map([['left', 'start'], ['center', 'center'], ['centerContinuous', 'center'], ['right', 'end'], ['justify', 'justify']]);

// Where the cells do not say it, numbers are on the right and texts on the left: then no button is on.
export function asFormatting({ font = {}, align }: CellFormat): Formatting {
  const { font: family, size, bold, italic, underline, strike, color, script } = font, side = FROM_CELLS.get(align?.horizontal);
  return {
    character: {
      props: { ...(family && { font: family }), ...(size && { size }), ...(bold && { bold }), ...(italic && { italic }), ...(underline && { underline }), ...(strike && { strike }), ...(color && { color }), ...(script && { script }) },
      mixed: [...(family ? [] : ['font' as const]), ...(size ? [] : ['size' as const])],
    },
    paragraph: { props: side ? { align: side } : {}, mixed: side ? [] : ['align'] },
  };
}

// A font of the theme is kept by its name and by what it is in the theme, so that it changes with that.
export function fontChange({ font, size, color, bold, italic, underline, strike, script }: Patch<CharacterProps>, { theme }: Pick<Workbook, 'theme'>): FormatChange {
  const scheme = font?.latin?.startsWith('+mj') ? 'major' : font?.latin?.startsWith('+mn') ? 'minor' : null;
  return {
    font: {
      ...(font && { font: { latin: scheme ? theme[scheme].latin : font.latin! }, scheme, family: null, charset: null }),
      ...(size !== undefined && { size }), ...(color !== undefined && { color }), ...(bold !== undefined && { bold }), ...(italic !== undefined && { italic }),
      ...(underline !== undefined && { underline }), ...(strike !== undefined && { strike }), ...(script !== undefined && { script }),
    },
  };
}

export const alignmentOf = ({ align }: Patch<ParagraphProps>): CellAlign['horizontal'] | null => (align ? TO_CELLS[align] ?? null : null);
