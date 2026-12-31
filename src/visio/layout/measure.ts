// How large texts are, for formulas that make a block as large as what is written in it: the labels of connectors have them.
import { layoutBlock, type BlockParagraph } from '../../core/text/layout/block.ts';
import { measureParagraph } from '../../core/text/layout/paragraph.ts';
import type { LayoutParagraph } from '../../core/text/layout.ts';
import { settingOf } from '../../core/text/layout/setting.ts';
import { EMPTY_TEXT } from '../../core/text/text.ts';
import type { Section } from '../model.ts';
import { provisionalReads, type Measure, type SheetView } from '../resolve/sheets.ts';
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
type Measurements = { width: number | undefined; size: Size }[];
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

// One measuring function per environment, so pageSheets can reuse the
// formulas and dependencies of the drawing between consecutive edits.
const measures = new WeakMap<VisioEnvironment, Measure>();
export function measuring(environment: VisioEnvironment): Measure {
  const known = measures.get(environment);
  if (known) return known;
  // During a single calculation many cells ask about the same text. This
  // cache is per view, so it also covers dynamic fields. The cache below
  // crosses edits only for text known to be unchanged.
  const seen = new WeakMap<SheetView, Measurements>();
  // Width and height are commonly computed in succession. Keep the
  // analysed paragraphs for just that shape, not the entire drawing.
  let last: { all: Measurements; label: Label } | undefined;
  const read: Measure = (view, width) => {
    const all = seen.get(view) ?? [], found = all.find((entry) => entry.width === width);
    if (found) return found.size;
    const before = provisionalReads(), { scale } = sizeOf(view.page.common.drawing, view.page.contents);
    const key = sameAs(view, width, scale, environment);
    let size = key && sizes.get(view.id, key);
    if (!size) {
      const across = width === undefined ? WIDEST : Math.max(1, width * scale);
      const label = last?.all === all ? last.label : prepare(view, across, environment);
      size = measure(label, width, across, scale, environment);
      if (before !== provisionalReads()) return size;
      if (label.reusable) last = { all, label };
      if (key) sizes.set(view.id, key, size);
    }
    if (!all.length) seen.set(view, all);
    if (all.length === 4) all.pop();
    all.unshift({ width, size });
    return size;
  };
  measures.set(environment, read);
  return read;
}

interface Label {
  readonly paragraphs: readonly BlockParagraph[];
  readonly horizontal: number;
  readonly vertical: number;
  readonly turned: boolean;
  readonly reusable: boolean;
}

function prepare(view: SheetView, across: number, environment: VisioEnvironment): Label {
  const paint = environmentFor(view.page.common.drawing, environment);
  const { insetLeft = 0, insetRight = 0, insetTop = 0, insetBottom = 0, direction } = textBody(view);
  const text = resolvedText(view, view.text ?? EMPTY_TEXT, (field) => fieldText(view, field));
  const horizontal = insetLeft + insetRight, vertical = insetTop + insetBottom, turned = !!direction;
  const width = Math.max(0, across - horizontal), other = Math.max(0, -vertical);
  const box = { x: 0, y: 0, width: turned ? other : width, height: turned ? width : other };
  const paragraphs = paint.paragraphs!(text, { drawing: { type: 'shape', id: view.id }, defaults: {}, box, width });
  // An equation can change its own layout to fit the requested width.
  const reusable = !paint.equations || !paragraphs.some(({ paragraph }) => paragraph.inlines.some((inline) => 'embed' in inline));
  return { paragraphs, horizontal, vertical, turned, reusable };
}

// The formulas measure along and across the lines, including the left
// and right margins in the width even when the block is turned.
function measure({ paragraphs, horizontal, vertical, turned }: Label, width: number | undefined, across: number, scale: number, environment: VisioEnvironment): Size {
  const { fonts } = environment, room = Math.max(1, across - horizontal);
  // Measure before alignment. The paragraph mark advances by one space.
  const full = ({ mark }: LayoutParagraph, advance: number): number => {
    if (!advance) return 0;
    const { font, options } = settingOf(mark);
    return advance + fonts.width(' ', font, options) * (mark.scale ?? 1) + (mark.spacing ?? 0) + ROOM;
  };
  let wide = 0, tall = 0;
  if (paragraphs.length === 1) {
    const { paragraph } = paragraphs[0]!;
    const size = measureParagraph(paragraph, { fonts, width: room, ...(turned && { vertical: 'eastAsian' as const }) });
    tall = size.height;
    wide = full(paragraph, size.width);
  } else {
    const block = layoutBlock(paragraphs, { fonts, ...(turned ? { width: 1, height: room, direction: 'eastAsian' as const } : { width: room }) });
    tall = turned ? block.width : block.height;
    for (const { layout } of block.parts) wide = Math.max(wide, full(layout.paragraph, layout.width));
  }
  const total = wide + horizontal;
  return { width: (width === undefined ? total : Math.min(across, total)) / scale, height: (tall + vertical + (tall && ROOM)) / scale };
}
