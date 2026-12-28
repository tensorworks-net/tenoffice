// What all slides have in common: the colors and fonts of the theme, what is behind them, and how large they are.
import { resolveColor, type Color } from '../../../core/color.ts';
import { BACKGROUND_STYLES, COLOR_SCHEMES, FONT_SCHEMES } from '../../../core/drawing/edit/gallery/themes.ts';
import { addMedia, pictureFrom } from '../../../core/drawing/edit/media.ts';
import { Draft } from '../../../core/drawing/edit/draft.ts';
import type { Fill } from '../../../core/drawing/model.ts';
import { setBackground, setBackgroundStyle, setTheme } from '../../../slides/edit/design.ts';
import { setSlideSize, type Refit } from '../../../slides/edit/size.ts';
import { paintBackground } from '../../../slides/layout/paint.ts';
import type { Background } from '../../../slides/model.ts';
import type { Entries } from '../../kit/control.ts';
import { swatches } from '../../kit/content.ts';
import { h, icon, onPress } from '../../kit/dom.ts';
import { picture as pictureIcon } from '../../kit/icons/insert.ts';
import { ask } from '../../kit/form.ts';
import { chooseFile, pictureFile } from '../../drawing/controls.ts';
import type { SlidesUi } from '../ui.ts';
import { gallery, pictureOf, pictureTile } from './pictures.ts';

const css = (color: Color): string => { const [red, green, blue] = resolveColor(color, {}); return `rgb(${red} ${green} ${blue})`; };
const row = (label: string, content: Node, act: () => void, on = false): HTMLElement => {
  const element = h('button', { class: 'to-item', type: 'button', 'aria-label': label, 'aria-checked': on ? 'true' : undefined }, content);
  onPress(element, act, 'touch');
  return element;
};
const list = (rows: readonly Node[]): Node => h('div', { style: { 'max-height': '420px', overflow: 'auto' } }, ...rows);

export function colorSchemes(ui: SlidesUi, close: () => void): Node {
  const now = ui.theme?.colorsName;
  return list(COLOR_SCHEMES.map(({ name, change }) => {
    const { dk2, lt2, accent1, accent2, accent3, accent4, accent5, accent6 } = change.colors;
    const strip = h('i', { style: { display: 'flex', width: '144px', height: '18px', 'border-radius': '3px', overflow: 'hidden' } }, ...[dk2, lt2, accent1, accent2, accent3, accent4, accent5, accent6].map((color) => h('i', { style: { flex: '1', background: css(color) } })));
    return row(name, h('span', { style: { display: 'flex', 'align-items': 'center', gap: '12px' } }, strip, name), () => { close(); ui.slides((document, selection) => setTheme(document, selection, change)); }, name === now);
  }));
}

export function fontSchemes(ui: SlidesUi, close: () => void): Node {
  const { theme } = ui;
  return list(FONT_SCHEMES.map(({ name, change }) => {
    const { major, minor } = change, one = (font: string, size: number): Node => h('i', { style: { 'font-family': `'${font}'`, 'font-size': `${size}px`, 'font-style': 'normal' } }, font);
    return row(name, h('span', { style: { display: 'flex', 'align-items': 'baseline', gap: '10px' } }, one(major.latin, 16), major.latin !== minor.latin && one(minor.latin, 13)), () => { close(); ui.slides((document, selection) => setTheme(document, selection, change)); },
      theme?.major.latin === major.latin && theme.minor.latin === minor.latin);
  }));
}

// For the slides that are chosen; one more button gives it to all.
export function backgroundPanel(ui: SlidesUi, close: () => void): Node {
  const { sheet, palette } = ui, onAll = ui.standing !== undefined;
  const set = (background: Background | null): void => { close(); give(ui, background, false); };
  const color = (fill: Color): void => { set({ fill: { type: 'solid', color: fill } }); };
  const styles = sheet ? BACKGROUND_STYLES.map((choice) => pictureTile(choice.name, pictureOf(ui, 54, ui.document, () => paintBackground({ ...sheet, colorMap: { ...sheet.colorMap, ...choice.colorMap }, ...standingOn(sheet, { background: { style: choice.style } }) }, ui.view.environment)), () => {
    close();
    ui.slides((document, selection) => setBackgroundStyle(document, selection, choice));
  }, { isTold: true })) : [];
  const choose = row('Picture', h('span', { style: { display: 'flex', 'align-items': 'center', gap: '12px' } }, icon(pictureIcon), 'Picture'), () => { close(); void choosePicture(ui); });
  const own = ui.slide?.background, action = (label: string, act: () => void): HTMLElement => { const button = h('button', { class: 'to-do', type: 'button' }, label); onPress(button, act); return button; };
  return h('div', {}, ...(onAll ? [] : [h('div', { class: 'to-heading' }, 'Of the theme'), gallery(4, styles)]), swatches(palette, undefined, color), choose,
    !onAll && h('div', { class: 'to-actions', style: { padding: '8px 6px 4px' } }, own && action('Reset', () => { set(null); }), action('Use for all slides', () => { close(); give(ui, own ?? null, true); })));
}

interface Standing { readonly background: Background }
const standingOn = ({ slide, layout, master }: NonNullable<SlidesUi['sheet']>, background: Standing): object =>
  (slide ? { slide: { ...slide, ...background } } : layout ? { layout: { ...layout, ...background } } : { master: { ...master, ...background } });

function give(ui: SlidesUi, background: Background | null, all: boolean): void {
  const { standing } = ui;
  if (!standing) { ui.slides((document, selection) => setBackground(document, selection, background, all)); return; }
  ui.change((document) => { const draft = new Draft(document); draft.set([standing.list, standing.id, 'background'], background ?? undefined); return draft; });
}

async function choosePicture(ui: SlidesUi): Promise<void> {
  const file = await chooseFile(pictureFile);
  if (!file) return;
  const media = pictureFrom(new Uint8Array(await file.arrayBuffer()), file.type, file.name), { standing } = ui;
  ui.slides((document, selection) => {
    const draft = new Draft(document), fill: Fill = { type: 'image', media: addMedia(draft, media) };
    if (standing) draft.set([standing.list, standing.id, 'background'], { fill });
    else draft.add(setBackground(draft.document, selection, { fill }).ops);
    return { ops: draft.ops, selection };
  });
}

const SIZES: readonly (readonly [string, number, number])[] = [['Widescreen (16:9)', 960, 540], ['Standard (4:3)', 720, 540], ['Widescreen (16:10)', 720, 450], ['Square', 540, 540], ['Portrait (9:16)', 540, 960], ['A4 paper', 780, 540]];

async function resize(ui: SlidesUi, width: number, height: number): Promise<void> {
  const { slides } = ui.document, isEmpty = !slides.some(({ shapes }) => shapes.length);
  const how = isEmpty ? { refit: 'fit' } : await ask(ui.kit, 'Slide size', { width: 320, fields: { refit: { kind: 'choice', label: 'What is on the slides', value: 'fit', options: [['fit', 'Make it fit'], ['fill', 'Make it as large as can be'], ['keep', 'Leave it as large as it is']] } }, done: 'Change' });
  if (how) ui.change((document) => setSlideSize(document, undefined, { width, height }, how.refit as Refit));
}

export const sizeEntries = ({ document: { width, height } }: SlidesUi): Entries<SlidesUi> => [
  ...SIZES.map(([label, across, down]) => ({ label, on: Math.abs(across - width) < 1 && Math.abs(down - height) < 1, one: true, run: (ui: SlidesUi) => resize(ui, across, down) })), '-',
  {
    label: 'Another size', async run(ui) {
      const given = await ask(ui.kit, 'Slide size', { width: 320, fields: { width: { kind: 'number', label: 'Width', unit: 'length', value: width, min: 72, max: 4032, half: true }, height: { kind: 'number', label: 'Height', unit: 'length', value: height, min: 72, max: 4032, half: true } }, done: 'Change' });
      if (given?.width && given.height) await resize(ui, given.width, given.height);
    },
  },
];
