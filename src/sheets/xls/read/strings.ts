// Text in cells whose parts look different. Runs refer to fonts by number; what is before the first looks as the cell says.
import { resolveColor, toHex } from '../../../core/color.ts';
import type { CharacterProps } from '../../../core/text/properties.ts';
import { run, type Inline } from '../../../core/text/text.ts';
import type { CellFont, CellValue, Workbook } from '../../model.ts';
import { richOf } from '../../xlsx/strings.ts';
import type { RichString } from '../text.ts';

export type FontList = (index: number) => CellFont | undefined;

// The font of a run says all: what it is not has to be said too, because the cell may be that.
export function runProps(font: CellFont | undefined): CharacterProps {
  if (!font) return {};
  const { scheme, family, charset, accounting, outline, ...props } = font;
  return { bold: false, italic: false, underline: 'none', strike: 'none', script: 'normal', color: { auto: true }, ...props, ...(outline && { outline: true as const }) };
}

export function cellText({ text, runs }: RichString, fontOf: FontList): CellValue {
  if (!runs?.length || !text) return text;
  const parts: Inline[] = [];
  const add = (from: number, to: number, props?: CharacterProps): void => { if (to > from) parts.push(run(text.slice(from, to), props)); };
  add(0, Math.min(runs[0]![0], text.length));
  runs.forEach(([at, font], i) => add(at, Math.min(runs[i + 1]?.[0] ?? text.length, text.length), propsOf(fontOf(font))));
  return parts.length ? richOf(parts) : text;
}

const known = new WeakMap<CellFont, CharacterProps>();
function propsOf(font: CellFont | undefined): CharacterProps {
  if (!font) return {};
  let props = known.get(font);
  if (!props) known.set(font, (props = runProps(font)));
  return props;
}

// The same for text in drawings and charts, which can neither go by the numbers of the palette nor say that a color is left
// to the application.
export function drawnProps(font: CellFont | undefined, palette: Workbook['palette']): CharacterProps {
  const { color, ...props } = runProps(font);
  if (!color || 'auto' in color) return props;
  return { ...props, color: 'indexed' in color ? { rgb: toHex(resolveColor({ indexed: color.indexed }, palette && { palette })), ...(color.changes && { changes: color.changes }) } : color };
}
