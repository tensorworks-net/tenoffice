// WordArt: the styles for letters that Office's gallery offers, in its order. The first fifteen are in the numbers that Word
// writes when somebody picks one; the last five are PowerPoint's alone, made after their names.
import type { Color, ColorChange, ThemeColorName } from '../../../color.ts';
import type { CharacterProps } from '../../../text/properties.ts';
import type { Effects, Fill, Line, Shadow } from '../../model.ts';
import type { Choice } from './choice.ts';

export type LetterLooks = Pick<CharacterProps, 'color' | 'fill' | 'outline' | 'effects' | 'bold' | 'spacing'>;
export interface LetterChoice extends Choice {
  readonly character: LetterLooks;
  readonly scene3d?: string;               // for the box that the text is in
}

const from = (theme: ThemeColorName, ...changes: ColorChange[]): Color => ({ theme, ...(changes.length && { changes }) });
const rgb = (value: string, alpha?: number): Color => ({ rgb: value, ...(alpha !== undefined && { changes: [['alpha', alpha]] }) });
const alpha = (value: number): ColorChange => ['alpha', value];
const lighter = (theme: ThemeColorName, share: number): Color => from(theme, ['lumMod', share], ['lumOff', 1 - share]);
const outlined = (color: Color, width: number): Line => ({ width, cap: 'flat', compound: 'single', align: 'center', fill: { type: 'solid', color }, dash: 'solid', join: 'round' });
const shadow = (color: Color, blur: number, distance: number, direction: number, align = 'tl'): Shadow => ({ color, blur, distance, direction, align, rotateWithShape: false });
const outer = (...of: Parameters<typeof shadow>): Effects => ({ outerShadow: shadow(...of) });
const inner = (color: Color, blur: number, distance: number, direction: number): Effects => ({ innerShadow: { color, blur, distance, direction } });
const down = (...stops: readonly (readonly [at: number, color: Color])[]): Fill => ({ type: 'gradient', angle: 90, scaled: false, stops: stops.map(([at, color]) => ({ at, color })) });
const pattern = (preset: string, foreground: Color, background: Color): Fill => ({ type: 'pattern', preset, foreground, background });

const beveled = (bevel: string, edge: string, material = ''): string =>
  `<a:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="soft" dir="t"><a:rot lat="0" lon="0" rev="15600000"/></a:lightRig></a:scene3d><a:sp3d extrusionH="57150"${material}>${bevel}${edge}</a:sp3d>`;
const SOFT = beveled('<a:bevelT w="25400" h="38100"/>', '', ' prstMaterial="softEdge"');
const SHARP = beveled('<a:bevelT w="63500" h="12700" prst="angle"/>', '<a:contourClr><a:schemeClr val="bg1"><a:lumMod val="65000"/></a:schemeClr></a:contourClr>', ' prstMaterial="matte"');

const WHITE = rgb('FFFFFF'), SKEWED = 45;
export const LETTER_STYLES: readonly LetterChoice[] = [
  { name: 'Fill: Text color 1; Shadow', character: { color: from('tx1'), effects: outer(from('dk1', alpha(0.4)), 3, 1.5, SKEWED) } },
  { name: 'Fill: Accent color 1; Shadow', character: { color: from('accent1'), effects: outer(rgb('6E747A', 0.43), 3, 2, 90, 'ctr') } },
  { name: 'Fill: Accent color 2; Outline: Accent color 2', character: { color: lighter('accent2', 0.4), bold: true, outline: outlined(from('accent2'), 0.875) } },
  { name: 'Fill: White; Outline: Accent color 5; Shadow', character: { color: WHITE, bold: true, outline: outlined(from('accent5'), 0.8), effects: outer(rgb('000000', 0.3), 3, 1.8, 90) } },
  { name: 'Fill: Accent color 4; Soft bevel', character: { color: from('accent4'), bold: true }, scene3d: SOFT },
  { name: 'Gradient fill: Gray', character: { fill: down([0.21, rgb('53575C')], [0.88, rgb('C5C7CA')]) } },
  {
    name: 'Gradient fill: Accent color 5; Reflection',
    character: {
      fill: down([0, from('accent5', ['lumMod', 0.5])], [0.5, from('accent5')], [1, lighter('accent5', 0.6)]),
      effects: { reflection: { blur: 0.5, distance: 0, direction: 90, startOpacity: 0.53, startAt: 0, endOpacity: 0.003, endAt: 0.355, fadeDirection: 90, scaleY: -0.9, align: 'bl', rotateWithShape: false } },
    },
  },
  {
    name: 'Gradient fill: Accent color 4; Outline: Accent color 4',
    character: { fill: down([0, from('accent4')], [0.04, lighter('accent4', 0.6)], [0.87, lighter('accent4', 0.2)]), bold: true, outline: outlined(from('accent4'), 1) },
  },
  {
    name: 'Fill: White; Outline: Accent color 1; Glow: Accent color 1',
    character: { color: WHITE, bold: true, spacing: 0.5, outline: outlined(from('accent1'), 0.75), effects: { glow: { radius: 3, color: from('accent1', alpha(0.4)) } } },
  },
  { name: 'Fill: Accent color 3; Sharp bevel', character: { color: from('accent3'), bold: true }, scene3d: SHARP },
  {
    name: 'Fill: Text color 1; Outline: Background color 1; Hard shadow: Background color 1',
    character: { color: from('tx1'), bold: true, outline: outlined(from('bg1'), 0.75), effects: outer(from('bg1', ['lumMod', 0.5]), 1, 3, SKEWED) },
  },
  {
    name: 'Fill: Text color 1; Outline: Background color 1; Hard shadow: Accent color 5',
    character: { color: from('tx1', ['lumMod', 0.85], ['lumOff', 0.15]), bold: true, outline: outlined(from('bg1'), 0.53), effects: outer(from('accent5'), 0, 3, SKEWED, 'bl') },
  },
  {
    name: 'Fill: Accent color 5; Outline: Background color 1; Hard shadow: Accent color 5',
    character: { color: from('accent5'), bold: true, outline: outlined(from('bg1'), 0.75), effects: outer(lighter('accent5', 0.6), 1, 3, SKEWED) },
  },
  {
    name: 'Fill: White; Outline: Accent color 2; Hard shadow: Accent color 2',
    character: { color: WHITE, bold: true, outline: outlined(from('accent2'), 0.52), effects: outer(from('accent2'), 0, 3, SKEWED) },
  },
  { name: 'Fill: Background color 2; Inner shadow', character: { color: from('bg2'), bold: true, spacing: 0.5, effects: inner(rgb('000000', 0.5), 5, 4, 225) } },
  {
    name: 'Pattern fill: White; Dark upward diagonal stripe; Shadow',
    character: { fill: pattern('dkUpDiag', from('bg1'), lighter('tx2', 0.6)), bold: true, effects: outer(rgb('000000', 0.4), 3, 3, SKEWED) },
  },
  {
    name: 'Pattern fill: Accent color 3; Narrow horizontal stripe; Inner shadow',
    character: { fill: pattern('narHorz', from('accent3'), lighter('accent3', 0.4)), bold: true, effects: inner(from('accent3', ['lumMod', 0.5]), 14, 0, 0) },
  },
  {
    name: 'Pattern fill: Accent color 1; 50%; Hard shadow: Accent color 1',
    character: { fill: pattern('pct50', from('accent1'), lighter('accent1', 0.2)), bold: true, outline: outlined(from('accent1'), 1), effects: outer(from('accent1'), 0, 3, 44, 'bl') },
  },
  {
    name: 'Pattern fill: Text color 2; Dark upward diagonal stripe; Hard shadow: Text color 2',
    character: {
      fill: pattern('dkUpDiag', from('tx2'), lighter('tx2', 0.2)), bold: true, outline: outlined(from('tx2', ['lumMod', 0.75]), 1), effects: outer(from('tx2', ['lumMod', 0.75]), 0, 3, 44, 'bl'),
    },
  },
  {
    name: 'Pattern fill: Accent color 1; Light downward diagonal stripe; Outline: Accent color 1',
    character: { fill: pattern('ltDnDiag', from('accent1'), lighter('accent1', 0.2)), bold: true, outline: outlined(from('accent1'), 1) },
  },
];
