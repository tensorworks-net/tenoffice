// What the names in SpreadsheetML 2003 mean, for reading and for writing.
import { entryOf } from '../../core/entries.ts';
import type { CellAlign, CellBorder, Comparison } from '../model.ts';

export type Names<T> = Readonly<Record<string, T>>;

export function turned<T extends string | number>(names: Names<T>): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  for (const name in names) if (!result.has(String(entryOf(names, name)))) result.set(String(entryOf(names, name)), name);
  return result;
}

export const HORIZONTAL: Names<NonNullable<CellAlign['horizontal']>> = {
  Automatic: 'general', Left: 'left', Center: 'center', Right: 'right', Fill: 'fill', Justify: 'justify',
  CenterAcrossSelection: 'centerContinuous', Distributed: 'distributed', JustifyDistributed: 'distributed',
};
export const VERTICAL: Names<NonNullable<CellAlign['vertical']>> = {
  Automatic: 'bottom', Bottom: 'bottom', Top: 'top', Center: 'center', Justify: 'justify', Distributed: 'distributed',
  JustifyDistributed: 'distributed',
};

// By the kind of line and its weight.
export const LINES: Readonly<
  Record<string, readonly [CellBorder['style'], CellBorder['style'], CellBorder['style'], CellBorder['style']]>
> = {
  Continuous: ['hair', 'thin', 'medium', 'thick'],
  Dash: ['dashed', 'dashed', 'mediumDashed', 'mediumDashed'],
  Dot: ['dotted', 'dotted', 'dotted', 'dotted'],
  DashDot: ['dashDot', 'dashDot', 'mediumDashDot', 'mediumDashDot'],
  DashDotDot: ['dashDotDot', 'dashDotDot', 'mediumDashDotDot', 'mediumDashDotDot'],
  SlantDashDot: ['slantDashDot', 'slantDashDot', 'slantDashDot', 'slantDashDot'],
  Double: ['double', 'double', 'double', 'double'],
  None: ['none', 'none', 'none', 'none'],
};
export const LINE_OF: Readonly<Record<CellBorder['style'], readonly [line: string, weight?: number]>> = {
  none: ['None'],
  hair: ['Continuous'],
  thin: ['Continuous', 1],
  medium: ['Continuous', 2],
  thick: ['Continuous', 3],
  dashed: ['Dash', 1],
  mediumDashed: ['Dash', 2],
  dotted: ['Dot', 1],
  dashDot: ['DashDot', 1],
  mediumDashDot: ['DashDot', 2],
  dashDotDot: ['DashDotDot', 1],
  mediumDashDotDot: ['DashDotDot', 2],
  slantDashDot: ['SlantDashDot', 2],
  double: ['Double', 3],
};

export const PATTERNS: Names<string> = {
  None: 'none', Solid: 'solid', Gray75: 'darkGray', Gray50: 'mediumGray', Gray25: 'lightGray', Gray125: 'gray125',
  Gray0625: 'gray0625', HorzStripe: 'darkHorizontal', VertStripe: 'darkVertical', ReverseDiagStripe: 'darkDown',
  DiagStripe: 'darkUp', DiagCross: 'darkGrid', ThickDiagCross: 'darkTrellis', ThinHorzStripe: 'lightHorizontal',
  ThinVertStripe: 'lightVertical', ThinReverseDiagStripe: 'lightDown', ThinDiagStripe: 'lightUp', ThinHorzCross: 'lightGrid',
  ThinDiagCross: 'lightTrellis',
};
export const FAMILIES: Names<number> = { Automatic: 0, Roman: 1, Swiss: 2, Modern: 3, Script: 4, Decorative: 5 };

export const COMPARISONS: Names<Comparison> = {
  Between: 'between', NotBetween: 'notBetween', Equal: 'equal', NotEqual: 'notEqual', Greater: 'greaterThan', Less: 'lessThan',
  GreaterOrEqual: 'greaterThanOrEqual', LessOrEqual: 'lessThanOrEqual',
};
export const FILTERS: Names<Comparison> = {
  Equals: 'equal', DoesNotEqual: 'notEqual', GreaterThan: 'greaterThan', LessThan: 'lessThan',
  GreaterThanOrEqual: 'greaterThanOrEqual', LessThanOrEqual: 'lessThanOrEqual',
};
export const VALIDATIONS = {
  Any: 'any', Whole: 'whole', Decimal: 'decimal', List: 'list', Date: 'date', Time: 'time', TextLength: 'textLength',
  Custom: 'custom',
} as const;
export const ERROR_STYLES = { Stop: 'stop', Warn: 'warning', Info: 'information' } as const;

// What can still be done in a protected sheet, by the element that says so.
export const ALLOWED: Names<string> = {
  AllowFormatCells: 'formatCells', AllowSizeCols: 'formatColumns', AllowSizeRows: 'formatRows', AllowInsertCols: 'insertColumns',
  AllowInsertRows: 'insertRows', AllowInsertHyperlinks: 'insertHyperlinks', AllowDeleteCols: 'deleteColumns',
  AllowDeleteRows: 'deleteRows', AllowSort: 'sort', AllowFilter: 'autoFilter', AllowUsePivotTables: 'pivotTables',
};

export const PROPERTIES = {
  Title: 'title', Subject: 'subject', Author: 'author', LastAuthor: 'lastAuthor', Keywords: 'keywords',
  Description: 'description', Category: 'category', Created: 'created', LastSaved: 'modified', LastPrinted: 'printed',
  Company: 'company', Manager: 'manager',
} as const;
