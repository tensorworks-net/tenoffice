// The definitions a new diagram needs. A damaged one may be missing some of the same parts.
import { writeDefinition } from './definition.ts';
import { LAYOUTS } from './layouts/index.ts';
import { COLORS, STYLES, writeColors, writeStyle } from './looks.ts';

export const TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.diagram';
export const PARTS = {
  layout: { type: `${TYPE}Layout+xml`, of: (id: string) => { const found = LAYOUTS.find((one) => one.id === id); return found && writeDefinition(found); } },
  colors: { type: `${TYPE}Colors+xml`, of: (id: string) => { const found = COLORS.find((one) => one.id === id); return found && writeColors(found); } },
  style: { type: `${TYPE}Style+xml`, of: (id: string) => { const found = STYLES.find((one) => one.id === id); return found && writeStyle(found); } },
} as const;
export type Part = keyof typeof PARTS;
