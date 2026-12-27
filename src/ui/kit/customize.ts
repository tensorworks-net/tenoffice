// Where somebody puts the toolbars together: which are there, what is in them, and in which order. Everything can be dragged, and done
// with the keyboard as well. What is changed is seen in the toolbars at once.
import type { Control, Controls } from './control.ts';
import { h, icon, onPress, setAttribute } from './dom.ts';
import type { Kit } from './flyout.ts';
import { openDialog } from './form.ts';
import { close, edit, eye, eyeOff, grip, plus, trash } from './icons/base.ts';
import { fits } from './search.ts';
import { addBar, addItem, type Bar, moveBar, moveItem, removeBar, removeItem, setBar, type Toolbars } from './toolbars.ts';
import { addStyles } from './styles.ts';

export interface CustomizeOptions {
  readonly bars: () => Toolbars;
  readonly standard: Toolbars;
  readonly change: (bars: Toolbars) => void;
}

const STYLES = `
.to-bars { display: grid; gap: 4px; max-height: 44dvh; overflow: auto; }
.to-set { border-radius: 8px; background: #ffffff12; }
.to-set[data-chosen] { background: #ffffff24; }
.to-set[data-over] { box-shadow: inset 0 0 0 2px #fff; }
.to-set > header { display: flex; align-items: center; gap: 2px; height: 36px; padding: 0 4px; }
.to-set > header > .to-name { flex: 1; min-width: 0; height: 28px; padding: 0 6px; border: 0; border-radius: 4px; background: none; color: #fff; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; outline: none; }
.to-set > header > input.to-name { background: #0000002e; cursor: text; }
.to-set small { padding: 0 6px; color: #ffffffa0; font-size: 12px; white-space: nowrap; }
.to-set[data-hidden] :is(.to-name, .to-chips) { opacity: 0.5; }
.to-small { display: grid; place-items: center; flex: none; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 4px; background: none; color: #ffffffcc; cursor: pointer; outline: none; }
.to-small:is(:hover, :focus-visible) { background: #ffffff29; color: #fff; }
.to-grip { cursor: grab; touch-action: none; }
.to-chips { display: flex; flex-wrap: wrap; gap: 4px; min-height: 36px; padding: 0 8px 8px; }
.to-chip { display: flex; align-items: center; gap: 6px; height: 30px; max-width: 100%; padding: 0 8px; border: 0; border-radius: 6px; background: #ffffff1f; color: #fff; font-size: 12px; white-space: nowrap; cursor: grab; touch-action: none; outline: none; user-select: none; -webkit-user-select: none; }
.to-chip:is(:hover, :focus-visible) { background: #ffffff3d; }
.to-chip[data-before] { box-shadow: -4px 0 0 -1px #fff; }
.to-chip[data-moving] { opacity: 0.4; }
.to-chip > svg:last-child { opacity: 0.7; }
.to-all { display: flex; flex-wrap: wrap; align-content: flex-start; gap: 4px; height: 26dvh; padding-top: 8px; overflow: auto; }
.to-all h3 { flex: 0 0 100%; margin: 6px 0 0; font-size: 12px; font-weight: 400; color: #ffffffb8; }
.to-ghost { position: fixed; z-index: 50; pointer-events: none; background: #fff; color: var(--to-flyout); box-shadow: 0 6px 16px #0006; }
`;

export function customize<A>(kit: Kit, controls: Controls<A>, { bars, standard, change }: CustomizeOptions): void {
  addStyles(kit.root, STYLES);
  let chosen = bars().find(({ hidden }) => !hidden)?.id, renaming: string | undefined;
  const list = h('div', { class: 'to-bars' }), all = h('div', { class: 'to-all' });
  const search = h('input', { class: 'to-field', type: 'text', placeholder: 'Search buttons to add', 'aria-label': 'Search buttons to add', oninput: () => { showAll(); } });
  const set = (to: Toolbars): void => {
    change(to);
    show();
  };

  const small = (label: string, path: string, act: () => void): HTMLElement => {
    const button = h('button', { class: 'to-small', type: 'button', 'aria-label': label, title: label }, icon(path, 16));
    onPress(button, act);
    return button;
  };
  const chip = (control: Control<A>, inBar: boolean): HTMLElement => h('button', { class: 'to-chip', type: 'button', 'data-control': control.id, 'aria-label': `${control.label}${inBar ? ', remove' : ', add'}` },
    control.icon && icon(control.icon, 16), h('span', {}, control.label), icon(inBar ? close : plus, 12));

  function barElement(bar: Bar): HTMLElement {
    const { id, label, items, hidden, own, when } = bar, isChosen = id === chosen;
    const name = renaming === id ? h('input', { class: 'to-name', type: 'text', value: label, 'aria-label': 'Name' }) : h('button', { class: 'to-name', type: 'button', 'aria-expanded': String(isChosen) }, label);
    if (name instanceof HTMLInputElement) {
      const keep = (): void => {
        if (renaming !== id) return;
        renaming = undefined;
        set(setBar(bars(), id, { label: name.value.trim() || label }));
      };
      name.addEventListener('blur', keep);
      name.addEventListener('keydown', (event) => { if (event.key === 'Enter') keep(); });
      requestAnimationFrame(() => { name.focus(); name.select(); });
    } else {
      onPress(name, () => { chosen = isChosen ? undefined : id; show(); });
      name.addEventListener('keydown', (event) => { // up and down with Alt
        if (!event.altKey || !/^Arrow(Up|Down)$/.test(event.key)) return;
        event.preventDefault();
        set(moveBar(bars(), id, Math.max(0, bars().indexOf(bar) + (event.key === 'ArrowUp' ? -1 : 1))));
        list.querySelector<HTMLElement>(`[data-bar="${CSS.escape(id)}"] .to-name`)?.focus();
      });
    }
    const handle = h('span', { class: 'to-small to-grip', 'aria-hidden': 'true' }, icon(grip, 16));
    handle.addEventListener('pointerdown', (event) => { dragBar(event, id); });
    const header = h('header', {}, handle, name, when !== undefined && h('small', {}, 'when it applies'),
      small('Rename', edit, () => { renaming = id; show(); }),
      small(hidden ? 'Show' : 'Hide', hidden ? eyeOff : eye, () => { set(setBar(bars(), id, { hidden: !hidden })); }),
      own && small('Remove', trash, () => { set(removeBar(bars(), id)); }));
    const chips = isChosen && h('div', { class: 'to-chips' }, ...items.map((item, at) => {
      const control = controls.get(item);
      if (!control) return undefined;
      const element = chip(control, true);
      element.dataset['at'] = `${at}`;
      dragChip(element, control, { bar: id, at }, () => { set(removeItem(bars(), id, at)); });
      element.addEventListener('keydown', (event) => { // to the left and right
        if (!/^Arrow(Left|Right)$/.test(event.key)) return;
        event.preventDefault();
        const to = at + (event.key === 'ArrowLeft' ? -1 : 2);
        if (to < 0) return;
        set(moveItem(bars(), { bar: id, at }, { bar: id, at: to }));
        list.querySelector<HTMLElement>(`[data-bar="${CSS.escape(id)}"] [data-control="${CSS.escape(item)}"]`)?.focus();
      });
      return element;
    }));
    return h('div', { class: 'to-set', 'data-bar': id, 'data-chosen': isChosen, 'data-hidden': hidden }, header, chips);
  }

  function show(): void {
    list.replaceChildren(...bars().map(barElement));
    showAll();
  }

  function showAll(): void {
    const typed = search.value.trim(), inBar = new Set(bars().find(({ id }) => id === chosen)?.items), groups = new Map<string, Control<A>[]>();
    for (const control of controls.values()) {
      if (inBar.has(control.id) || (typed && !fits(control, typed))) continue;
      const { group = 'More' } = control, others = groups.get(group);
      if (others) others.push(control);
      else groups.set(group, [control]);
    }
    all.replaceChildren(...[...groups].flatMap(([group, some]) => [h('h3', {}, group), ...some.map((control) => {
      const element = chip(control, false);
      dragChip(element, control, undefined, () => { if (chosen) set(addItem(bars(), chosen, control.id)); });
      return element;
    })]));
  }

  // A press that goes nowhere is one on the button, which adds it or takes it out.
  function dragChip(element: HTMLElement, control: Control<A>, from: { bar: string; at: number } | undefined, press: () => void): void {
    element.addEventListener('click', ({ detail }) => { if (!detail) press(); }); // with the keyboard
    element.addEventListener('pointerdown', (event) => {
      let target: { bar: string; at: number } | undefined;
      drag(event, element, () => chip(control, false), (x, y) => {
        for (const marked of list.querySelectorAll('[data-before], [data-over]')) { marked.removeAttribute('data-before'); marked.removeAttribute('data-over'); }
        const under = document.elementFromPoint(x, y), at = under?.closest<HTMLElement>('.to-chips .to-chip'), over = under?.closest<HTMLElement>('.to-set'), bar = over?.dataset['bar'];
        if (bar === undefined) { target = undefined; return; }
        const count = bars().find(({ id }) => id === bar)!.items.length;
        if (at) {
          const { left, width } = at.getBoundingClientRect(), place = Number(at.dataset['at']) + (x > left + width / 2 ? 1 : 0);
          target = { bar, at: place };
          const before = over!.querySelector(`[data-at="${place}"]`);
          if (before) setAttribute(before, 'data-before', true);
          else setAttribute(over!, 'data-over', true);
        } else {
          target = { bar, at: count };
          setAttribute(over!, 'data-over', true);
        }
      }, (moved) => {
        if (!moved) press();
        else if (target) set(from ? moveItem(bars(), from, target) : addItem(bars(), target.bar, control.id, target.at));
        else if (from) set(removeItem(bars(), from.bar, from.at)); // out of the toolbar
      });
    });
  }

  function dragBar(event: PointerEvent, id: string): void {
    const element = (event.currentTarget as HTMLElement).closest<HTMLElement>('.to-set')!;
    drag(event, element, undefined, (_, y) => {
      const others = [...list.querySelectorAll<HTMLElement>('.to-set')].filter((other) => other !== element);
      const next = others.find((other) => { const { top, height } = other.getBoundingClientRect(); return y < top + height / 2; });
      list.insertBefore(element, next ?? null);
    }, () => { set(moveBar(bars(), id, [...list.querySelectorAll('.to-set')].indexOf(element))); });
  }

  const add = h('button', { class: 'to-do', type: 'button' }, 'Add toolbar'), reset = h('button', { class: 'to-do', type: 'button' }, 'Reset'), done = h('button', { class: 'to-do to-primary', type: 'button' }, 'Done');
  onPress(add, () => {
    const added = addBar(bars(), 'New toolbar');
    chosen = renaming = added.id;
    set(added.bars);
    list.querySelector(`[data-bar="${CSS.escape(added.id)}"]`)?.scrollIntoView({ block: 'nearest' });
  });
  onPress(reset, () => { chosen = standard[0]?.id; set(standard); });
  show();
  const dialog = openDialog(kit, 'Customize toolbars', h('div', {}, list, h('div', { style: { padding: '10px 0 0' } }, search), all, h('div', { class: 'to-actions', style: { 'padding-top': '10px' } }, add, reset, done)), { width: 620 });
  onPress(done, () => { dialog.close(); });
}

function drag(event: PointerEvent, element: HTMLElement, ghost: (() => HTMLElement) | undefined, move: (x: number, y: number) => void, end: (moved: boolean) => void): void {
  if (event.button) return;
  event.preventDefault();
  const { clientX, clientY, pointerId } = event, ending = new AbortController(), { signal } = ending;
  let shown: HTMLElement | undefined, moved = false;
  window.addEventListener('pointermove', (next) => {
    if (next.pointerId !== pointerId) return;
    if (!moved && Math.hypot(next.clientX - clientX, next.clientY - clientY) < 5) return;
    if (!moved) {
      moved = true;
      setAttribute(element, 'data-moving', true);
      if (ghost) (element.closest('dialog') ?? document.body).append((shown = ghost()));
      shown?.classList.add('to-ghost');
    }
    shown?.style.setProperty('left', `${next.clientX + 8}px`);
    shown?.style.setProperty('top', `${next.clientY + 8}px`);
    move(next.clientX, next.clientY);
  }, { signal });
  const stop = (isDone: boolean) => (last: PointerEvent): void => {
    if (last.pointerId !== pointerId) return;
    ending.abort();
    shown?.remove();
    element.removeAttribute('data-moving');
    if (isDone) end(moved);
  };
  window.addEventListener('pointerup', stop(true), { signal });
  window.addEventListener('pointercancel', stop(false), { signal });
}
