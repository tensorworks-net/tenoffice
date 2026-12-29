// To choose from: themes for the pages, with the variants of the one that they have, and styles for shapes, by the theme's colors.
import { applyTheme, quickStyleOf, quickStyles, setQuickStyle, setVariant, themeOn, THEMES, themesIn, type ThemeChoice } from '../../visio/edit/index.ts';
import { h, onPress } from '../kit/dom.ts';
import { paperOf } from './controls/style.ts';
import type { ChartUi } from './ui.ts';

const strip = (colors: readonly string[]): HTMLElement => h('span', { class: 'to-strip' }, ...colors.map((color) => h('i', { style: { background: color } })));

function choice(name: string, isOn: boolean, content: readonly Node[], style: Readonly<Record<string, string>>, run: () => void): HTMLElement {
  const button = h('button', { class: 'to-theme', type: 'button', role: 'menuitemradio', 'aria-label': name, title: name, 'aria-checked': String(isOn), style }, ...content);
  onPress(button, run, 'touch');
  return button;
}

// It stays open, for one theme is tried after the other.
export function themePanel(ui: ChartUi): HTMLElement {
  const panel = h('div', { class: 'to-themes' });
  let isAll = true;
  const show = (): void => {
    const { document, path } = ui, now = themeOn(document, path), own = themesIn(document).filter((theme) => !THEMES.some(({ number }) => number === theme.number)), page = isAll ? undefined : path;
    const take = (theme: ThemeChoice | null): void => { ui.input.run((drawing, selection) => applyTheme(drawing, selection, theme, { ...(page && { page }) })); show(); };
    const [plain, ...others] = THEMES, all = h('input', { type: 'checkbox' });
    all.checked = isAll;
    all.addEventListener('change', () => { isAll = all.checked; });
    panel.replaceChildren(
      h('div', { class: 'to-choices', role: 'group', 'aria-label': 'Themes' },
        ...[plain!, ...own, ...others].map((theme) => choice(theme.name, now ? now.theme.number === theme.number : theme === plain, [h('b', {}, 'Aa'), strip(theme.colors)], { background: theme.background, color: theme.colors[0]!, 'font-family': `'${theme.font.replaceAll("'", '')}', sans-serif` }, () => { take(theme === plain ? null : theme); }))),
      ...(now ? [h('div', { class: 'to-choices', role: 'group', 'aria-label': 'Variants' }, ...now.theme.variants.map((colors, variant) =>
        choice(`Variant ${variant + 1}`, now.variant === variant, [strip(colors.slice(1, 5))], { background: now.theme.background }, () => { ui.input.run((drawing, selection) => setVariant(drawing, selection, variant, page)); show(); })))] : []),
      ...(document.pages.length > 1 ? [h('label', { class: 'to-tick' }, all, 'All pages')] : []),
    );
  };
  show();
  return panel;
}

export function stylePanel(ui: ChartUi, close: () => void): HTMLElement {
  const [first] = ui.picked, now = first && quickStyleOf(first.view), { css } = ui.palette;
  return h('div', { class: 'to-looks' }, ...quickStyles(ui.document, ui.path).map((style, i) => {
    const { color, format, fill, line, text } = style, paper = paperOf(fill);
    return choice(`Style ${i + 1}`, now?.color === color && now.format === format, [h('b', {}, 'Aa')], { background: paper ? css(paper) : '#fff', color: css(text), 'border-color': line ? css(line.color) : 'transparent' }, () => {
      close();
      ui.shapes((drawing, selection) => setQuickStyle(drawing, selection, { color, format }));
    });
  }));
}
