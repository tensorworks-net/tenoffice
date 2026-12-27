// How a slide takes the place of the one before it. What is chosen is played at once.
import { setTransition, transitionForAll } from '../../../slides/edit/transitions.ts';
import type { Transition } from '../../../slides/model.ts';
import { h, onPress, setAttribute } from '../../kit/dom.ts';
import { formOf } from '../../kit/form.ts';
import type { SlidesUi } from '../ui.ts';

type Kind = readonly [label: string, type: string, options?: Readonly<Record<string, string>>];
const GROUPS: readonly (readonly [string, readonly Kind[]])[] = [
  ['Subtle', [['None', 'none'], ['Morph', 'morph'], ['Fade', 'fade'], ['Push', 'push', { dir: 'u' }], ['Wipe', 'wipe'], ['Split', 'split', { orient: 'vert' }], ['Reveal', 'reveal'], ['Cut', 'cut'], ['Random bars', 'randomBar', { dir: 'vert' }], ['Shape', 'circle'], ['Uncover', 'pull'], ['Cover', 'cover'], ['Flash', 'flash']]],
  ['Exciting', [['Fall over', 'fallOver'], ['Drape', 'drape'], ['Curtains', 'curtains'], ['Wind', 'wind'], ['Prestige', 'prestige'], ['Fracture', 'fracture'], ['Crush', 'crush'], ['Peel off', 'peelOff'], ['Page curl', 'pageCurlDouble'], ['Airplane', 'airplane'], ['Origami', 'origami'], ['Dissolve', 'dissolve'], ['Checkerboard', 'checker', { dir: 'horz' }], ['Blinds', 'blinds', { dir: 'vert' }],
    ['Clock', 'wheel', { spokes: '1' }], ['Ripple', 'ripple'], ['Honeycomb', 'honeycomb'], ['Glitter', 'glitter'], ['Vortex', 'vortex'], ['Shred', 'shred'], ['Switch', 'switch'], ['Flip', 'flip'], ['Gallery', 'gallery'], ['Cube', 'prism'], ['Doors', 'doors', { dir: 'vert' }], ['Box', 'prism', { isInverted: '1' }], ['Comb', 'comb'], ['Zoom', 'warp']]],
  ['Moving content', [['Pan', 'pan', { dir: 'u' }], ['Ferris wheel', 'ferris'], ['Conveyor belt', 'conveyor'], ['Rotate', 'prism', { isContent: '1' }], ['Window', 'window', { dir: 'vert' }], ['Fly through', 'flythrough']]],
];
const FOUR = new Set(['push', 'wipe', 'cover', 'pull', 'pan', 'prism', 'glitter', 'vortex']), TWO = new Set(['reveal', 'gallery', 'conveyor', 'ferris', 'flip', 'switch']);
const WAYS = [['l', 'From the right'], ['r', 'From the left'], ['u', 'From the bottom'], ['d', 'From the top']] as const; // a file says where it goes

const isKind = ({ type, options = {} }: Transition, [, wanted, own = {}]: Kind): boolean => type === wanted && (type !== 'prism' || (options['isInverted'] === own['isInverted'] && options['isContent'] === own['isContent']));

export function transitionPanel(ui: SlidesUi): Node {
  const play = async (): Promise<void> => { (await import('../preview.ts')).previewTransition(ui); };
  const now = (): Transition => ui.slide?.transition ?? { type: 'none' }, form = h('div', {}), tiles: [Kind, HTMLElement][] = [];
  const mark = (): void => { for (const [kind, tile] of tiles) setAttribute(tile, 'aria-checked', isKind(now(), kind) ? 'true' : undefined); };
  const pick = (kind: Kind): void => {
    const [, type, options] = kind;
    ui.slides((document, selection) => setTransition(document, selection, type === 'none' ? null : { type, ...(options && { options }), ...(type === 'morph' && { duration: 2 }) }));
    mark();
    ask();
    if (type !== 'none') void play();
  };
  const ask = (): void => {
    const { type, options, duration, after, onClick = true } = now(), ways = FOUR.has(type) ? WAYS : TWO.has(type) ? WAYS.slice(0, 2) : [];
    form.replaceChildren(formOf(ui.kit, {
      fields: {
        ...(ways.length && { way: { kind: 'choice', label: 'Direction', value: options?.['dir'] ?? 'l', options: ways } as const }),
        duration: { kind: 'number', label: 'Seconds', value: duration ?? (type === 'none' ? undefined : 0.5), min: 0, max: 60, step: 0.25, optional: true, half: true },
        after: { kind: 'number', label: 'Next slide after (seconds)', value: after, min: 0, max: 86400, optional: true, half: true },
        onClick: { kind: 'check', label: 'Next slide on a click', value: onClick },
      },
      done: 'Use for all slides',
      changed(values) {
        const { duration: seconds, after: wait, onClick: byClick } = values, { way } = values as { readonly way?: string }, before = now();
        if (Number.isNaN(seconds) || Number.isNaN(wait)) return;
        ui.slides((document, selection) => setTransition(document, selection, { duration: before.type === 'none' ? null : seconds ?? null, after: wait ?? null, onClick: byClick ? null : false, ...(way && { options: { ...before.options, dir: way } }) }));
        if (way && way !== before.options?.['dir']) void play();
      },
    }, () => { ui.slides(transitionForAll); ui.kit.say('All slides have this transition now'); }));
  };
  const groups = GROUPS.flatMap(([name, kinds]) => [h('div', { class: 'to-heading' }, name), h('div', { class: 'to-gallery', style: { '--columns': '3' } }, ...kinds.map((kind) => {
    const tile = h('button', { class: 'to-item', type: 'button', style: { 'min-height': '30px' } }, h('span', {}, kind[0]));
    onPress(tile, () => { pick(kind); }, 'touch');
    tiles.push([kind, tile]);
    return tile;
  }))]);
  mark();
  ask();
  return h('div', {}, h('div', { style: { 'max-height': '330px', overflow: 'auto' } }, ...groups), h('div', { class: 'to-line' }), form);
}
