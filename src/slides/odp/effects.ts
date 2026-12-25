// The words of animations: SMIL's and LibreOffice's there, PowerPoint's in our model. Reveals ('wipe(left)'), attributes
// ('ppt_x'), and formulas for them, which have 'x' and 'width' where ours have '#ppt_x' and '#ppt_w'.
import { entryOf } from '../../core/entries.ts';

// ---- reveals ----

const WAYS = ['horizontal', 'vertical'] as const;
const capital = (text: string): string => text[0]!.toUpperCase() + text.slice(1);
const both = (type: string, subtype: string, ours: string, forward: string, backward: string): readonly (readonly [string, string])[] => [[`${type} ${subtype}`, `${ours}(${forward})`], [`${type} ${subtype} reverse`, `${ours}(${backward})`]];

const EFFECTS: readonly (readonly [string, string])[] = [
  ['fade crossfade', 'fade'], ['dissolve', 'dissolve'], ['fanWipe centerTop', 'wedge'],
  ...WAYS.flatMap((way) => [[`blindsWipe ${way}`, `blinds(${way})`], [`randomBarWipe ${way}`, `randombar(${way})`], ...both('barnDoorWipe', way, 'barn', `out${capital(way)}`, `in${capital(way)}`)] as const),
  ...both('irisWipe', 'rectangle', 'box', 'out', 'in'), ...both('irisWipe', 'diamond', 'diamond', 'out', 'in'), ...both('ellipseWipe', 'horizontal', 'circle', 'out', 'in'), ...both('fourBoxWipe', 'cornersIn', 'plus', 'in', 'out'),
  ['checkerBoardWipe across', 'checkerboard(across)'], ['checkerBoardWipe down', 'checkerboard(down)'],
  ...both('waterfallWipe', 'horizontalRight', 'strips', 'downLeft', 'upRight'), ...both('waterfallWipe', 'horizontalLeft', 'strips', 'downRight', 'upLeft'),
  ...([['oneBlade', 1], ['twoBladeVertical', 2], ['threeBlade', 3], ['fourBlade', 4], ['eightBlade', 8]] as const).map(([name, spokes]) => [`pinWheelWipe ${name}`, `wheel(${spokes})`] as const),
  ...both('barWipe', 'leftToRight', 'wipe', 'left', 'right'), ...both('barWipe', 'topToBottom', 'wipe', 'up', 'down'),
  ...['fromLeft', 'fromRight', 'fromTop', 'fromBottom'].map((from) => [`slideWipe ${from}`, `slide(${from})`] as const),
];
const ALIKE: Readonly<Record<string, string>> = { 'ellipseWipe circle': 'circle(out)', 'ellipseWipe circle reverse': 'circle(in)', 'ellipseWipe vertical': 'circle(out)', 'ellipseWipe vertical reverse': 'circle(in)', fade: 'fade' };
const TO_EFFECT = new Map(EFFECTS), TO_NAME = new Map(EFFECTS.map(([name, effect]) => [effect.toLowerCase(), name]));

export const effectOf = (type = '', subtype?: string, isReverse = false): string | undefined => {
  const name = [type, subtype, isReverse && 'reverse'].filter(Boolean).join(' ');
  return TO_EFFECT.get(name) ?? entryOf(ALIKE, name);
};
// Of several with a ; between, the first one known. One without its option has the first there is.
export function nameOfEffect(effect = ''): string {
  for (const one of effect.toLowerCase().split(';').map((part) => part.replaceAll(' ', ''))) {
    const found = TO_NAME.get(one) ?? EFFECTS.find(([, name]) => name.toLowerCase().split('(')[0] === one.split('(')[0])?.[0];
    if (found) return found;
  }
  return 'fade crossfade';
}

// ---- attributes ----

type Kind = 'formula' | 'word' | 'color' | 'share';
const ATTRIBUTES: readonly (readonly [string, string, Kind])[] = [
  ['x', 'ppt_x', 'formula'], ['y', 'ppt_y', 'formula'], ['width', 'ppt_w', 'formula'], ['height', 'ppt_h', 'formula'], ['rotate', 'r', 'formula'], ['skewX', 'xshear', 'formula'], ['opacity', 'style.opacity', 'formula'],
  ['font-size', 'style.fontSize', 'share'], ['visibility', 'style.visibility', 'word'], ['font-weight', 'style.fontWeight', 'word'], ['font-family', 'style.fontFamily', 'word'], ['font-style', 'style.fontStyle', 'word'],
  ['text-underline', 'style.textDecorationUnderline', 'word'], ['fill', 'fill.type', 'word'], ['FillOn', 'fill.on', 'word'], ['stroke', 'stroke.on', 'word'], ['stroke-color', 'stroke.color', 'color'],
  ['fill-color', 'fillcolor', 'color'], ['color', 'style.color', 'color'], ['dim', 'ppt_c', 'color'], ['rotate', 'style.rotation', 'formula'],
];
const OURS = new Map(ATTRIBUTES.toReversed().map(([name, ours, kind]) => [name, { name: ours, kind }]));
const THEIRS = new Map(ATTRIBUTES.map(([name, ours, kind]) => [ours, { name, kind }]));

export const attributeOf = (name: string): { readonly name: string; readonly kind: Kind } => OURS.get(name) ?? { name, kind: 'word' };
export const nameOfAttribute = (ours: string): { readonly name: string; readonly kind: Kind } => THEIRS.get(ours) ?? { name: 'invalid', kind: 'word' };

// ---- formulas ----

const VARIABLES: Readonly<Record<string, string>> = { x: '#ppt_x', y: '#ppt_y', width: '#ppt_w', height: '#ppt_h' }, BACK = Object.fromEntries(Object.entries(VARIABLES).map(([name, ours]) => [ours.slice(1), name]));
export const toFormula = (text: string): string => text.replace(/\b(x|y|width|height)\b/g, (name) => entryOf(VARIABLES, name)!);
export const fromFormula = (text: string): string => text.replace(/#?(ppt_[xywh])\b/g, (_all, name: string) => entryOf(BACK, name)!);
