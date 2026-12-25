// What a sheet has beside its cells: Excel's own elements (the namespace x:, here called xvml:), all of them about rows and
// columns in R1C1 notation and most of them with their value as text.
import { entryOf } from '../../core/entries.ts';
import { child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { POINTS_PER_INCH } from '../../core/units.ts';
import { fromR1C1, toR1C1 } from '../formula/rewrite.ts';
import { formatOfCss } from '../html/look.ts';
import { internFormat } from '../format.ts';
import { MAX_COLUMNS, MAX_ROWS, type CellRange } from '../grid.ts';
import type {
  AutoFilter, CellFormat, ConditionalFormat, FilterColumn, PageSetup, Sheet, SheetView, Validation,
} from '../model.ts';
import { bounds, cellName, parseCell, parseRanges } from '../refs.ts';
import { readFormula, writeFormula } from '../xlsx/formula.ts';
import { toInches } from '../xlsx/page.ts';
import { isTrue } from './styles.ts';
import { ALLOWED, COMPARISONS, ERROR_STYLES, FILTERS, turned, VALIDATIONS } from './tables.ts';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
const START = { row: 0, column: 0 };

export const rangesOfR1C1 = (text: string, origin = START): string =>
  text
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((area) => fromR1C1(area, origin).replaceAll('$', ''))
    .join(' ');
export const r1c1OfRanges = (ranges: string, separator = ','): string => parseRanges(ranges).map(nameOf).join(separator);
function nameOf({ top, left, bottom, right }: CellRange): string {
  const lines = (letter: string, from: number, to: number): string =>
    `${letter}${from + 1}${to === from ? '' : `:${letter}${to + 1}`}`;
  if (left === 0 && right === MAX_COLUMNS - 1) return lines('R', top, bottom);
  if (top === 0 && bottom === MAX_ROWS - 1) return lines('C', left, right);
  return `R${top + 1}C${left + 1}${bottom === top && right === left ? '' : `:R${bottom + 1}C${right + 1}`}`;
}
const originOf = (ranges: string): { row: number; column: number } => {
  const range = bounds(parseRanges(ranges).slice(0, 1));
  return range ? { row: range.top, column: range.left } : START;
};

const textOf = (parent: XmlElement | undefined, ...path: string[]): string | undefined => {
  const found = child(parent, ...path.map((name) => `xvml:${name}`));
  return found && textContent(found).trim();
};
const numberOf = (parent: XmlElement | undefined, ...path: string[]): number | undefined => {
  const text = textOf(parent, ...path),
    number = Number(text);
  return text && Number.isFinite(number) ? number : undefined;
};
// An element with nothing in it says yes.
const has = (parent: XmlElement | undefined, ...path: string[]): boolean => {
  const text = textOf(parent, ...path);
  return text !== undefined && (text === '' || isTrue(text) === true);
};
const own = (element: XmlElement | undefined, name: string): string | undefined =>
  element?.attributes[`xvml:${name}`] ?? entryOf(element?.attributes, name);
const element = (name: string, content?: string | number): XmlElement =>
  content === undefined ? xml(`xvml:${name}`) : xml(`xvml:${name}`, null, String(content));
const isSet = (is: unknown, name: string): XmlElement | false => (is ? element(name) : false);

// ---- what one sees ----

const TWIPS = 20;

export function readView(options: XmlElement | undefined): {
  readonly view: SheetView;
  readonly state?: 'hidden' | 'veryHidden';
  readonly tabColor?: Sheet['tabColor'];
} {
  const view: Mutable<SheetView> = {},
    visible = textOf(options, 'Visible'),
    tab = numberOf(options, 'TabColorIndex'),
    zoom = numberOf(options, 'Zoom');
  if (has(options, 'DoNotDisplayGridlines')) view.gridLines = false;
  if (has(options, 'DoNotDisplayHeadings')) view.headings = false;
  if (has(options, 'DoNotDisplayZeros')) view.zeros = false;
  if (has(options, 'DisplayFormulas')) view.formulas = true;
  if (has(options, 'DisplayRightToLeft')) view.rtl = true;
  if (has(options, 'ShowPageBreakZoom')) view.mode = 'pageBreaks';
  if (zoom && zoom !== 100) view.zoom = zoom / 100;
  if (has(options, 'Selected')) view.selected = true;
  const across = numberOf(options, 'SplitVertical') ?? 0,
    down = numberOf(options, 'SplitHorizontal') ?? 0,
    top = numberOf(options, 'TopRowVisible') ?? 0,
    left = numberOf(options, 'LeftColumnVisible') ?? 0;
  if (top || left) view.topLeft = cellName(top, left);
  if (across || down) {
    if (has(options, 'FreezePanes')) {
      if (down) view.frozenRows = down;
      if (across) view.frozenColumns = across;
    } else view.split = { ...(across && { x: across / TWIPS }), ...(down && { y: down / TWIPS }) };
    const row = numberOf(options, 'TopRowBottomPane') ?? 0,
      column = numberOf(options, 'LeftColumnRightPane') ?? 0;
    const isUsual = view.split ? !row && !column : row === (down && top + down) && column === (across && left + across); // right beside the frozen part
    if (!isUsual) view.paneTopLeft = cellName(row, column);
  }
  // The pane one works in; the only one there is has the number 3
  const active = textOf(options, 'ActivePane') ?? '3',
    panes = [...elements(child(options, 'xvml:Panes'), 'xvml:Pane')],
    pane = panes.find((one) => textOf(one, 'Number') === active) ?? panes[0];
  const row = numberOf(pane, 'ActiveRow'),
    column = numberOf(pane, 'ActiveCol'),
    selection = textOf(pane, 'RangeSelection');
  if (row || column) view.active = cellName(row ?? 0, column ?? 0);
  if (selection) view.selection = rangesOfR1C1(selection);
  return {
    view,
    ...(visible === 'SheetHidden' && { state: 'hidden' }),
    ...(visible === 'SheetVeryHidden' && { state: 'veryHidden' }),
    ...(tab && { tabColor: { indexed: tab } }),
  };
}

export function writeOptions({ view = {}, state, page, protection, tabColor }: Sheet, isActive: boolean): XmlElement {
  const { frozenRows = 0, frozenColumns = 0, split, zoom, topLeft, paneTopLeft } = view,
    isFrozen = frozenRows > 0 || frozenColumns > 0,
    across = isFrozen ? frozenColumns : Math.round((split?.x ?? 0) * TWIPS),
    down = isFrozen ? frozenRows : Math.round((split?.y ?? 0) * TWIPS);
  const first = parseCell(topLeft ?? 'A1'),
    other =
      parseCell(paneTopLeft ?? '') ??
      (isFrozen ? { row: (first?.row ?? 0) + frozenRows, column: (first?.column ?? 0) + frozenColumns } : START),
    active = parseCell(view.active ?? ''),
    pane = down ? (across ? 0 : 2) : across ? 1 : 3;
  return xml(
    'xvml:WorksheetOptions', null,
    page && writePageSetup(page),
    page?.fitWidth !== undefined || page?.fitHeight !== undefined ? element('FitToPage') : undefined,
    state && state !== 'visible' && element('Visible', state === 'hidden' ? 'SheetHidden' : 'SheetVeryHidden'),
    page && writePrint(page),
    tabColor && 'indexed' in tabColor && element('TabColorIndex', tabColor.indexed),
    view.mode === 'pageBreaks' && element('ShowPageBreakZoom'),
    zoom !== undefined && zoom !== 1 && element('Zoom', Math.round(zoom * 100)),
    isSet(isActive || view.selected, 'Selected'),
    isSet(view.gridLines === false, 'DoNotDisplayGridlines'),
    isSet(view.headings === false, 'DoNotDisplayHeadings'),
    isSet(view.zeros === false, 'DoNotDisplayZeros'),
    isSet(view.formulas, 'DisplayFormulas'),
    isSet(view.rtl, 'DisplayRightToLeft'),
    !!first?.row && element('TopRowVisible', first.row),
    !!first?.column && element('LeftColumnVisible', first.column),
    isFrozen && [element('FreezePanes'), element('FrozenNoSplit')],
    down > 0 && [element('SplitHorizontal', down), element('TopRowBottomPane', other.row)],
    across > 0 && [element('SplitVertical', across), element('LeftColumnRightPane', other.column)],
    pane !== 3 && element('ActivePane', pane),
    xml(
      'xvml:Panes', null,
      xml(
        'xvml:Pane', null,
        element('Number', pane),
        !!active?.row && element('ActiveRow', active.row),
        !!active?.column && element('ActiveCol', active.column),
        view.selection !== undefined && element('RangeSelection', r1c1OfRanges(view.selection)),
      ),
    ),
    element('ProtectObjects', protection && !protection.allowed.includes('objects') ? 'True' : 'False'),
    element('ProtectScenarios', protection && !protection.allowed.includes('scenarios') ? 'True' : 'False'),
    protection &&
      Object.entries(ALLOWED).flatMap(([name, action]) => (protection.allowed.includes(action) ? [element(name)] : [])),
    protection &&
      !protection.allowed.includes('selectLockedCells') &&
      element('EnableSelection', protection.allowed.includes('selectUnlockedCells') ? 'UnlockedCells' : 'NoSelection'),
  );
}

export function readProtection(options: XmlElement | undefined, isProtected: boolean | undefined): Sheet['protection'] {
  if (!isProtected) return undefined;
  const selection = textOf(options, 'EnableSelection');
  return {
    allowed: [
      ...(has(options, 'ProtectObjects') ? [] : ['objects']),
      ...(has(options, 'ProtectScenarios') ? [] : ['scenarios']),
      ...Object.entries(ALLOWED).flatMap(([name, action]) => (has(options, name) ? [action] : [])),
      ...(selection === undefined ? ['selectLockedCells'] : []),
      ...(selection === 'NoSelection' ? [] : ['selectUnlockedCells']),
    ],
  };
}

// ---- pages ----

const COMMENTS = { SheetEnd: 'atEnd', InPlace: 'asDisplayed' } as const,
  ERRORS = { Blank: 'blank', Dash: 'dash', NA: 'NA' } as const;
const COMMENT_NAMES = turned(COMMENTS), ERROR_NAMES = turned(ERRORS);
const inches = (text: string | undefined, usual: number): number => {
  const number = Number(text);
  return (text !== undefined && Number.isFinite(number) ? number : usual) * POINTS_PER_INCH;
};

export function readPage(sheet: XmlElement, options: XmlElement | undefined): PageSetup | undefined {
  const setup = child(options, 'xvml:PageSetup'),
    layout = child(setup, 'xvml:Layout'),
    margins = child(setup, 'xvml:PageMargins'),
    header = child(setup, 'xvml:Header'),
    footer = child(setup, 'xvml:Footer');
  const print = child(options, 'xvml:Print'),
    page: Mutable<PageSetup> = {},
    paper = numberOf(print, 'PaperSizeIndex'),
    scale = numberOf(print, 'Scale'),
    first = Number(own(layout, 'StartPageNumber'));
  if (paper) page.paper = paper;
  if (own(layout, 'Orientation') === 'Landscape') page.landscape = true;
  if (scale && scale !== 100) page.scale = scale / 100;
  if (has(options, 'FitToPage')) {
    page.fitWidth = numberOf(print, 'FitWidth') ?? 1;
    page.fitHeight = numberOf(print, 'FitHeight') ?? 1;
  }
  if (margins || own(header, 'Margin') !== undefined || own(footer, 'Margin') !== undefined) {
    page.margins = {
      left: inches(own(margins, 'Left'), 0.75),
      right: inches(own(margins, 'Right'), 0.75),
      top: inches(own(margins, 'Top'), 1),
      bottom: inches(own(margins, 'Bottom'), 1),
      header: inches(own(header, 'Margin'), 0.5),
      footer: inches(own(footer, 'Margin'), 0.5),
    };
  }
  const oddHeader = own(header, 'Data'),
    oddFooter = own(footer, 'Data'),
    comments = textOf(print, 'CommentsLayout'),
    errors = textOf(print, 'PrintErrors'),
    dpi = numberOf(print, 'HorizontalResolution'),
    copies = numberOf(print, 'NumberofCopies');
  if (oddHeader || oddFooter) page.headerFooter = { ...(oddHeader && { oddHeader }), ...(oddFooter && { oddFooter }) };
  if (has(print, 'Gridlines')) page.gridLines = true;
  if (has(print, 'RowColHeadings')) page.headings = true;
  if (isTrue(own(layout, 'CenterHorizontal'))) page.centerHorizontally = true;
  if (isTrue(own(layout, 'CenterVertical'))) page.centerVertically = true;
  if (has(print, 'LeftToRight')) page.order = 'overThenDown';
  if (has(print, 'BlackAndWhite')) page.blackAndWhite = true;
  if (has(print, 'DraftQuality')) page.draft = true;
  if (comments && Object.hasOwn(COMMENTS, comments)) page.comments = COMMENTS[comments as keyof typeof COMMENTS];
  if (errors && Object.hasOwn(ERRORS, errors)) page.errors = ERRORS[errors as keyof typeof ERRORS];
  if (first) page.firstPage = first;
  if (dpi && dpi > 0) page.dpi = dpi;
  if (copies && copies > 1) page.copies = copies;
  const breaks = child(sheet, 'xvml:PageBreaks'),
    at = (list: string, item: string, name: string): number[] =>
      [...elements(child(breaks, `xvml:${list}`), `xvml:${item}`)].flatMap((one) => numberOf(one, name) ?? []);
  const rowBreaks = at('RowBreaks', 'RowBreak', 'Row'), columnBreaks = at('ColBreaks', 'ColBreak', 'Column');
  if (rowBreaks.length) page.rowBreaks = rowBreaks;
  if (columnBreaks.length) page.columnBreaks = columnBreaks;
  return Object.keys(page).length ? page : undefined;
}

function writePageSetup({
  landscape, centerHorizontally, centerVertically, firstPage, margins,
  headerFooter = {},
}: PageSetup): XmlElement {
  const layout = {
    'xvml:Orientation': landscape ? 'Landscape' : undefined,
    'xvml:CenterHorizontal': centerHorizontally || undefined,
    'xvml:CenterVertical': centerVertically || undefined,
    'xvml:StartPageNumber': firstPage,
  };
  return xml(
    'xvml:PageSetup', null,
    Object.values(layout).some((value) => value !== undefined) && xml('xvml:Layout', layout),
    (margins || headerFooter.oddHeader) &&
      xml('xvml:Header', { 'xvml:Margin': margins && toInches(margins.header), 'xvml:Data': headerFooter.oddHeader }),
    (margins || headerFooter.oddFooter) &&
      xml('xvml:Footer', { 'xvml:Margin': margins && toInches(margins.footer), 'xvml:Data': headerFooter.oddFooter }),
    margins &&
      xml('xvml:PageMargins', {
        'xvml:Bottom': toInches(margins.bottom),
        'xvml:Left': toInches(margins.left),
        'xvml:Right': toInches(margins.right),
        'xvml:Top': toInches(margins.top),
      }),
  );
}

const writePrint = (page: PageSetup): XmlElement =>
  xml(
    'xvml:Print', null,
    page.fitWidth !== undefined && element('FitWidth', page.fitWidth),
    page.fitHeight !== undefined && element('FitHeight', page.fitHeight),
    isSet(page.order === 'overThenDown', 'LeftToRight'),
    isSet(page.blackAndWhite, 'BlackAndWhite'),
    isSet(page.draft, 'DraftQuality'),
    page.comments && COMMENT_NAMES.has(page.comments) && element('CommentsLayout', COMMENT_NAMES.get(page.comments)),
    page.errors && ERROR_NAMES.has(page.errors) && element('PrintErrors', ERROR_NAMES.get(page.errors)),
    element('ValidPrinterInfo'),
    page.paper !== undefined && element('PaperSizeIndex', page.paper),
    page.scale !== undefined && element('Scale', Math.round(page.scale * 100)),
    page.dpi !== undefined && element('HorizontalResolution', page.dpi),
    isSet(page.gridLines, 'Gridlines'),
    isSet(page.headings, 'RowColHeadings'),
    page.copies !== undefined && element('NumberofCopies', page.copies),
  );

export function writeBreaks({ rowBreaks = [], columnBreaks = [] }: PageSetup = {}): XmlElement | undefined {
  if (!rowBreaks.length && !columnBreaks.length) return undefined;
  return xml(
    'xvml:PageBreaks', null,
    columnBreaks.length > 0 &&
      xml(
        'xvml:ColBreaks', null,
        columnBreaks.map((at) => xml('xvml:ColBreak', null, element('Column', at))),
      ),
    rowBreaks.length > 0 &&
      xml(
        'xvml:RowBreaks', null,
        rowBreaks.map((at) => xml('xvml:RowBreak', null, element('Row', at))),
      ),
  );
}

// ---- conditions ----

const formulaIn = (text: string, ranges: string): string => readFormula(fromR1C1(text.replace(/^=/, ''), originOf(ranges)));
const formulaOut = (formula: string, ranges: string): string => toR1C1(writeFormula(formula), originOf(ranges));
const COMPARISON_NAMES = turned(COMPARISONS),
  FILTER_NAMES = turned(FILTERS),
  VALIDATION_NAMES = turned(VALIDATIONS),
  ERROR_STYLE_NAMES = turned(ERROR_STYLES);

export function readConditions(sheet: XmlElement): ConditionalFormat[] {
  const result: ConditionalFormat[] = [];
  for (const group of elements(sheet, 'xvml:ConditionalFormatting')) {
    const ranges = rangesOfR1C1(textOf(group, 'Range') ?? '');
    for (const condition of elements(group, 'xvml:Condition')) {
      const operator = entryOf(COMPARISONS, textOf(condition, 'Qualifier') ?? ''),
        formulas = ['Value1', 'Value2'].flatMap((name) => {
          const text = textOf(condition, name);
          return text ? [formulaIn(text, ranges)] : [];
        });
      const format = formatOfCss(own(child(condition, 'xvml:Format'), 'Style') ?? '');
      if (ranges)
        result.push({
          ranges,
          priority: result.length + 1,
          stop: true,
          ...(Object.keys(format).length && { format: internFormat(format) }),
          rule: operator ? { type: 'cell', operator, formulas } : { type: 'formula', formulas },
        });
    }
  }
  return result;
}

// Three rules for each range are all there is, about values or formulas. What Excel 2007 brought beyond is left out.
export function writeConditions({ conditions = [] }: Sheet, css: (format: CellFormat) => string): XmlElement[] {
  const groups = new Map<string, ConditionalFormat[]>();
  for (const condition of [...conditions].sort((a, b) => a.priority - b.priority)) {
    const { rule, ranges } = condition;
    if ('formulas' in rule && rule.formulas?.length) groups.set(ranges, [...(groups.get(ranges) ?? []), condition]);
  }
  return [...groups].map(([ranges, list]) =>
    xml(
      'xvml:ConditionalFormatting', null,
      element('Range', r1c1OfRanges(ranges)),
      list.slice(0, 3).map(({ rule, format }) => {
        const [first, second] = 'formulas' in rule ? (rule.formulas ?? []) : [];
        return xml(
          'xvml:Condition', null,
          rule.type === 'cell' && element('Qualifier', COMPARISON_NAMES.get(rule.operator)),
          first !== undefined && element('Value1', formulaOut(first, ranges)),
          second !== undefined && element('Value2', formulaOut(second, ranges)),
          format && xml('xvml:Format', { 'xvml:Style': css(format) }),
        );
      }),
    ),
  );
}

// ---- validations ----

export function readValidations(sheet: XmlElement): Validation[] {
  return [...elements(sheet, 'xvml:DataValidation')].flatMap((rule): Validation[] => {
    const ranges = rangesOfR1C1(textOf(rule, 'Range') ?? ''),
      type = VALIDATIONS[(textOf(rule, 'Type') ?? 'Any') as keyof typeof VALIDATIONS] ?? 'any',
      operator = entryOf(COMPARISONS, textOf(rule, 'Qualifier') ?? '');
    const formulas = ['Value', 'Min', 'Max'].flatMap((name) => {
        const text = textOf(rule, name);
        return text ? [formulaIn(text, ranges)] : [];
      }),
      style = ERROR_STYLES[textOf(rule, 'ErrorStyle') as keyof typeof ERROR_STYLES];
    const message = textOf(rule, 'ErrorMessage'),
      title = textOf(rule, 'ErrorTitle'),
      prompt = textOf(rule, 'InputMessage'),
      heading = textOf(rule, 'InputTitle'),
      hidesError = has(rule, 'ErrorHide'),
      hidesPrompt = has(rule, 'InputHide');
    if (!ranges) return [];
    return [
      {
        ranges, type,
        ...(operator && operator !== 'between' && { operator }),
        formulas,
        ...(has(rule, 'UseBlank') ? {} : { allowBlank: true }),
        ...(has(rule, 'ComboHide') && { dropdown: false }),
        error: {
          ...(style && style !== 'stop' && { style }),
          ...(title && { title }),
          ...(message && { message }),
          ...(!hidesError && { show: true }),
        },
        ...((prompt || heading || !hidesPrompt) && {
          prompt: { ...(heading && { title: heading }), ...(prompt && { message: prompt }), ...(!hidesPrompt && { show: true }) },
        }),
      },
    ];
  });
}

export const writeValidations = ({ validations = [] }: Sheet): XmlElement[] =>
  validations.map(({ ranges, type, operator, formulas, allowBlank, dropdown, error, prompt }) => {
    const [first, second] = formulas.map((formula) => formulaOut(formula, ranges)),
      isRange = second !== undefined;
    return xml(
      'xvml:DataValidation', null,
      element('Range', r1c1OfRanges(ranges)),
      type !== 'any' && element('Type', VALIDATION_NAMES.get(type)),
      operator && operator !== 'between' && element('Qualifier', COMPARISON_NAMES.get(operator)),
      isSet(!allowBlank, 'UseBlank'),
      isSet(dropdown === false, 'ComboHide'),
      first !== undefined && element(isRange ? 'Min' : 'Value', first),
      isRange && element('Max', second),
      isSet(!prompt?.show, 'InputHide'),
      !!prompt?.title && element('InputTitle', prompt.title),
      !!prompt?.message && element('InputMessage', prompt.message),
      isSet(!error?.show, 'ErrorHide'),
      error?.style && error.style !== 'stop' && element('ErrorStyle', ERROR_STYLE_NAMES.get(error.style)),
      !!error?.message && element('ErrorMessage', error.message),
      !!error?.title && element('ErrorTitle', error.title),
    );
  });

// ---- filters ----

export function readFilter(sheet: XmlElement): AutoFilter | undefined {
  const filter = child(sheet, 'xvml:AutoFilter'), range = own(filter, 'Range');
  if (!range) return undefined;
  const columns: Record<number, FilterColumn> = {};
  let at = 0;
  for (const column of elements(filter, 'xvml:AutoFilterColumn')) {
    at = Number(own(column, 'Index') ?? at + 1) || at + 1;
    const read = readColumn(column), hidden = isTrue(own(column, 'Hidden'));
    if (read || hidden) columns[at - 1] = { ...(read ?? { type: 'none' }), ...(hidden && { hiddenButton: true }) };
  }
  return { range: rangesOfR1C1(range), ...(Object.keys(columns).length && { columns }) };
}

function readColumn(column: XmlElement): FilterColumn | undefined {
  const type = own(column, 'Type') ?? 'All', count = Number(own(column, 'Value')) || 10;
  if (type === 'Blanks') return { type: 'values', values: [], blanks: true };
  if (type === 'NonBlanks') return { type: 'custom', conditions: [{ operator: 'notEqual', value: ' ' }] };
  if (/^(?:Top|Bottom)/.test(type))
    return {
      type: 'top', count,
      ...(type.startsWith('Bottom') && { bottom: true }),
      ...(type.endsWith('Percent') && { percent: true }),
    };
  const and = child(column, 'xvml:AutoFilterAnd'), group = and ?? child(column, 'xvml:AutoFilterOr') ?? column;
  const conditions = [...elements(group, 'xvml:AutoFilterCondition')].flatMap((condition) => {
    const operator = entryOf(FILTERS, own(condition, 'Operator') ?? 'Equals');
    return operator ? [{ operator, value: own(condition, 'Value') ?? '' }] : [];
  });
  return type === 'Custom' && conditions.length ? { type: 'custom', ...(and && { and: true }), conditions } : undefined;
}

export function writeFilter({ filter }: Sheet): XmlElement | undefined {
  if (!filter) return undefined;
  const columns = Object.entries(filter.columns ?? {}).map(([at, column]) => {
    const { hiddenButton } = column,
      attributes: Record<string, string | number | undefined> = {
        'xvml:Index': Number(at) + 1,
        'xvml:Hidden': hiddenButton ? '1' : undefined,
      };
    const conditions =
      column.type === 'custom'
        ? column.conditions
        : column.type === 'values' &&
            !column.dates?.length &&
            column.values.length &&
            column.values.length + (column.blanks ? 1 : 0) < 3
          ? [...column.values, ...(column.blanks ? [''] : [])].map((value) => ({ operator: 'equal' as const, value }))
          : undefined;
    if (column.type === 'values' && column.blanks && !column.values.length)
      return xml('xvml:AutoFilterColumn', { ...attributes, 'xvml:Type': 'Blanks' });
    if (column.type === 'top')
      return xml('xvml:AutoFilterColumn', {
        ...attributes,
        'xvml:Type': `${column.bottom ? 'Bottom' : 'Top'}${column.percent ? 'Percent' : ''}`,
        'xvml:Value': column.count,
      });
    if (!conditions) return hiddenButton ? xml('xvml:AutoFilterColumn', { ...attributes, 'xvml:Type': 'All' }) : undefined; // there is no way to say it; the rows stay hidden
    const list = conditions.map(({ operator, value }) =>
      xml('xvml:AutoFilterCondition', { 'xvml:Operator': FILTER_NAMES.get(operator), 'xvml:Value': value }),
    );
    return xml(
      'xvml:AutoFilterColumn',
      { ...attributes, 'xvml:Type': 'Custom' },
      list.length > 1
        ? xml(column.type === 'custom' && column.and ? 'xvml:AutoFilterAnd' : 'xvml:AutoFilterOr', null, list)
        : list,
    );
  });
  return xml('xvml:AutoFilter', { 'xvml:Range': r1c1OfRanges(filter.range) }, columns);
}
