// What Office's galleries for pictures offer: under "Corrections" how sharp, bright and rich in contrast, under "Color" how colorful, how
// warm the light and in which other colors, and the artistic effects. In Office's order, which goes line by line.
import type { Color, ThemeColorName } from '../../../color.ts';
import type { EffectChange } from '../effects.ts';
import type { ImageChange } from '../../model.ts';
import { ARTISTIC_EFFECTS, type ArtisticName, type ArtisticScale } from '../../picture-effects.ts';
import type { Choice } from './choice.ts';

// For `changeEffects` of edit/effects.ts.
export interface EffectChoice extends Choice {
  readonly change: EffectChange;
}
// For `recolorPicture`.
export interface RecolorChoice extends Choice {
  readonly changes: readonly ImageChange[];
}

const percent = (value: number): string => `${value > 0 ? '+' : ''}${value}%`;
const STEPS = [-40, -20, 0, 20, 40];

export const SHARPNESSES: readonly EffectChoice[] = [-50, -25, 0, 25, 50].map((value) => ({
  name: value < 0 ? `Soften: ${-value}%` : `Sharpen: ${value}%`, group: 'Sharpen/Soften', change: { sharpness: { amount: value / 100 } },
}));
export const BRIGHTNESSES: readonly EffectChoice[] = STEPS.flatMap((contrast) => STEPS.map((brightness) => ({
  name: `Brightness: ${percent(brightness)} Contrast: ${percent(contrast)}`, group: 'Brightness/Contrast', change: { light: { brightness: brightness / 100, contrast: contrast / 100 } },
})));
export const SATURATIONS: readonly EffectChoice[] = [0, 33, 66, 100, 200, 300, 400].map((value) => ({ name: `Saturation: ${value}%`, group: 'Color Saturation', change: { saturation: { amount: value / 100 } } }));
export const TEMPERATURES: readonly EffectChoice[] = [4700, 5300, 5900, 6500, 7200, 8800, 11200].map((kelvin) => ({ name: `Temperature: ${kelvin} K`, group: 'Color Tone', change: { temperature: { kelvin } } }));

export const ARTISTIC: readonly EffectChoice[] = [
  { name: 'None', change: { artistic: null } },
  ...(Object.entries(ARTISTIC_EFFECTS) as [ArtisticName, ArtisticScale][]).map(([name, { name: title }]) => ({ name: title, change: { artistic: { name } } })),
];

const BLACK: Color = { rgb: '000000' }, WHITE: Color = { rgb: 'FFFFFF' };
const ACCENTS = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const satisfies readonly ThemeColorName[];
const between = (dark: Color, light: Color): readonly ImageChange[] => [{ type: 'duotone', colors: [dark, light] }];
const tinted = (theme: ThemeColorName): Color => ({ theme, changes: [['tint', 0.45], ['satMod', 4]] }), shaded = (theme: ThemeColorName): Color => ({ theme, changes: [['shade', 0.45], ['satMod', 1.35]] });
const titled = (theme: string): string => theme.replace(/^accent/, 'Accent color ');

export const RECOLORS: readonly RecolorChoice[] = [
  { name: 'No Recolor', changes: [] },
  { name: 'Grayscale', changes: [{ type: 'grayscale' }] },
  { name: 'Sepia', changes: between(BLACK, { rgb: 'D9C3A5', changes: [['tint', 0.5], ['satMod', 1.8]] }) },
  { name: 'Washout', changes: [{ type: 'luminance', brightness: 0.7, contrast: -0.7 }] },
  ...[25, 50, 75].map((at): RecolorChoice => ({ name: `Black and White: ${at}%`, changes: [{ type: 'threshold', at: at / 100 }] })),
  { name: 'Text color 2 Dark', group: 'Dark Variations', changes: between(BLACK, tinted('tx2')) },
  ...ACCENTS.map((theme): RecolorChoice => ({ name: `${titled(theme)} Dark`, group: 'Dark Variations', changes: between(BLACK, tinted(theme)) })),
  { name: 'Background color 2 Light', group: 'Light Variations', changes: between(shaded('bg2'), WHITE) },
  ...ACCENTS.map((theme): RecolorChoice => ({ name: `${titled(theme)} Light`, group: 'Light Variations', changes: between(shaded(theme), WHITE) })),
];
