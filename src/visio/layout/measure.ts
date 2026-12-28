// How large texts are, for formulas that make a block as large as what is written in it: the labels of connectors have them.
import { layoutText } from '../../core/drawing/paint/text.ts';
import { IDENTITY } from '../../core/paint/scene.ts';
import { EMPTY_TEXT } from '../../core/text/text.ts';
import type { Section } from '../model.ts';
import type { Measure, SheetView } from '../resolve/sheets.ts';
import { resolvedText, textBody } from '../resolve/text.ts';
import { environmentFor, type VisioEnvironment } from './environment.ts';
import { fieldText, sizeOf } from '../resolve/pages.ts';

// What the size of a text goes by, as far as it is known without working it out: while these are the same, so is the size.
// Undefined if letters are as large as something else, which may have changed.
const MARGINS = ['LeftMargin', 'RightMargin', 'TopMargin', 'BottomMargin', 'DefaultTabStop', 'QuickStyleFontMatrix', 'FontSchemeIndex', 'ThemeIndex'] as const, SECTIONS = ['Character', 'Paragraph', 'Tabs', 'Field'] as const;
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
  return cells.every((cell) => STEADY.test(cell?.formula ?? '')) ? [view.text, width, scale, environment, own?.textStyle, view.page.common.styles, ...cells, ...sections, ...others] : undefined;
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

const WIDEST = 100_000, ROOM = 0.25;       // points. The room keeps a line in one line when it is laid out in just this width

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
  const layout = layoutText(text, body, { width: across, height: 0, matrix: IDENTITY }, { drawing: { type: 'shape', id: view.id }, defaults: {} }, environmentFor(drawing, environment));
  const lines = (layout?.block.parts ?? []).flatMap(({ x, lines: own }) => own.map((line) => [x + line.x, x + line.x + line.width] as const)), left = Math.min(...lines.map(([from]) => from)), right = Math.max(...lines.map(([, to]) => to));
  const { insetLeft = 0, insetRight = 0, insetTop = 0, insetBottom = 0 } = body, wide = lines.length ? right - left : 0;
  return { width: (wide + insetLeft + insetRight + (wide && ROOM)) / scale, height: ((layout?.block.height ?? 0) + insetTop + insetBottom) / scale };
}
