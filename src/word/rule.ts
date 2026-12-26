// A line across the column (<hr>) is a rectangle in the line with a few properties of its own ([MS-ODRAW] 2.3.4.24 and on), which .doc and RTF share.
import type { Drawing } from '../core/drawing/model.ts';
import type { InlineDrawing } from './model.ts';

type Rule = NonNullable<InlineDrawing['rule']>;
const ALIGN = ['left', 'center', 'right'] as const, ALL = 1000, TWIPS = 20, HEIGHT = 1.5;

export interface FoundRule { readonly rule: Rule; readonly width: number; readonly height: number }

// A width is only given if it is no share of the column.
export function readRule({ fHorizRule, alignHR, pctHR = ALL, dxHeightHR, dxWidthHR }: Readonly<Record<string, unknown>>): FoundRule | undefined {
  if (!Number(fHorizRule ?? 0)) return undefined;
  const share = Number(pctHR), own = Number(dxWidthHR ?? 0) / TWIPS;
  return { rule: { ...(share > 0 && share < ALL && { percent: share / ALL }), align: ALIGN[Number(alignHR ?? 0)] ?? 'center' }, width: share > 0 ? 0 : own, height: Number(dxHeightHR ?? HEIGHT * TWIPS) / TWIPS };
}

export function writeRule({ frame }: Drawing, { percent = 1, align }: Rule) {
  const { width = 0, height = HEIGHT } = frame ?? {};
  return {
    ...(width ? { pctHR: 0 } : percent !== 1 && { pctHR: Math.round(percent * ALL) }), alignHR: ALIGN.indexOf(align), dxHeightHR: Math.round(height * TWIPS), ...(width && { dxWidthHR: Math.round(width * TWIPS) }),
    fStandardHR: true, fHorizRule: true,
  };
}
