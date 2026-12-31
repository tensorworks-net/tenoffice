// A layer can temporarily replace the colors of its shapes. A palette entry
// and a direct RGB remain different choices even if they look the same.
import { placeOf } from '../formula/parse.ts';
import { paletteColor } from './colors.ts';
import type { SheetView } from './sheets.ts';

export const NO_LAYER_COLOR = 255;

export function layerColor(sheet: SheetView, id: string): { readonly key: string | number; readonly color: string } | undefined {
  const value = sheet.string(placeOf('Color', 'Layer', id));
  if (/^#[a-f\d]{6}$/i.test(value)) return { key: value.toLowerCase(), color: value };
  if (!/^\d+$/.test(value)) return undefined;
  const key = Number(value), color = key !== NO_LAYER_COLOR && paletteColor(sheet.page.common.drawing, key);
  return color ? { key, color } : undefined;
}

export const layerTransparency = (sheet: SheetView, id: string): number => Math.max(0, Math.min(1, sheet.number(placeOf('ColorTrans', 'Layer', id))));
