// What happens on the slide, in its order: when it begins, how long it takes, and what comes before what. An animation is moved by
// dragging it, or with Alt and the arrows.
import type { Path } from '../../../core/document/op.ts';
import { plainText } from '../../../core/text/text.ts';
import { animationsOf, moveAnimations, removeAnimations, setAnimations, type Animation, type AnimationChange, type AnimationSelection } from '../../../slides/edit/animations.ts';
import { effectOf } from '../../../slides/edit/effects/index.ts';
import type { Slide } from '../../../slides/model.ts';
import { h, icon, onPress, setAttribute } from '../../kit/dom.ts';
import { formOf } from '../../kit/form.ts';
import { plus, trash } from '../../kit/icons/base.ts';
import * as icons from '../../kit/icons/slide.ts';
import { addStyles } from '../../kit/styles.ts';
import type { SlidesUi } from '../ui.ts';
import { CLASS_ICONS, effectMenu, said, type Moving } from './effects.ts';

const STYLES = `
.to-steps { padding: 0 6px; }
.to-step { position: relative; display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 4px 8px 4px 4px; border-radius: 6px; cursor: default; touch-action: pan-y; }
.to-step > i { flex: none; width: 18px; font-style: normal; font-size: 12px; text-align: right; color: var(--to-muted); font-variant-numeric: tabular-nums; }
.to-step > svg { flex: none; }
.to-step > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.to-step small { font-size: 12px; color: var(--to-muted); }
.to-step:hover { background: var(--to-hover); }
.to-step[aria-selected=true] { background: var(--to-flyout); color: #fff; }
.to-step[aria-selected=true] :is(i, small) { color: inherit; }
.to-step[data-above]::before, .to-step[data-under]::before { content: ''; position: absolute; left: 6px; right: 6px; top: -1.5px; height: 3px; border-radius: 2px; background: var(--to-accent); }
.to-step[data-under]::before { top: auto; bottom: -1.5px; }
`;
const DIRECTIONS: Readonly<Record<string, string>> = {
  bottom: 'From the bottom', left: 'From the left', right: 'From the right', top: 'From the top', bottomLeft: 'From the bottom left', bottomRight: 'From the bottom right', topLeft: 'From the top left', topRight: 'From the top right',
  horizontal: 'Across', vertical: 'Up and down', in: 'In', out: 'Out', across: 'Across', down: 'Down', verticalIn: 'Upright, in', verticalOut: 'Upright, out', horizontalIn: 'Level, in', horizontalOut: 'Level, out', leftDown: 'Left and down', leftUp: 'Left and up', rightDown: 'Right and down', rightUp: 'Right and up',
  1: '1 spoke', 2: '2 spokes', 3: '3 spokes', 4: '4 spokes', 8: '8 spokes', object: 'At the object', slide: 'At the slide', inFromCenter: 'In from the center', inSlightly: 'In slightly', outSlightly: 'Out slightly', outFromBottom: 'Out from the bottom', outToCenter: 'Out to the center', inToBottom: 'In to the bottom',
  gradual: 'Gradually', instant: 'At once', clockwise: 'Clockwise', counterclockwise: 'Counterclockwise', bold: 'Bold', italic: 'Italic', boldItalic: 'Bold and italic', underlined: 'Underlined', boldUnderlined: 'Bold and underlined', italicUnderlined: 'Italic and underlined', all: 'All of them',
};

function nameOf(slide: Slide, { shape, paragraphs }: Animation): string {
  const drawing = slide.shapes.find(({ id }) => id === shape);
  if (!drawing) return 'Slide';
  const text = drawing.type === 'shape' && drawing.text ? plainText(drawing.text).split('\n')[paragraphs?.[0] ?? 0]?.trim() : '';
  return text || drawing.name || { shape: 'Shape', picture: 'Picture', line: 'Line', group: 'Group', table: 'Table', chart: 'Chart' }[drawing.type as string] || 'Drawing';
}

export function showAnimations(ui: SlidesUi): void {
  addStyles(ui.shell.root, STYLES);
  ui.shell.side('animations', 'Animations', (refreshed) => {
    const list = h('div', { class: 'to-steps', role: 'listbox', 'aria-label': 'Animations', tabindex: '0', style: { outline: 'none' } }), form = h('div', {}), hint = h('p', { style: { margin: '6px 14px', color: 'var(--to-muted)' } });
    let chosen: string | undefined, all: Animation[] = [], shown: readonly unknown[] = [], formed = '', rows: HTMLElement[] = [];
    const at = (): number => all.findIndex(({ node }) => node.id === chosen), place = (): AnimationSelection => ({ animations: all.filter(({ node }) => node.id === chosen).map(({ path }) => ({ path })) });
    const change = (to: AnimationChange): void => { const here = place(); ui.change((document) => setAnimations(document, here, to)); };
    const move = (to: number): void => { const here = place(); if (to >= 0 && to < all.length && to !== at()) ui.change((document) => moveAnimations(document, here, to)); };
    const remove = (): void => {
      const here = place(), index = at(), next = all[index + 1] ?? all[index - 1];
      if (index < 0) return;
      chosen = next?.node.id;
      ui.change((document) => removeAnimations(document, here));
      list.focus();
    };
    const play = async (): Promise<void> => { await (await import('../preview.ts')).previewAnimations(ui); };
    const choose = (animation: Animation | undefined): void => {
      const { slide } = ui;
      chosen = animation?.node.id;
      const index = slide?.shapes.findIndex(({ id }) => id === animation?.shape) ?? -1;
      if (index >= 0) ui.input.select({ drawings: [{ path: ['slides', ui.index, 'shapes', index] }] });
      show();
    };
    const row = (slide: Slide, animation: Animation, number: number): HTMLElement => {
      const { node, trigger, effectClass = 'entrance' } = animation, effect = effectOf(node)?.effect.name;
      const element = h('div', { class: 'to-step', role: 'option' }, h('i', {}, trigger === 'click' ? `${number}` : ''), icon(CLASS_ICONS[effectClass as Moving] ?? icons.trigger, 17), h('span', {}, nameOf(slide, animation), ' ', h('small', {}, effect ? said(effect) : effectClass === 'media' ? 'Play' : '')));
      let start: number | undefined, to = -1;
      const lines = (): void => { for (const [i, one] of rows.entries()) { setAttribute(one, 'data-above', to === i && to < at() ? true : undefined); setAttribute(one, 'data-under', to === i && to > at() ? true : undefined); } };
      element.addEventListener('pointerdown', (event) => { if (event.button) return; choose(animation); start = event.clientY; to = -1; element.setPointerCapture(event.pointerId); list.focus(); event.preventDefault(); });
      element.addEventListener('pointermove', ({ clientY }) => {
        if (start === undefined || ui.isReadOnly || (to < 0 && Math.abs(clientY - start) < 5)) return;
        to = Math.max(0, rows.findLastIndex((one) => one.getBoundingClientRect().top <= clientY));
        lines();
      });
      const end = (isDone: boolean) => (): void => { const wanted = to; start = undefined; to = -1; lines(); if (isDone && wanted >= 0) move(wanted); };
      element.addEventListener('pointerup', end(true));
      element.addEventListener('pointercancel', end(false));
      return element;
    };
    const show = (): void => {
      const { slide, index, document } = ui, now = [slide?.timing, slide?.shapes, slide?.id], isSame = now.every((part, i) => part === shown[i]);
      if (!isSame || !shown.length) {
        const before = new Set(all.map(({ node }) => node.id)), wasHere = shown[2] === slide?.id && shown.length > 0;
        shown = now;
        all = slide ? animationsOf(document, ['slides', index] satisfies Path) : [];
        const added = wasHere ? all.find(({ node }) => !before.has(node.id)) : undefined;
        if (added) chosen = added.node.id;
        let number = 0;
        rows = slide ? all.map((one) => row(slide, one, one.trigger === 'click' ? ++number : number)) : [];
        list.replaceChildren(...rows);
      }
      hint.hidden = all.length > 0;
      hint.textContent = 'No animations yet';
      for (const [i, element] of rows.entries()) setAttribute(element, 'aria-selected', all[i]!.node.id === chosen ? 'true' : undefined);
      setAttribute(add, 'aria-disabled', ui.drawn.length ? undefined : 'true');
      setAttribute(playing, 'aria-disabled', all.length ? undefined : 'true');
      settings();
    };
    // What can be said of the one that is chosen. It is made again only for another, so that what is typed in it stays.
    const settings = (): void => {
      const one = all[at()], key = one ? JSON.stringify([one.node.id, one.trigger, one.delay, one.duration, effectOf(one.node)?.direction, effectOf(one.node)?.key]) : '';
      if (key === formed || (form.contains(document.activeElement) && one && key.startsWith(`["${one.node.id}"`) && formed.startsWith(`["${one.node.id}"`))) { formed = key; return; }
      formed = key;
      if (!one || ui.isReadOnly) { form.replaceChildren(); return; }
      const { effect, direction } = effectOf(one.node) ?? {}, ways = Object.keys(effect?.ways ?? {}), drop = h('button', { class: 'to-do', type: 'button', style: { 'margin-right': 'auto' } }, icon(trash, 16), 'Delete');
      onPress(drop, remove);
      const fields = formOf(ui.kit, {
        fields: {
          trigger: { kind: 'choice', label: 'Begins', value: one.trigger, options: [['click', 'On a click'], ['with', 'With the one before'], ['after', 'After the one before']] },
          ...(ways.length && { direction: { kind: 'choice', label: 'Direction', value: direction ?? ways[0]!, options: ways.map((way) => [way, DIRECTIONS[way as never] ?? way] as const) } as const }),
          duration: { kind: 'number', label: 'Seconds', value: Math.round(one.duration * 100) / 100, min: 0, max: 600, step: 0.25, half: true }, delay: { kind: 'number', label: 'Delay', value: one.delay, min: 0, max: 600, step: 0.25, half: true },
        },
        changed(values) {
          const { trigger, duration, delay } = values, { direction: way } = values as { readonly direction?: string };
          if (duration === undefined || delay === undefined || Number.isNaN(duration) || Number.isNaN(delay)) return;
          change({ ...(trigger !== one.trigger && { trigger: trigger as 'click' }), ...(delay !== one.delay && { delay }), ...(Math.abs(duration - one.duration) > 0.005 && { duration }), ...(way !== undefined && way !== direction && { direction: way }) });
        },
      }, () => {});
      fields.querySelector('.to-actions')!.replaceChildren(drop);
      form.replaceChildren(h('div', { class: 'to-line', style: { margin: '10px 0' } }), h('div', { style: { padding: '0 14px' } }, fields));
    };
    const button = (label: string, path: string, act: (event: MouseEvent) => void): HTMLElement => {
      const made = h('button', { class: 'to-do', type: 'button' }, icon(path, 16), label);
      onPress(made, (event) => { if (made.getAttribute('aria-disabled') !== 'true') act(event as MouseEvent); });
      return made;
    };
    const add = button('Add', plus, () => { const { left, bottom } = add.getBoundingClientRect(); ui.shell.openMenu({ clientX: left, clientY: bottom + 4 } as MouseEvent, effectMenu()); }), playing = button('Play', icons.present, () => { void play(); });
    list.addEventListener('keydown', (event) => {
      const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (event.key === 'Delete' || event.key === 'Backspace') { if (!ui.isReadOnly) remove(); }
      else if (!by) return;
      else if (event.altKey) { if (!ui.isReadOnly) move(at() + by); }
      else { choose(all[Math.max(0, Math.min(all.length - 1, at() + by))]); list.focus(); }
      event.preventDefault();
      event.stopPropagation();
    });
    refreshed(show);
    show();
    return { element: h('div', {}, h('div', { style: { display: 'flex', gap: '8px', padding: '2px 14px 10px' } }, !ui.isReadOnly && add, playing), hint, list, form) };
  });
}
