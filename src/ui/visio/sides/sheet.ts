// The ShapeSheet: all cells of the shape that is selected, or of the page if none is, with their formulas. Whatever is written in one is
// a formula, as in Visio: `Width*0.5`, `2 cm`, `"words"`. What a shape only has from its master or its style is paler.
import { entryOf } from '../../../core/entries.ts';
import { cellsOf, formulaProblem, setCell, viewAt, type CellShown } from '../../../visio/edit/index.ts';
import { unitOf } from '../../../visio/formula/units.ts';
import { h, icon, onPress, setAttribute } from '../../kit/dom.ts';
import { right } from '../../kit/icons/base.ts';
import type { ChartUi } from '../ui.ts';

const TRANSFORM = /^(PinX|PinY|Width|Height|LocPinX|LocPinY|Angle|FlipX|FlipY|ResizeMode|BeginX|BeginY|EndX|EndY)$/, LINE = /^(Line|BeginArrow|EndArrow|Rounding|CompoundType)/, FILL = /^(Fill|Shdw|ShapeShdw)/, TEXT = /^(Txt|(Left|Right|Top|Bottom)Margin|VerticalAlign|TextB|DefaultTab|TextDirection)/, LOCK = /^Lock/;
const PAGE = /^(Page|Drawing|Shdw|Print|Paper)/;
const GROUPS: readonly (readonly [string, RegExp])[] = [['Transform', TRANSFORM], ['Line', LINE], ['Fill', FILL], ['Text block', TEXT], ['Protection', LOCK], ['Page', PAGE]];
const NAMES: Readonly<Record<string, string>> = { Property: 'Shape data', Hyperlink: 'Links', User: 'User-defined cells', Connection: 'Connection points', Control: 'Controls', Actions: 'Actions', Scratch: 'Scratch', Character: 'Characters', Paragraph: 'Paragraphs', Tabs: 'Tabs', Field: 'Text fields', Layer: 'Layers', FillGradient: 'Fill gradient', LineGradient: 'Line gradient' };
const ORDER = ['Transform', 'Page', 'Geometry', 'Line', 'Fill', 'Characters', 'Paragraphs', 'Text block', 'Shape data', 'User-defined cells', 'Controls', 'Connection points', 'Links', 'Layers', 'Protection'];
const MOST = 400;                          // cells of a section that are listed

const groupOf = ({ place: { section, cell } }: CellShown): string => (section ? entryOf(NAMES, section) ?? section.replace(/^Geometry(\d+)$/, 'Geometry $1') : GROUPS.find(([, which]) => which.test(cell))?.[0] ?? 'Other');
const rank = (group: string): number => { const at = ORDER.indexOf(group.replace(/ \d+$/, '')); return at < 0 ? ORDER.length : at; };
const rounded = (value: number): string => String(Math.round(value * 1e4) / 1e4);
const UNIT_NAMES: Readonly<Record<string, string>> = { DL: 'in', DP: 'in', DT: 'pt', IN_F: 'in', F_I: 'in', PER: '%', AD: 'deg', DA: 'deg' };

// As one would write it.
export function shownText({ value, unit, formula }: CellShown): string {
  if (formula !== undefined && formula !== 'Inh') return formula;
  if (typeof value === 'string') return unit === 'COLOR' || value.startsWith('#') ? value : `"${value.replaceAll('"', '""')}"`;
  const name = unit && (entryOf(UNIT_NAMES, unit) ?? unit.toLowerCase()), size = name ? unitOf(name)?.size : undefined;
  return size ? `${rounded(value / size)} ${name}` : rounded(value);
}
const valueText = (cell: CellShown): string => { const { formula: _, ...plain } = cell; return shownText(plain); };
const nameOf = ({ place: { cell, section, row } }: CellShown): string => (section ? `${/^\d+$/.test(row ?? '') || !row ? '' : `${row}.`}${cell}${/^\d+$/.test(row ?? '') ? `[${Number(row) + (section.startsWith('Geometry') ? 0 : 1)}]` : ''}` : cell);

const opened = new Set(['Transform', 'Page', 'Geometry 1']);

export function showSheet(ui: ChartUi): void {
  ui.shell.side('sheet', 'ShapeSheet', (refreshed) => {
    const element = h('div', { class: 'to-sheet' });
    let shown: unknown, values = false;
    const show = (): void => {
      const { document, picked: [first] } = ui, path = first?.path ?? ui.path, view = viewAt(document, path), of = first?.shape ?? ui.sheet;
      if (!view || of === shown) return;
      if (element.contains(element.ownerDocument.activeElement) && element.ownerDocument.activeElement instanceof HTMLInputElement) element.ownerDocument.activeElement.blur();
      shown = of;
      const groups = Map.groupBy(cellsOf(view), groupOf), top = element.scrollTop, isValues = h('input', { type: 'checkbox' });
      isValues.checked = values;
      isValues.addEventListener('change', () => { values = isValues.checked; shown = undefined; show(); });
      element.replaceChildren(
        h('div', { class: 'to-form', style: { padding: '0 14px 8px' } }, h('div', { style: { color: 'var(--to-muted)' } }, first ? view.shape?.name ?? `Sheet.${view.id}` : 'This page'), h('label', { class: 'to-tick' }, isValues, 'Values instead of formulas')),
        ...[...groups].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, 'en', { numeric: true })).map(([group, cells]) => section(ui, path, group, cells, values)));
      element.scrollTop = top;
    };
    refreshed(show);
    show();
    return { element };
  });
}

function section(ui: ChartUi, path: readonly (string | number)[], group: string, cells: readonly CellShown[], isValues: boolean): HTMLElement {
  const place = h('div', {}), head = h('button', { type: 'button' }, icon(right, 14), group), show = (): void => {
    const isOpen = opened.has(group);
    setAttribute(head, 'aria-expanded', String(isOpen));
    place.hidden = !isOpen;
    if (isOpen && !place.firstChild) place.append(...cells.slice(0, MOST).map((cell) => row(ui, path, cell, isValues)));
  };
  onPress(head, () => { if (!opened.delete(group)) opened.add(group); show(); }, 'touch');
  show();
  return h('div', { class: 'to-stencil' }, head, place);
}

function row(ui: ChartUi, path: readonly (string | number)[], cell: CellShown, isValues: boolean): HTMLElement {
  const name = nameOf(cell), before = isValues ? valueText(cell) : shownText(cell), field = h('input', { type: 'text', value: before, 'aria-label': name, spellcheck: 'false', autocomplete: 'off', readonly: ui.isReadOnly || isValues, title: isValues ? shownText(cell) : valueText(cell) });
  field.addEventListener('input', () => { setAttribute(field, 'aria-invalid', formulaProblem(field.value.trim().replace(/^=/, '')) !== undefined ? 'true' : undefined); });
  field.addEventListener('change', () => {
    const formula = field.value.trim().replace(/^=/, '');
    if (formula === before) return;
    if (formula && formulaProblem(formula)) { ui.kit.say('This formula cannot be read'); field.value = before; setAttribute(field, 'aria-invalid', undefined); return; }
    const { place } = cell; // emptied: what is inherited again
    ui.change((document, selection) => setCell(document, selection, [...path], place.key, formula ? { formula } : null));
  });
  field.addEventListener('keydown', (event) => { event.stopPropagation(); if (event.key === 'Enter') field.blur(); else if (event.key === 'Escape') { field.value = before; field.blur(); ui.focus(); } });
  return h('label', { class: 'to-cell', 'data-own': cell.own }, h('span', {}, name), field);
}
