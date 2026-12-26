import { expect, test } from 'vitest';
import type { Media } from '../document/document.ts';
import { mediaOf, themedClasses, themedId } from './themed.ts';

const svg = (inside: string, type = 'image/svg+xml'): Media => ({ type, data: new TextEncoder().encode(inside) });
const icon = svg('<svg><style>.MsftOfcThm_Accent1_Fill_v2 { fill:#ED7D31; }.MsftOfcThm_Text1_lumMod_75_lumOff_25_Stroke{stroke:#404040}</style><path class="MsftOfcThm_Accent1_Fill_v2"/></svg>');

test('the classes of Office name a color of the theme, with its changes', () => {
  expect(themedClasses(icon)).toEqual([
    { name: 'MsftOfcThm_Accent1_Fill_v2', color: { theme: 'accent1' } },
    { name: 'MsftOfcThm_Text1_lumMod_75_lumOff_25_Stroke', color: { theme: 'tx1', changes: [['lumMod', 0.75], ['lumOff', 0.25]] } },
  ]);
  expect(themedClasses(svg('<svg><path class="accent1"/></svg>'))).toEqual([]);
  expect(themedClasses(svg('MsftOfcThm_Accent1_Fill', 'image/png'))).toEqual([]);
});

test('the picture gets rules for these colors, which come last', () => {
  const id = themedId('a.svg', [{ name: 'MsftOfcThm_Accent1_Fill_v2', rgb: '00FF00' }, { name: 'MsftOfcThm_Text1_Stroke', rgb: '0000FF' }]), made = mediaOf({ 'a.svg': icon }, id)!;
  expect(new TextDecoder().decode(made.data)).toMatch(/<style>\.MsftOfcThm_Accent1_Fill_v2\{fill:#00FF00\}\.MsftOfcThm_Text1_Stroke\{stroke:#0000FF\}<\/style><\/svg>$/);
  expect(mediaOf({ 'a.svg': icon }, id)).toBe(made);
  expect(mediaOf({ 'a.svg': icon }, 'a.svg')).toBe(icon);
  expect(mediaOf({}, id)).toBeUndefined();
});
