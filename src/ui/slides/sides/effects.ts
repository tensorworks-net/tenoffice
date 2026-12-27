// The effects that things on a slide can have: the few that are used most at hand, the others under what they do.
import { addAnimation } from '../../../slides/edit/animations.ts';
import { EFFECTS } from '../../../slides/edit/effects/index.ts';
import type { Effect } from '../../../slides/edit/effect.ts';
import { drawnIn } from '../../../slides/input/selection.ts';
import { fitting } from '../../../slides/layout/text.ts';
import type { Entries, Item } from '../../kit/control.ts';
import * as icons from '../../kit/icons/slide.ts';
import type { SlidesUi } from '../ui.ts';

export type Moving = 'entrance' | 'emphasis' | 'exit' | 'path';
export const CLASS_ICONS: Readonly<Record<Moving, string>> = { entrance: icons.entrance, emphasis: icons.emphasis, exit: icons.exit, path: icons.path };
const NAMES: Readonly<Record<Moving, string>> = { entrance: 'Entrance', emphasis: 'Emphasis', exit: 'Exit', path: 'Path' };
const PASSING = ['appear', 'fade', 'fly', 'floatUp', 'split', 'wipe', 'circle', 'wheel', 'randomBars', 'growTurn', 'zoom', 'swivel', 'bounce'];
const FIRST: Readonly<Record<Moving, readonly string[]>> = {
  entrance: PASSING, exit: PASSING,
  emphasis: ['pulse', 'colorPulse', 'teeter', 'spin', 'growShrink', 'desaturate', 'darken', 'lighten', 'transparency', 'objectColor', 'fillColor', 'lineColor', 'fontColor', 'underline', 'boldFlash', 'wave'],
  path: ['up', 'down', 'left', 'right', 'diagonalUpRight', 'diagonalDownRight', 'arcUp', 'arcDown', 'turnUp', 'turnDown', 'circle', 'square', 'loopDeLoop', 'zigzag'],
};

// As in a sentence: 'Fly in'.
export const said = (name: string): string => name.charAt(0) + name.slice(1).toLowerCase();

const all = (of: Moving): readonly (readonly [string, Effect])[] => Object.entries(EFFECTS[of] as Readonly<Record<string, Effect>>);
const keyed = (of: Moving, wanted: readonly string[]): readonly Effect[] => wanted.flatMap((key) => all(of).find(([name]) => name === key)?.[1] ?? []);

export async function add(ui: SlidesUi, effect: Effect): Promise<void> {
  const drawings = drawnIn(ui.document, ui.selection), fits = fitting(ui.view.environment);
  ui.change((document) => addAnimation(document, drawings, { effect }, fits));
  await (await import('../preview.ts')).previewAnimations(ui);
}

// `pick` is told of the effect. In a menu by itself what is picked is given to what is selected.
export function effectMenu(pick: (ui: SlidesUi, effect: Effect) => unknown = add): Entries<SlidesUi> {
  const item = (effect: Effect): Item<SlidesUi> => ({ label: said(effect.name), run: (ui) => { void pick(ui, effect); } });
  return (['entrance', 'emphasis', 'exit', 'path'] as const).map((of) => {
    const first = FIRST[of], rest = all(of).filter(([key]) => !first.includes(key) && key !== 'custom').map(([, effect]) => effect).sort((a, b) => a.name.localeCompare(b.name));
    return { label: NAMES[of], icon: CLASS_ICONS[of], menu: [...keyed(of, first).map(item), '-', { label: 'More', menu: rest.map(item) }] };
  });
}
