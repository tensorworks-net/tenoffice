// How sheets are shown in the window: a map in the settings of the application, with an entry for each sheet.
import type { OdfFile } from '../../core/odf/package.ts';
import { configItem, readView, viewEntry, type SettingValue } from '../../core/odf/settings.ts';
import { number, round } from '../../core/odf/values.ts';
import { elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { pixels, fromPixels } from '../../core/units.ts';
import { MAX_COLUMNS, MAX_ROWS } from '../grid.ts';
import type { Sheet, SheetView, Workbook } from '../model.ts';
import { cellName, parseCell } from '../refs.ts';

const NONE = 0, SPLIT = 1, FROZEN = 2;     // modes of a pane

type Settings = ReadonlyMap<string, SettingValue>;

function readTables(file: OdfFile): Map<string, Settings> {
  const result = new Map<string, Settings>();
  for (const map of elements(viewEntry(file), 'config:config-item-map-named')) {
    if (map.attributes['config:name'] !== 'Tables') continue;
    for (const entry of elements(map, 'config:config-item-map-entry')) {
      result.set(entry.attributes['config:name'] ?? '', new Map([...elements(entry, 'config:config-item')].map((item) => {
        const text = textContent(item), type = item.attributes['config:type'];
        return [item.attributes['config:name'] ?? '', type === 'boolean' ? text === 'true' : type === 'string' ? text : number(text) ?? 0];
      })));
    }
  }
  return result;
}

export interface Views {
  readonly active?: string;                // name of the sheet
  readonly of: (sheet: string) => SheetView;
}

export function readViews(file: OdfFile): Views {
  const document = readView(file), tables = readTables(file), active = document.get('ActiveTable');
  return {
    ...(typeof active === 'string' && { active }),
    of: (sheet) => {
      const table: Settings = tables.get(sheet) ?? new Map<string, SettingValue>(), value = (name: string): number => Number(table.get(name) ?? 0) || 0;
      const off = (name: string): boolean => (table.get(name) ?? document.get(name)) === false;
      const x = value('HorizontalSplitPosition'), y = value('VerticalSplitPosition'), across = value('HorizontalSplitMode'), down = value('VerticalSplitMode');
      const zoom = (value(document.get('ShowPageBreakPreview') === true ? 'PageViewZoomValue' : 'ZoomValue') || Number(document.get('ZoomValue')) || 100) / 100, active = [value('CursorPositionY'), value('CursorPositionX')] as const;
      const frozenRows = down === FROZEN ? Math.min(y, MAX_ROWS - 1) : 0, frozenColumns = across === FROZEN ? Math.min(x, MAX_COLUMNS - 1) : 0;
      const split = { ...(across === SPLIT && x > 0 && { x: round(pixels(x), 2) }), ...(down === SPLIT && y > 0 && { y: round(pixels(y), 2) }) }, isSplit = 'x' in split || 'y' in split, isDivided = isSplit || frozenRows > 0 || frozenColumns > 0;
      const first = cellName(clampRow(value('PositionTop')), clampColumn(value('PositionLeft')));
      const second = cellName(clampRow(value(down ? 'PositionBottom' : 'PositionTop')), clampColumn(value(across ? 'PositionRight' : 'PositionLeft')));
      // Without panes it is the lower left one whose position counts
      const topLeft = isDivided ? first : cellName(clampRow(value('PositionBottom')), clampColumn(value('PositionLeft')));
      return {
        ...(document.get('ShowPageBreakPreview') === true && { mode: 'pageBreaks' }), ...(off('ShowGrid') && { gridLines: false }), ...(off('HasColumnRowHeaders') && { headings: false }), ...(off('ShowZeroValues') && { zeros: false }),
        ...((table.get('ShowFormulas') ?? document.get('ShowFormulas')) === true && { formulas: true }), ...(zoom !== 1 && zoom > 0 && { zoom }), ...(frozenRows > 0 && { frozenRows }), ...(frozenColumns > 0 && { frozenColumns }),
        ...(isSplit && { split }), ...(topLeft !== 'A1' && { topLeft }), ...(isDivided && second !== 'A1' && second !== cellName(frozenRows, frozenColumns) && { paneTopLeft: second }), ...((active[0] > 0 || active[1] > 0) && { active: cellName(clampRow(active[0]), clampColumn(active[1])) }),
      };
    },
  };
}
const clampRow = (row: number): number => Math.min(Math.max(Math.trunc(row), 0), MAX_ROWS - 1);
const clampColumn = (column: number): number => Math.min(Math.max(Math.trunc(column), 0), MAX_COLUMNS - 1);

const item = (name: string, value: SettingValue, type?: string): XmlElement => {
  const element = configItem(name, value);
  return type ? { ...element, attributes: { ...element.attributes, 'config:type': type } } : element;
};

// The sets of settings that are about the view.
export function writeViews({ sheets, activeSheet = 0 }: Pick<Workbook, 'sheets' | 'activeSheet'>): XmlElement[] {
  // Page breaks are shown in all of the sheets or in none.
  const active = sheets[activeSheet] ?? sheets[0], shown = active?.view ?? {}, hasBreaks = shown.mode === 'pageBreaks';
  const entry = ({ name, view = {} }: Sheet): XmlElement => {
    const { row = 0, column = 0 } = parseCell(view.active ?? 'A1') ?? {}, first = parseCell(view.topLeft ?? 'A1') ?? { row: 0, column: 0 }, { frozenRows = 0, frozenColumns = 0, split } = view;
    const across = frozenColumns ? FROZEN : split?.x ? SPLIT : NONE, down = frozenRows ? FROZEN : split?.y ? SPLIT : NONE, second = parseCell(view.paneTopLeft ?? cellName(frozenRows, frozenColumns)) ?? first;
    const zoom = Math.round((view.zoom ?? 1) * 100);
    return xml('config:config-item-map-entry', { 'config:name': name },
      item('CursorPositionX', column), item('CursorPositionY', row), item('ActiveSplitRange', across && down ? 3 : across ? 3 : 2, 'short'),
      item('HorizontalSplitMode', across, 'short'), item('VerticalSplitMode', down, 'short'),
      item('HorizontalSplitPosition', frozenColumns || Math.round(fromPixels(split?.x ?? 0))), item('VerticalSplitPosition', frozenRows || Math.round(fromPixels(split?.y ?? 0))),
      item('PositionLeft', first.column), item('PositionRight', across ? second.column : 0), item('PositionTop', down ? first.row : 0), item('PositionBottom', down ? second.row : first.row),
      item('ZoomType', 0, 'short'), item('ZoomValue', zoom), item('PageViewZoomValue', hasBreaks ? zoom : 60), item('ShowGrid', view.gridLines !== false),
      item('HasColumnRowHeaders', view.headings !== false), item('ShowZeroValues', view.zeros !== false), item('ShowFormulas', view.formulas === true));
  };
  return [xml('config:config-item-map-indexed', { 'config:name': 'Views' }, xml('config:config-item-map-entry', null,
    item('ViewId', 'view1'), xml('config:config-item-map-named', { 'config:name': 'Tables' }, sheets.map(entry)), item('ActiveTable', active?.name ?? ''),
    item('ShowPageBreakPreview', hasBreaks), item('ShowZeroValues', shown.zeros !== false), item('ShowGrid', shown.gridLines !== false), item('HasColumnRowHeaders', shown.headings !== false)))];
}
