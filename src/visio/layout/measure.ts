// How large texts are, for formulas that make a block as large as what is written in it: the labels of connectors have them.
import { layoutText } from '../../core/drawing/paint/text.ts';
import { IDENTITY } from '../../core/paint/scene.ts';
import { settingOf } from '../../core/text/layout/setting.ts';
import { EMPTY_TEXT } from '../../core/text/text.ts';
import type { Section } from '../model.ts';
import type { Measure, SheetView } from '../resolve/sheets.ts';
import { resolvedText, textBody } from '../resolve/text.ts';
import { themeFor } from '../resolve/theme.ts';
import { environmentFor, type VisioEnvironment } from './environment.ts';
import { fieldText, sizeOf } from '../resolve/pages.ts';

// What the size of a text goes by, as far as it is known without working it out: while these are the same, so is the size.
// Undefined if letters are as large as something else, which may have changed.
const MARGINS = ['LeftMargin', 'RightMargin', 'TopMargin', 'BottomMargin', 'DefaultTabStop', 'TextDirection', 'QuickStyleFontMatrix', 'FontSchemeIndex', 'ThemeIndex'] as const, SECTIONS = ['Character', 'Paragraph', 'Tabs', 'Field'] as const;
const STEADY = /^(?:Inh|No Formula|(?:THEMEGUARD\()?THEMEVAL\([^()]*\)\)?|[-\d.]+ ?[A-Za-z.]*|)$/, steady = new WeakMap<Section, boolean>();
const isSteady = (section: Section): boolean => {
  let known = steady.get(section);
  if (known === undefined) steady.set(section, known = Object.values(section.rows).every(({ cells }) => Object.values(cells).every(({ formula = '' }) => STEADY.test(formula))));
  return known;
};
function sameAs(view: SheetView, width: number | undefined, scale: number, environment: VisioEnvironment): readonly unknown[] | undefined {
  const [own, ...others] = view.levels, sections = SECTIONS.map((name) => own?.sections[name]);
  if (![...sections, ...others.flatMap(({ sections: all }) => SECTIONS.map((name) => all[name]))].every((section) => !section || isSteady(section)) || (view.text && view.rows('Field').length)) return undefined;
  const cells = MARGINS.map((name) => own?.cells[name]);
  return cells.every((cell) => STEADY.test(cell?.formula ?? '')) ? [view.text, width, scale, environment, own?.textStyle, view.page.common.styles, themeFor(view, 'FontSchemeIndex'), ...cells, ...sections, ...others] : undefined;
}
type Size = ReturnType<Measure>;
// Of each shape the last sizes, in one line and in a block.
const sizes = new class {
  readonly #all = new WeakMap<object, Map<string, { readonly key: readonly unknown[]; readonly size: Size }[]>>();
  get(id: string, key: readonly unknown[]): Size | undefined { return this.#all.get(key[5] as object)?.get(id)?.find((one) => one.key.length === key.length && one.key.every((part, i) => part === key[i]))?.size; }
  set(id: string, key: readonly unknown[], size: Size): void {
    const styles = key[5] as object;
    let all = this.#all.get(styles);
    if (!all) this.#all.set(styles, all = new Map());
    all.set(id, [{ key, size }, ...(all.get(id) ?? [])].slice(0, 4));
  }
}();

// The temporary text box is 52 inches wide. A justified line ending at
// a hard break and distributed lines can take up all of it. Visio leaves
// 1/20000 inch after the paragraph mark and below the last line.
const WIDEST = 52 * 72, ROOM = 72 / 20_000;

export const measuring = (environment: VisioEnvironment): Measure => (view, width) => {
  const { scale } = sizeOf(view.page.common.drawing, view.page.contents), key = sameAs(view, width, scale, environment), known = key && sizes.get(view.id, key);
  if (known) return known;
  const size = measure(view, width, scale, environment);
  if (key) sizes.set(view.id, key, size);
  return size;
};

function measure(view: SheetView, width: number | undefined, scale: number, environment: VisioEnvironment): Size {
  const { drawing } = view.page.common, body = textBody(view), across = width === undefined ? WIDEST : Math.max(1, width * scale);
  const text = resolvedText(view, view.text ?? EMPTY_TEXT, (field) => fieldText(view, field));
  // These functions measure along and across the lines, even when the block is
  // turned. The width still includes the left and right margins in that case.
  const { insetLeft = 0, insetRight = 0, insetTop = 0, insetBottom = 0, direction } = body;
  const margins = direction ? { insetTop: insetLeft, insetBottom: insetRight, insetLeft: insetTop, insetRight: insetBottom } : undefined;
  const box = direction ? { width: 0, height: across, matrix: IDENTITY } : { width: across, height: 0, matrix: IDENTITY };
  const { block } = layoutText(text, { ...body, ...margins, wrap: true }, box, { drawing: { type: 'shape', id: view.id }, defaults: {} }, environmentFor(drawing, environment)) ?? {};
  let wide = 0;
  for (const { layout } of block?.parts ?? []) {
    // Paragraph width is measured before alignment. A distributed line can be as
    // wide as the entire temporary box. The paragraph mark advances by one space.
    const { mark } = layout.paragraph, { font, options } = settingOf(mark);
    const end = layout.width ? environment.fonts.width(' ', font, options) * (mark.scale ?? 1) + (mark.spacing ?? 0) + ROOM : 0;
    wide = Math.max(wide, layout.width + end);
  }
  const tall = (direction ? block?.width : block?.height) ?? 0, total = wide + insetLeft + insetRight;
  return { width: (width === undefined ? total : Math.min(across, total)) / scale, height: (tall + insetTop + insetBottom + (tall && ROOM)) / scale };
}
