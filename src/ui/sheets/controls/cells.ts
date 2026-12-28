// How cells look: letters, colors, borders, where the text stands, and numbers.
import { formatCells } from '../../../sheets/edit/formats.ts';
import { hasMerges } from '../../../sheets/edit/merges.ts';
import type { CellAlign } from '../../../sheets/model.ts';
import type { Control } from '../../kit/control.ts';
import * as base from '../../kit/icons/base.ts';
import * as icons from '../../kit/icons/sheet.ts';
import * as text from '../../kit/icons/text.ts';
import { borderAll, fill } from '../../kit/icons/table.ts';
import { PARAGRAPH_CONTROLS, TEXT_CONTROLS, type TextUi } from '../../text/controls.ts';
import type { SheetsUi } from '../ui.ts';
import { formatOptions, numberText } from '../numbers.ts';
import { act, dialog, menu, onCells } from './edits.ts';

const LEFT_OUT: ReadonlySet<string> = new Set(['smallCaps', 'allCaps']); // which cells do not have

// The keys of Word for paragraphs are others here: Ctrl+Shift+L is for filters.
const shared = [...TEXT_CONTROLS.filter(({ id }) => !LEFT_OUT.has(id)), ...PARAGRAPH_CONTROLS.map(({ keys: _, ...control }) => control as Control<TextUi>)].map((control) => ({
  ...control, look: (ui: SheetsUi) => ({ ...control.look?.(ui), ...((ui.isReadOnly || !ui.takesText) && { off: true }) }),
})) as readonly Control<SheetsUi>[];

const VERTICAL: readonly (readonly [NonNullable<CellAlign['vertical']>, string, string])[] = [['top', 'Top', icons.top], ['center', 'Middle', icons.middle], ['bottom', 'Bottom', icons.bottom]];
const verticalOf = ({ cellFormat: { align } }: SheetsUi) => align?.vertical ?? 'bottom';
const doAlign = act('Alignment'), doNumber = act('Numbers'), doFormat = act('Format');

const number = (id: string, label: string, icon: string, code: string, keys?: string): Control<SheetsUi> =>
  doNumber(id, label, icon, () => (document, selection) => formatCells(document, selection, { number: code }), { needs: 'formatCells', one: true, ...(keys && { keys, typed: true }), look: (ui) => ({ ...onCells(ui), on: ui.cellFormat.number === code }) });

export const CELLS: readonly Control<SheetsUi>[] = [
  ...shared,
  {
    id: 'cell-fill', label: 'Fill color', icon: fill, kind: 'color', group: 'Format', none: 'No fill', first: { rgb: 'FFFF00' }, words: 'background highlight', look: (ui) => {
      const { fill: now } = ui.cellFormat;
      return { ...onCells(ui), ...(now?.type === 'pattern' && now.color && !('auto' in now.color) && { value: ui.palette.css(now.color) }) };
    },
    palette: ({ palette }) => palette, pick: (ui, color) => ui.setFormat({ fill: color ? { type: 'pattern', pattern: 'solid', color } : null }),
  },
  { id: 'borders', label: 'Borders', icon: borderAll, kind: 'panel', group: 'Format', width: 244, words: 'lines grid', look: onCells, panel: async (ui, close) => (await import('./borders.ts')).borderPanel(ui, close) },
  { id: 'cell-styles', label: 'Cell styles', icon: text.styles, kind: 'panel', group: 'Format', width: 330, words: 'heading good bad total', look: onCells, panel: async (ui, close) => (await import('./styles.ts')).stylePanel(ui, close) },
  { id: 'painter', label: 'Copy the format', icon: text.painter, group: 'Format', words: 'painter brush', look: onCells, run: async (ui) => { (await import('./painter.ts')).paintFormat(ui); } },
  dialog('Format')('format-cells', 'Format cells', base.settings, async (ui) => (await import('../dialogs/format.ts')).formatDialog(ui), { keys: 'Mod+1', words: 'number alignment rotation indent' }),

  {
    id: 'vertical-align', label: 'Top, middle or bottom', icon: icons.bottom, kind: 'menu', group: 'Alignment', words: 'vertical', look: (ui) => ({ ...onCells(ui), icon: VERTICAL.find(([to]) => to === verticalOf(ui))?.[2] ?? icons.bottom }),
    entries: () => VERTICAL.map(([to]) => `vertical-${to}`),
  },
  ...VERTICAL.map(([to, label, icon]) => doAlign(`vertical-${to}`, label, icon, () => (document, selection) => formatCells(document, selection, { align: { vertical: to } }), { needs: 'formatCells', one: true, look: (ui) => ({ ...onCells(ui), on: verticalOf(ui) === to }) })),
  doAlign('wrap', 'Wrap text', icons.wrap, () => (document, selection, { cellFormat: { align } }) => formatCells(document, selection, { align: { wrap: align?.wrap ? null : true } }), { needs: 'formatCells', words: 'lines break', look: (ui) => ({ ...onCells(ui), on: ui.cellFormat.align?.wrap ?? false }) }),
  {
    id: 'merge', label: 'Merge cells', icon: icons.merge, group: 'Alignment', more: 'merge-kinds', words: 'join center', look: (ui) => ({ ...onCells(ui), on: ui.hasCells && hasMerges(ui.document, ui.cells) }),
    run: async (ui) => { const { mergeCells, unmergeCells } = await import('../../../sheets/edit/merges.ts'); ui.do((document, selection) => (hasMerges(document, selection) ? unmergeCells(document, selection) : mergeCells(document, selection, 'center'))); },
  },
  menu('Alignment')('merge-kinds', 'Ways to merge', icons.merge, ['merge-center', 'merge-across', 'merge-all', 'unmerge']),
  doAlign('merge-center', 'Merge and center', icons.merge, ({ mergeCells }) => (document, selection) => mergeCells(document, selection, 'center')),
  doAlign('merge-across', 'Merge each row', icons.merge, ({ mergeCells }) => (document, selection) => mergeCells(document, selection, 'across')),
  doAlign('merge-all', 'Merge', icons.merge, ({ mergeCells }) => (document, selection) => mergeCells(document, selection)),
  doAlign('unmerge', 'Unmerge', icons.merge, ({ unmergeCells }) => (document, selection) => unmergeCells(document, selection), { look: (ui) => (ui.hasCells && !ui.isReadOnly && hasMerges(ui.document, ui.cells) ? {} : { off: true }) }),
  doAlign('indent-more', 'Indent', text.indent, () => (document, selection, { cellFormat: { align } }) => formatCells(document, selection, { align: { indent: Math.min(15, (align?.indent ?? 0) + 1), ...((align?.horizontal ?? 'general') === 'general' && { horizontal: 'left' }) } }), { needs: 'formatCells' }),
  doAlign('indent-less', 'Indent less', text.outdent, () => (document, selection, { cellFormat: { align } }) => formatCells(document, selection, { align: { indent: (align?.indent ?? 0) > 1 ? align!.indent! - 1 : null } }), { needs: 'formatCells' }),
  {
    id: 'rotate-text', label: 'Rotate text', icon: icons.rotate, kind: 'menu', group: 'Alignment', words: 'angle vertical', look: onCells,
    entries: (ui) => ([['Level', undefined], ['Up at an angle', 45], ['Down at an angle', -45], ['Up', 90], ['Down', -90], ['One letter below the other', 'stacked']] as const).map(([label, rotation]) => ({
      label, on: ui.cellFormat.align?.rotation === rotation, one: true, run: () => ui.setFormat({ align: { rotation: rotation ?? null } }),
    })),
  },

  {
    id: 'number-format', label: 'Number format', kind: 'select', width: 112, listWidth: 260, group: 'Numbers', words: 'currency date percent', look: (ui) => ({ ...onCells(ui), value: ui.hasCells ? numberText(ui.cellFormat.number) : '' }),
    options: (ui) => formatOptions(ui), pick: (ui, label) => { const { value } = formatOptions(ui).find((one) => one.value === label) ?? {}, code = codeOf(ui, value ?? label); if (code) ui.setFormat({ number: code === 'General' ? null : code }); },
    type: (ui, code) => ui.setFormat({ number: code }),
  },
  number('currency', 'Currency', icons.currency, '"$"#,##0.00', 'Mod+Shift+4'), number('percent', 'Percent', icons.percent, '0%', 'Mod+Shift+5'), number('thousands', 'Thousands separators', icons.comma, '#,##0.00', 'Mod+Shift+1'),
  doNumber('more-decimals', 'More decimals', icons.moreDecimals, ({ changeDecimals }) => (document, selection) => changeDecimals(document, selection, 1), { needs: 'formatCells' }),
  doNumber('fewer-decimals', 'Fewer decimals', icons.fewerDecimals, ({ changeDecimals }) => (document, selection) => changeDecimals(document, selection, -1), { needs: 'formatCells' }),

  menu('Edit')('clear', 'Clear', icons.eraser, ['clear-all', 'clear-contents', 'clear-formats', 'clear-comments', 'clear-links', 'clear-validation'], { words: 'delete erase' }),
  ...([['all', 'Everything'], ['contents', 'Contents'], ['formats', 'Formats'], ['comments', 'Comments'], ['links', 'Links'], ['validations', 'Rules for what is typed']] as const).map(([what, label]) =>
    doFormat(what === 'validations' ? 'clear-validation' : `clear-${what}`, label, icons.eraser, ({ clear }) => (document, selection) => clear(document, selection, what), what === 'formats' ? { needs: 'formatCells' } : {})),
];

const codeOf = (ui: SheetsUi, label: string): string | undefined => formatOptions(ui).find(({ value }) => value === label)?.code;
