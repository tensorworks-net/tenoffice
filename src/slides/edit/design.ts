// What slides stand on: backgrounds, the theme's colors and fonts, masters and their layouts. What is drawn on a layout or
// a master is edited like what is on a slide: only the path is another.
import { Draft, newGuid, newNumber, type DrawingSelection } from '../../core/drawing/edit/index.ts';
import type { Drawing, Fill, Frame, Placeholder, Shape, StyleReference, TextField } from '../../core/drawing/model.ts';
import type { ColorMap, Theme, ThemeSlot } from '../../core/drawing/theme.ts';
import { newId } from '../../core/document/patch.ts';
import type { Edit } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import { embedded, paragraph, richText, type RichText } from '../../core/text/text.ts';
import type { Background, HeaderFooter, Layout, Master, Presentation } from '../model.ts';
import { slidesIn, type SlideSelection } from './context.ts';
import { isHolder, isTitle, type Edge } from './placeholders.ts';

// The masters that the selected slides stand on; all of them if none is selected.
export function mastersOf(document: Presentation, selection: SlideSelection): string[] {
  const found = new Set(slidesIn(document, selection).flatMap(({ slide }) => entryOf(document.layouts, slide.layout)?.master ?? []).filter((id) => entryOf(document.masters, id)));
  return found.size ? [...found] : document.masterOrder.filter((id) => entryOf(document.masters, id));
}

// ---- backgrounds ----

// Gives the selected slides a background, or with null that of their layout again. For all slides it is the masters that
// get it, and nothing over them has one of its own any more.
export function setBackground(document: Presentation, selection: SlideSelection, background: Background | null, all = false): Edit<SlideSelection> {
  const draft = new Draft(document);
  if (!all) for (const { path } of slidesIn(document, selection)) draft.set([...path, 'background'], background ?? undefined);
  else {
    if (background) for (const id of document.masterOrder) if (entryOf(document.masters, id)) draft.set(['masters', id, 'background'], background);
    for (const id of Object.keys(document.layouts)) draft.set(['layouts', id, 'background'], undefined);
    for (const index of document.slides.keys()) draft.set(['slides', index, 'background'], undefined);
  }
  return { ops: draft.ops, selection };
}
export const backgroundFrom = (fill: Fill): Background => ({ fill });

// One of the theme's own, light or dark (`BACKGROUND_STYLES` in core/drawing/edit/gallery), with the colors that can be read on it.
export function setBackgroundStyle(document: Presentation, selection: SlideSelection, { style, colorMap }: { readonly style: StyleReference; readonly colorMap: ColorMap }, all = false): Edit<SlideSelection> {
  const draft = new Draft(document);
  draft.add(setBackground(document, selection, { style }, all).ops);
  if (all) {
    for (const id of document.masterOrder) if (entryOf(document.masters, id)) draft.patch(['masters', id, 'colorMap'], colorMap);
    for (const path of [...Object.keys(document.layouts).map((id) => ['layouts', id]), ...document.slides.map((_, index) => ['slides', index])]) draft.set([...path, 'colorMap'], undefined);
  } else {
    for (const { path, slide } of slidesIn(document, selection)) {
      const layout = entryOf(document.layouts, slide.layout), inherited = layout?.colorMap ?? (layout && entryOf(document.masters, layout.master)?.colorMap), wanted = { ...inherited, ...colorMap };
      draft.set([...path, 'colorMap'], equal(wanted, inherited) ? undefined : wanted);
    }
  }
  return { ops: draft.ops, selection };
}

// ---- themes ----

export type ThemeChange = Partial<Omit<Theme, 'colors'>> & { readonly colors?: Partial<Theme['colors']> };

// Changes the theme of the selected slides' masters: some colors, the fonts, the kinds of fills and lines, or all of it.
// Whoever changes another color at the same time does not lose it.
export function setTheme(document: Presentation, selection: SlideSelection, change: ThemeChange): Edit<SlideSelection> {
  const draft = new Draft(document), { colors, ...rest } = change;
  for (const id of new Set(mastersOf(document, selection).map((master) => entryOf(document.masters, master)!.theme))) {
    if (!entryOf(document.themes, id)) continue;
    for (const [slot, color] of Object.entries(colors ?? {}) as [ThemeSlot, Theme['colors'][ThemeSlot]][]) draft.set(['themes', id, 'colors', slot], color);
    draft.patch(['themes', id], rest);
  }
  return { ops: draft.ops, selection };
}

// ---- masters ----

export const masterNumber = (): string => newNumber(2 ** 31, 2 ** 32);

// A copy with layouts and a theme of its own.
export function duplicateMaster<S>(document: Presentation, selection: S, id: string): Edit<S> & { readonly master?: string } {
  const original = entryOf(document.masters, id), draft = new Draft(document);
  if (!original) return { ops: [], selection };
  const master = masterNumber(), theme = newId('theme', document.themes), layouts = original.layouts.flatMap((old) => entryOf(document.layouts, old) ?? []).map((layout) => ({ id: masterNumber(), layout }));
  draft.set(['themes', theme], entryOf(document.themes, original.theme));
  draft.set(['masters', master], { ...original, theme, layouts: layouts.map((layout) => layout.id) });
  for (const { id: own, layout } of layouts) draft.set(['layouts', own], { ...layout, master });
  draft.insert(['masterOrder'], document.masterOrder.length, [master]);
  return { ops: draft.ops, selection, master };
}

export const usesOf = ({ slides, layouts }: Presentation, { layout, master }: { readonly layout?: string; readonly master?: string }): number =>
  slides.filter((slide) => (layout !== undefined ? slide.layout === layout : entryOf(layouts, slide.layout)?.master === master)).length;

// Only a master that no slide stands on, and not the last one.
export function removeMaster<S>(document: Presentation, selection: S, id: string): Edit<S> {
  const draft = new Draft(document);
  if (entryOf(document.masters, id) && document.masterOrder.length > 1 && !usesOf(document, { master: id })) dropMaster(draft, id);
  return { ops: draft.ops, selection };
}

export function dropMaster(draft: Draft<Presentation>, id: string): void {
  const { masters, layouts, masterOrder, notesMaster, handoutMaster } = draft.document, theme = entryOf(masters, id)!.theme;
  for (const [layout, { master }] of Object.entries(layouts)) if (master === id) draft.set(['layouts', layout], undefined);
  draft.remove(['masterOrder'], masterOrder.indexOf(id), masterOrder.includes(id) ? 1 : 0);
  draft.set(['masters', id], undefined);
  const used = [...Object.entries(masters).flatMap(([other, master]) => (other === id ? [] : master.theme)), notesMaster?.theme, handoutMaster?.theme].includes(theme);
  if (!used) draft.set(['themes', theme], undefined);
}

export function renameMaster<S>(document: Presentation, selection: S, id: string, name: string): Edit<S> {
  const draft = new Draft(document), theme = entryOf(document.masters, id)?.theme;
  if (theme !== undefined && entryOf(document.themes, theme)) draft.set(['themes', theme, 'name'], name); // a master is called what its theme is
  return { ops: draft.ops, selection };
}

// ---- layouts ----

// A new layout of a master, at the end or after another: with a title and what stands at the edges, as PowerPoint makes it.
export function addLayout<S>(document: Presentation, selection: S, master: string, { name = 'Custom Layout', after }: { readonly name?: string; readonly after?: string } = {}): Edit<S> & { readonly layout?: string } {
  const own = entryOf(document.masters, master);
  if (!own) return { ops: [], selection };
  const shapes = own.shapes.filter(isHolder).filter(({ placeholder }) => placeholder.type !== 'body').map((pattern, i): Drawing => {
    const { frame: _, listStyle: __, ...shape } = pattern as Shape & typeof pattern;
    return { ...shape, id: String(i + 2), body: {}, ...(!isTitle(pattern.placeholder) && { placeholder: { ...pattern.placeholder, index: 9 + i } }) };
  });
  return putLayout(new Draft(document), selection, { master, name, shapes }, after);
}

function putLayout<S>(draft: Draft<Presentation>, selection: S, layout: Layout, after: string | undefined): Edit<S> & { readonly layout: string } {
  const id = masterNumber(), list = entryOf(draft.document.masters, layout.master)!.layouts, at = after === undefined ? -1 : list.indexOf(after);
  draft.set(['layouts', id], layout);
  draft.insert(['masters', layout.master, 'layouts'], at < 0 ? list.length : at + 1, [id]);
  return { ops: draft.ops, selection, layout: id };
}

export function duplicateLayout<S>(document: Presentation, selection: S, id: string): Edit<S> & { readonly layout?: string } {
  const own = entryOf(document.layouts, id);
  if (!own || !entryOf(document.masters, own.master)) return { ops: [], selection };
  const { type: _, ...rest } = own;       // there is only one of each type
  return putLayout(new Draft(document), selection, { ...rest, name: `1_${own.name ?? 'Layout'}` }, id);
}

export function removeLayout<S>(document: Presentation, selection: S, id: string): Edit<S> {
  const draft = new Draft(document), own = entryOf(document.layouts, id), list = entryOf(document.masters, own?.master ?? '')?.layouts ?? [];
  if (own && list.length > 1 && !usesOf(document, { layout: id })) {
    draft.remove(['masters', own.master, 'layouts'], list.indexOf(id), list.includes(id) ? 1 : 0);
    draft.set(['layouts', id], undefined);
  }
  return { ops: draft.ops, selection };
}

export function renameLayout<S>(document: Presentation, selection: S, id: string, name: string): Edit<S> {
  const draft = new Draft(document);
  if (entryOf(document.layouts, id)) draft.set(['layouts', id, 'name'], name);
  return { ops: draft.ops, selection };
}

// Before the layout that is at `to` now.
export function moveLayout<S>(document: Presentation, selection: S, id: string, to: number): Edit<S> {
  const draft = new Draft(document), master = entryOf(document.layouts, id)?.master ?? '', list = entryOf(document.masters, master)?.layouts ?? [], from = list.indexOf(id);
  if (from >= 0) draft.move(['masters', master, 'layouts'], from, 1, Math.max(0, Math.min(list.length - 1, to > from ? to - 1 : to)));
  return { ops: draft.ops, selection };
}

// ---- placeholders on layouts and masters ----

const LEVELS = ['Click to edit Master text styles', 'Second level', 'Third level', 'Fourth level', 'Fifth level'];
const levels = (): RichText => richText(LEVELS.map((text, level) => paragraph(text, level ? { level } : {})));
const NAMES: Readonly<Record<Placeholder['type'], string>> = {
  title: 'Title', centeredTitle: 'Title', subtitle: 'Subtitle', body: 'Text Placeholder', object: 'Content Placeholder', picture: 'Picture Placeholder', chart: 'Chart Placeholder',
  table: 'Table Placeholder', clipArt: 'Online Image Placeholder', diagram: 'SmartArt Placeholder', media: 'Media Placeholder', slideImage: 'Slide Image Placeholder',
  date: 'Date Placeholder', footer: 'Footer Placeholder', header: 'Header Placeholder', slideNumber: 'Slide Number Placeholder',
};

// A new place on a layout, which slides that are made after it get. Its index is one that nobody else can have chosen.
export function insertPlaceholder(document: Presentation, layout: string, type: Placeholder['type'], frame: Frame, { vertical }: { readonly vertical?: boolean } = {}): Edit<DrawingSelection> {
  const own = entryOf(document.layouts, layout), path = ['layouts', layout, 'shapes'];
  if (!own) return { ops: [], selection: { drawings: [] } };
  const draft = new Draft(document), at = own.shapes.length;
  const made: Shape = {
    type: 'shape', id: newNumber(), name: `${vertical ? 'Vertical ' : ''}${NAMES[type]} ${at + 1}`, locks: ['group'], frame, body: vertical ? { direction: 'eastAsian' } : {},
    placeholder: { type, index: Number(newNumber(100, 2 ** 31)), size: 'quarter', ...(vertical && { vertical }) }, text: type === 'body' || type === 'object' ? levels() : richText(),
  };
  draft.insert(path, at, [made]);
  return { ops: draft.ops, selection: { drawings: [{ path: [...path, at] }] } };
}

// Shows or takes away the title of a layout, or what stands at its edges; on a master, brings back what was deleted there.
export function setPlaceholders<S>(document: Presentation, selection: S, sheet: { readonly layout: string } | { readonly master: string }, which: 'title' | 'body' | Edge, shown: boolean): Edit<S> {
  const draft = new Draft(document), path = 'layout' in sheet ? ['layouts', sheet.layout] : ['masters', sheet.master];
  const own = draft.get<Layout | Master>(path), matches = (drawing: Drawing): boolean => drawing.placeholder !== undefined && (which === 'title' ? isTitle(drawing.placeholder) : drawing.placeholder.type === which);
  if (!own) return { ops: [], selection };
  const there = own.shapes.flatMap((drawing, i) => (matches(drawing) ? i : []));
  if (!shown) for (const index of there.reverse()) draft.remove([...path, 'shapes'], index);
  else if (!there.length) {
    const pattern = 'layout' in sheet ? entryOf(document.masters, (own as Layout).master)?.shapes.find(matches) as Shape | undefined : undefined;
    const { frame: _, listStyle: __, ...plain }: Partial<Shape> = pattern ?? {};
    const made = pattern ? { ...plain, type: pattern.type, body: {} } : standard(document, which);
    const index = Math.max(9, ...own.shapes.map(({ placeholder }) => placeholder?.index ?? 0)) + 1;
    draft.insert([...path, 'shapes'], own.shapes.length, [{ ...made, id: newNumber(), placeholder: { ...made.placeholder, type: made.placeholder?.type ?? which, ...(which !== 'title' && { index }) } }]);
  }
  return { ops: draft.ops, selection };
}

// Where the placeholders of a master are if nothing says it, as shares of the slide.
const STANDARD: Readonly<Partial<Record<Placeholder['type'], readonly [x: number, y: number, width: number, height: number]>>> = {
  title: [0.06875, 0.0532, 0.8625, 0.1933], body: [0.06875, 0.2662, 0.8625, 0.6345], date: [0.06875, 0.9269, 0.225, 0.0532], footer: [0.33125, 0.9269, 0.3375, 0.0532], slideNumber: [0.70625, 0.9269, 0.225, 0.0532],
};
// A text that is only a field: a number, a date.
export const fieldText = (field: string, text: string): RichText => {
  const embed: TextField = { type: 'field', id: newGuid(), field, text };
  return richText([paragraph([embedded(embed)])]);
};

function standard({ width, height }: Presentation, which: 'title' | 'body' | Edge): Omit<Shape, 'id'> {
  const [x, y, w, h] = STANDARD[which] ?? STANDARD.title!;
  const text = which === 'title' ? richText('Click to edit Master title style') : which === 'body' ? levels() : which === 'slideNumber' ? fieldText('slidenum', '‹#›') : richText();
  return {
    type: 'shape', name: NAMES[which], locks: ['group'], geometry: { preset: 'rect' }, placeholder: { type: which },
    frame: { x: x * width, y: y * height, width: w * width, height: h * height }, body: { anchor: which === 'body' ? 'top' : 'center' }, text,
  };
}

// Which of what stands at the edges new slides get.
export function setHeaderFooterDefaults<S>(document: Presentation, selection: S, path: readonly ['masters' | 'layouts', string], change: HeaderFooter | null): Edit<S> {
  const draft = new Draft(document);
  if (draft.get(path)) {
    if (change) draft.patch([...path, 'headerFooter'], change);
    else draft.set([...path, 'headerFooter'], undefined);
  }
  return { ops: draft.ops, selection };
}
