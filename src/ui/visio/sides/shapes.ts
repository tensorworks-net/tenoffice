// The ready shapes, beside the page: pressed and then put down with another press, or dragged to where they belong. They stand in
// libraries by what they are for; those that the drawing has already come first, and a library can be opened from a file as well.
import type { VisioDocument, Master } from '../../../visio/model.ts';
import { translation } from '../../../core/paint/scene.ts';
import { showPage } from '../../../core/paint/show.ts';
import { paintContents, sizeOf } from '../../../visio/layout/index.ts';
import { STENCILS, type Stencil } from '../../../visio/stencils/index.ts';
import { deleteMasters, renameMaster, stencilOf } from '../../../visio/edit/index.ts';
import { chooseFile } from '../../drawing/controls.ts';
import { h, icon, onPress, setAttribute } from '../../kit/dom.ts';
import { ask } from '../../kit/form.ts';
import { right } from '../../kit/icons/base.ts';
import type { ChartUi } from '../ui.ts';

const WIDE = 56, HIGH = 40, MARGIN = 2, FAR = 4; // pixels
const LARGEST = 0.75;                      // pixels for a point: what is small is not made large
const FILES = '.vssx,.vssm,.vstx,.vsdx,.vsdm,.vss,.vst,.vsd,.vsx,.vtx,.vdx';

interface Shown { readonly stencil: Stencil; readonly of?: VisioDocument } // `of`: the drawing itself
const opened = new WeakMap<ChartUi, Set<string>>(), own = new WeakMap<ChartUi, Stencil[]>();

const USUAL = ['basic', 'flowchart'];      // the libraries that are open at first

const isShown = ({ name, shapes }: Master): boolean => shapes.length > 0 && !/^Dynamic connector/i.test(name ?? '');
export const mastersOf = (document: VisioDocument): readonly Master[] => document.masters.filter(isShown);
const fits = (name: string, words: readonly string[]): boolean => words.every((word) => name.toLowerCase().includes(word));

// `at`: the library that is wanted is open.
export function showShapes(ui: ChartUi, at?: string): void {
  if (at !== undefined) opened.set(ui, new Set([...(opened.get(ui) ?? USUAL), at]));
  if (at !== undefined && ui.shell.hasSide('shapes')) ui.shell.closeSide('shapes'); // or it would be put away
  ui.shell.side('shapes', 'Shapes', (refreshed) => {
    const open = opened.get(ui) ?? new Set(USUAL), field = h('input', { class: 'to-field', type: 'search', placeholder: 'Search shapes', 'aria-label': 'Search shapes', autocomplete: 'off' }), list = h('div', {});
    const seen = new IntersectionObserver((entries) => { for (const { target, isIntersecting } of entries) if (isIntersecting) { seen.unobserve(target); waiting.get(target)?.(); waiting.delete(target); } }, { rootMargin: '200px' }), waiting = new Map<Element, () => void>();
    opened.set(ui, open);
    let used: VisioDocument['masters'] | undefined, turn = 0;

    const tile = (stencil: Stencil, from: VisioDocument, master: Master): HTMLElement => {
      const label = master.name ?? '', canvas = h('canvas', {}), id = `${stencil.id}/${master.id}`, element = h('button', { class: 'to-master', type: 'button', 'data-id': id }, canvas, h('span', {}, label));
      waiting.set(canvas, () => { picture(ui, canvas, from, master); });
      seen.observe(canvas);
      carry(ui, element, () => { ui.take(label, id, { master: master.id, ...(from !== ui.document && stencil.id !== 'drawing' && { in: from }), ...outerSize(from, master) }); });
      if (from === ui.document) element.addEventListener('contextmenu', (event) => { event.preventDefault(); ownMenu(ui, event, master); });
      return element;
    };
    const masters = (stencil: Stencil, from: VisioDocument, words: readonly string[] = []): HTMLElement[] => mastersOf(from).filter(({ name = '' }) => fits(name, words)).map((master) => tile(stencil, from, master));
    const section = ({ stencil, of }: Shown): HTMLElement => {
      const place = h('div', { class: 'to-masters' }), head = h('button', { type: 'button' }, icon(right, 14), stencil.name), isOpen = (): boolean => open.has(stencil.id);
      const show = async (): Promise<void> => {
        setAttribute(head, 'aria-expanded', String(isOpen()));
        place.hidden = !isOpen();
        if (!isOpen() || place.firstChild) return;
        place.append(...masters(stencil, of ?? await stencil.load()));
        mark();
      };
      onPress(head, () => { if (!open.delete(stencil.id)) open.add(stencil.id); void show(); }, 'touch');
      void show();
      return h('div', { class: 'to-stencil' }, head, place);
    };
    const mark = (): void => { for (const element of list.querySelectorAll<HTMLElement>('.to-master')) setAttribute(element, 'aria-pressed', element.dataset['id'] === ui.using?.id); };

    const all = (): Shown[] => {
      const { document } = ui, isUsed = mastersOf(document).length > 0;
      return [...(isUsed ? [{ stencil: { id: 'drawing', name: 'In this drawing', group: '', load: () => Promise.resolve(document) }, of: document }] : []), ...(own.get(ui) ?? []).map((stencil) => ({ stencil })), ...STENCILS.map((stencil) => ({ stencil }))];
    };
    const browse = (): void => {
      let group = '';
      list.replaceChildren(...all().flatMap((one) => { const isNew = one.stencil.group !== group; ({ group } = one.stencil); return [...(isNew && group ? [h('div', { class: 'to-heading' }, group)] : []), section(one)]; }), more);
    };
    const search = async (words: readonly string[]): Promise<void> => {
      const now = ++turn, found = await Promise.all(all().map(async ({ stencil, of }) => ({ stencil, tiles: masters(stencil, of ?? await stencil.load(), fits(stencil.name, words) ? [] : words) })));
      if (now !== turn) return;
      const some = found.filter(({ tiles }) => tiles.length);
      list.replaceChildren(...(some.length ? some.flatMap(({ stencil, tiles }) => [h('div', { class: 'to-heading' }, stencil.name), h('div', { class: 'to-masters' }, ...tiles)]) : [h('p', { class: 'to-nothing' }, 'Nothing found')]));
      mark();
    };
    const show = (): void => { const words = field.value.trim().toLowerCase().split(/\s+/).filter(Boolean); if (words.length) void search(words); else { turn++; browse(); } };

    const more = h('button', { class: 'to-do', type: 'button', style: { margin: '12px 14px 16px' } }, 'Open a stencil');
    more.addEventListener('click', () => { void openStencil(ui).then((stencil) => { if (stencil) { open.add(stencil.id); field.value = ''; show(); list.parentElement?.scrollTo({ top: 0 }); } }); });
    field.addEventListener('input', show);
    field.addEventListener('keydown', (event) => { event.stopPropagation(); if (event.key === 'Escape' && field.value) { field.value = ''; show(); } });
    refreshed(() => {
      if (ui.document.masters !== used) { used = ui.document.masters; if (!field.value.trim()) show(); }
      mark();
    });
    used = ui.document.masters;
    show();
    return { element: h('div', { class: 'to-stencils' }, h('div', { class: 'to-sought' }, field), list), stop: () => { seen.disconnect(); } };
  }, 'left');
}

// Those of the drawing can be called something else, go, and be taken to other drawings.
function ownMenu(ui: ChartUi, event: MouseEvent, { id, name = '' }: Master): void {
  const { kit } = ui;
  ui.shell.openMenu(event, [
    { label: 'Rename', run: async () => { const given = await ask(kit, 'Rename the shape', { fields: { name: { kind: 'text', label: 'Name', value: name } }, done: 'Rename' }); if (given?.name.trim()) ui.change((document, selection) => renameMaster(document, selection, id, given.name.trim())); } },
    { label: 'Delete', run: () => { ui.change((document, selection) => deleteMasters(document, selection, [id])); } }, '-',
    { label: 'Download all as a stencil', run: async () => { await downloadStencil(ui); } },
  ]);
}
async function downloadStencil(ui: ChartUi): Promise<void> {
  const [{ write }, { giveFile, nameOf }] = await Promise.all([import('../../../visio/files.ts'), import('../../file/save.ts')]), document = stencilOf(ui.document);
  giveFile(ui, { name: `${nameOf(ui.document, ui.options.fileName)}.vssx`, type: 'application/vnd.ms-visio.stencil', data: await write(document, 'vssx') });
}

// How large it is on the page: masters have a page of their own that is as large.
function outerSize(from: VisioDocument, master: Master): { readonly width?: number; readonly height?: number } {
  const { width, height, scale } = sizeOf(from, master);
  return master.shapes.length === 1 || scale !== 72 ? {} : { width, height };
}

export function picture(ui: ChartUi, canvas: HTMLCanvasElement, from: VisioDocument, master: Master): void {
  const { width, height } = sizeOf(from, master), { environment } = ui.view, scale = Math.min(LARGEST, (WIDE - 2 * MARGIN) / width, (HIGH - 2 * MARGIN) / height), wide = WIDE / scale, high = HIGH / scale;
  const scene = [{ type: 'group', transform: translation((wide - width) / 2, (high - height) / 2), items: paintContents(from, master, environment) } as const];
  void showPage(canvas, { width: wide, height: high, scene }, { scale, paper: '', media: from.media, fonts: environment.fonts });
}

// Pressed: the next press on the page puts it down. Dragged: it is put down where it is let go of. Twice, or with the keyboard: in the middle.
function carry(ui: ChartUi, element: HTMLElement, take: () => void): void {
  element.addEventListener('pointerdown', (down) => {
    if (down.button || down.pointerType === 'touch') return;
    down.preventDefault();
    const ending = new AbortController(), { signal } = ending, page = element.ownerDocument;
    let isDragged = false;
    take();
    page.addEventListener('pointermove', (event) => {
      isDragged ||= Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > FAR;
      if (isDragged) ui.carry(event);
    }, { signal });
    page.addEventListener('pointerup', (event) => { ending.abort(); if (isDragged && ui.using) ui.putDown(event); }, { signal });
    page.addEventListener('pointercancel', () => { ending.abort(); ui.stopUsing(); }, { signal });
  });
  element.addEventListener('mousedown', (event) => { event.preventDefault(); });
  element.addEventListener('dblclick', () => { if (ui.using) ui.putDown(); });
  element.addEventListener('click', (event) => {
    if (event.detail === 0) { take(); if (ui.using) ui.putDown(); return; } // Enter
    if ((event as PointerEvent).pointerType !== 'touch') return;
    take();
    if (ui.view.isNarrow) ui.shell.closeSide('shapes');
  });
}

async function openStencil(ui: ChartUi): Promise<Stencil | undefined> {
  const file = await chooseFile(FILES);
  if (!file) return undefined;
  try {
    const { read } = await import('../../../visio/files.ts'), document = await read(new Uint8Array(await file.arrayBuffer())), name = file.name.replace(/\.[^.]*$/, '');
    if (!mastersOf(document).length) { ui.kit.say('There are no shapes in this file'); return undefined; }
    const stencil: Stencil = { id: `file-${name}`, name, group: '', load: () => Promise.resolve(document) };
    own.set(ui, [stencil, ...(own.get(ui) ?? []).filter(({ id }) => id !== stencil.id)]);
    return stencil;
  } catch { ui.kit.say('This file cannot be read'); return undefined; }
}
