// Office's own themes, of 2013 to 2022, which a document has that brings none, and of today. And new ones made from them.
import type { Color, ColorChange } from '../color.ts';
import type { Fill, Line } from './model.ts';
import type { Theme, ThemeSlot } from './theme.ts';

const color = (...changes: ColorChange[]): Color => ({ theme: 'phClr', ...(changes.length && { changes }) });
const plain: Fill = { type: 'solid', color: color() };
const gradient = (...stops: readonly (readonly [at: number, ...changes: ColorChange[]])[]): Fill => ({
  type: 'gradient', rotateWithShape: true, angle: 90, scaled: false, stops: stops.map(([at, ...changes]) => ({ at, color: color(...changes) })),
});
const line = (width: number): Line => ({ width, cap: 'flat', compound: 'single', align: 'center', fill: plain, dash: 'solid', join: 'miter', miterLimit: 8 });

export const OFFICE_THEME: Theme = {
  name: 'Office Theme',
  colorsName: 'Office',
  fontsName: 'Office',
  formatsName: 'Office',
  colors: {
    dk1: { system: 'windowText', rgb: '000000' }, lt1: { system: 'window', rgb: 'FFFFFF' }, dk2: { rgb: '44546A' }, lt2: { rgb: 'E7E6E6' },
    accent1: { rgb: '4472C4' }, accent2: { rgb: 'ED7D31' }, accent3: { rgb: 'A5A5A5' }, accent4: { rgb: 'FFC000' }, accent5: { rgb: '5B9BD5' }, accent6: { rgb: '70AD47' },
    hlink: { rgb: '0563C1' }, folHlink: { rgb: '954F72' },
  },
  major: { latin: 'Calibri Light', eastAsian: '', complex: '' },
  minor: { latin: 'Calibri', eastAsian: '', complex: '' },
  fills: [
    plain,
    gradient([0, ['lumMod', 1.1], ['satMod', 1.05], ['tint', 0.67]], [0.5, ['lumMod', 1.05], ['satMod', 1.03], ['tint', 0.73]], [1, ['lumMod', 1.05], ['satMod', 1.09], ['tint', 0.81]]),
    gradient([0, ['satMod', 1.03], ['lumMod', 1.02], ['tint', 0.94]], [0.5, ['satMod', 1.1], ['lumMod', 1], ['shade', 1]], [1, ['lumMod', 0.99], ['satMod', 1.2], ['shade', 0.78]]),
  ],
  lines: [line(0.5), line(1), line(1.5)],
  effects: [{}, {}, { outerShadow: { color: { rgb: '000000', changes: [['alpha', 0.63]] }, blur: 4.5, distance: 1.5, direction: 90, align: 'ctr', rotateWithShape: false } }],
  backgrounds: [
    plain,
    { type: 'solid', color: color(['tint', 0.95], ['satMod', 1.7]) },
    gradient([0, ['tint', 0.93], ['satMod', 1.5], ['shade', 0.98], ['lumMod', 1.02]], [0.5, ['tint', 0.98], ['satMod', 1.3], ['shade', 0.9], ['lumMod', 1.03]], [1, ['shade', 0.63], ['satMod', 1.2]]),
  ],
};

export const OFFICE_THEME_2023: Theme = {
  ...OFFICE_THEME,
  colors: {
    ...OFFICE_THEME.colors, dk2: { rgb: '0E2841' }, lt2: { rgb: 'E8E8E8' }, accent1: { rgb: '156082' }, accent2: { rgb: 'E97132' }, accent3: { rgb: '196B24' },
    accent4: { rgb: '0F9ED5' }, accent5: { rgb: 'A02B93' }, accent6: { rgb: '4EA72E' }, hlink: { rgb: '467886' }, folHlink: { rgb: '96607D' },
  },
  major: { latin: 'Aptos Display', eastAsian: '', complex: '' },
  minor: { latin: 'Aptos', eastAsian: '', complex: '' },
  lines: [line(1), line(1.5), line(2)],
};

export interface NewTheme {
  readonly name: string;
  readonly colors?: Readonly<Partial<Record<ThemeSlot, Color | string>>>; // { dk2: '12343B', accent1: 'A63D1E' }. Those that are not named are Office's
  readonly headings?: string;              // the font
  readonly text?: string;
}

export function createTheme({ name, colors = {}, headings, text = headings }: NewTheme): Theme {
  const own = Object.fromEntries(Object.entries(colors).map(([slot, color]) => [slot, typeof color === 'string' ? { rgb: color.replace('#', '').toUpperCase() } : color]));
  return {
    ...OFFICE_THEME_2023, name, colorsName: name, fontsName: name, colors: { ...OFFICE_THEME_2023.colors, ...own },
    ...(headings !== undefined && { major: { latin: headings, eastAsian: '', complex: '' } }), ...(text !== undefined && { minor: { latin: text, eastAsian: '', complex: '' } }),
  };
}
