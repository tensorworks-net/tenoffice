// The records of rules: conditional formats, what may be typed, filters and sorting.
import { child, elements } from '../../../core/package/xml.ts';
import {
  AVERAGES, COMPARISONS, DATE_GROUPS, DYNAMIC_FILTERS, FILTER_COMPARISONS, ICON_SETS, IME_MODES, PERIODS, SORT_BY,
  VALIDATION_ERRORS, VALIDATION_OPERATORS, VALIDATION_TYPES,
} from '../../biff/rules.ts';
import { escape, isYes, unescape } from '../../xlsx/fields.ts';
import { CONDITIONS } from '../../xlsx/conditions.ts';
import { VALIDATIONS } from '../../xlsx/validations.ts';
import {
  add, count, custom, f64, flags, formula, formulaOf, getAttribute, guid, header, NO_TOKENS, NONE, nullable, ownColor, range,
  ranges, rangesOf, readGuid, readNullable, readParsed,
  setAttribute, skip, text, u32, u8, word, writeGuid, writeNullable, yes, type Field, type Source,
} from '../fields.ts';
import { many, one, type Shape } from '../tree.ts';

const attributeNumber = (from: Source, name: string, usual = 0): number => Number(getAttribute(from, name) ?? usual) || 0;

// ---- conditional formats ----

// What a rule is, by the number of the template it was made from. `iType`, how it is shown, follows from that.
const TYPES: Readonly<Record<number, string>> = {
  0: 'cellIs', 1: 'expression', 2: 'colorScale', 3: 'dataBar', 4: 'iconSet', 5: 'top10', 7: 'uniqueValues', 8: 'containsText',
  9: 'containsBlanks', 10: 'notContainsBlanks',
  11: 'containsErrors', 12: 'notContainsErrors', 27: 'duplicateValues',
};
const NUMBERS = new Map(Object.entries(TYPES).map(([number, type]) => [type, Number(number)]));
const SHOWN: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 4, 4: 6, 5: 5 }, BY_FORMULA = 2;
const DRAWN: Readonly<Record<number, number>> = { 3: 2, 4: 3, 6: 4 }; // color scales, bars and icons have their template by how they are shown
const TEXT_TYPES = ['containsText', 'notContainsText', 'beginsWith', 'endsWith'] as const;
const TEXT_OPERATORS = ['containsText', 'notContains', 'beginsWith', 'endsWith'] as const;
const PERIOD_OPERATORS = [
  'today', 'yesterday', 'last7Days', 'thisWeek', 'lastWeek', 'lastMonth', 'tomorrow', 'nextWeek', 'nextMonth', 'thisMonth',
] as const;
const STOPS = 2, ABOVE = 4, BOTTOM = 8, PERCENT = 0x10;

interface Rule { readonly template: number; readonly parameter: number; readonly flags: number; readonly text?: string }

function setRule(to: Parameters<Field['read']>[1], { template, parameter, flags: bits, text: value }: Rule): void {
  const set = (name: string, given: string | number | undefined): void => {
    if (given !== undefined) setAttribute(to, name, String(given));
  };
  const average = AVERAGES[template], period = PERIODS[template], isText = template === 8;
  set('type', average ? 'aboveAverage' : period ? 'timePeriod' : isText ? TEXT_TYPES[parameter] ?? 'containsText'
    : TYPES[template] ?? 'expression');
  if (template === 0) set('operator', COMPARISONS[parameter]);
  if (template === 5) set('rank', parameter);
  if (bits & BOTTOM && template === 5) set('bottom', 1);
  if (bits & PERCENT && template === 5) set('percent', 1);
  if (isText) set('operator', TEXT_OPERATORS[parameter]);
  if (isText) set('text', escape(value ?? ''));
  set('timePeriod', period);
  if (average?.below) set('aboveAverage', 0);
  if (average?.orEqual) set('equalAverage', 1);
  if (average && parameter) set('stdDev', parameter);
  if (bits & STOPS) set('stopIfTrue', 1);
}

function ruleOf(from: Source): Rule {
  const type = getAttribute(from, 'type') ?? 'expression', below = getAttribute(from, 'aboveAverage') === '0';
  const orEqual = isYes(getAttribute(from, 'equalAverage'));
  const key = (table: Readonly<Record<number, unknown>>, is: (value: unknown) => boolean): number =>
    Number(Object.entries(table).find(([, value]) => is(value))?.[0] ?? 1);
  const isText = (TEXT_TYPES as readonly string[]).includes(type), period = getAttribute(from, 'timePeriod') ?? 'today';
  const template = isText ? 8 : type === 'aboveAverage' ? 0x19 + (orEqual ? 4 : 0) + (below ? 1 : 0) : type === 'timePeriod'
    ? key(PERIODS, (one) => one === period) : NUMBERS.get(type) ?? 1;
  const parameter = template === 0
    ? Math.max(0, (COMPARISONS as readonly unknown[]).indexOf(getAttribute(from, 'operator') ?? 'equal')) : template === 5
    ? attributeNumber(from, 'rank', 10)
    : isText ? (TEXT_TYPES as readonly string[]).indexOf(type) : type === 'timePeriod'
    ? Math.max(0, (PERIOD_OPERATORS as readonly string[]).indexOf(period))
      : type === 'aboveAverage' && !orEqual ? attributeNumber(from, 'stdDev') : 0;
  const isTop = template === 5, isAbove = type === 'aboveAverage' && !below;
  return {
    template, parameter, ...(isText && { text: unescape(getAttribute(from, 'text') ?? '') }),
    flags: (isYes(getAttribute(from, 'stopIfTrue')) ? STOPS : 0) | (isAbove ? ABOVE : 0)
      | (isTop && isYes(getAttribute(from, 'bottom')) ? BOTTOM : 0)
      | (isTop && isYes(getAttribute(from, 'percent')) ? PERCENT : 0),
  };
}

const RULE: Field = custom(
  (reader, to, book) => {
    const template = reader.skip(4).u32(), look = reader.u32(), priority = reader.i32(), parameter = reader.u32();
    const bits = reader.skip(8).u16(), sizes = [reader.u32(), reader.u32(), reader.u32()];
    const value = readNullable(reader), places = rangesOf(to);
    setRule(to, { template, parameter, flags: bits, ...(value !== undefined && { text: value }) });
    if (look !== NONE) setAttribute(to, 'dxfId', String(look));
    setAttribute(to, 'priority', String(priority));
    for (const size of sizes) {
      const formulaText = size && reader.left ? readParsed(reader, book, places) : '';
      if (formulaText) add(to.element, 'x:formula', {}, escape(formulaText));
    }
  },
  (out, from, book) => {
    const { template, parameter, flags: bits, text: value } = ruleOf(from), look = getAttribute(from, 'dxfId');
    const formulas = [...elements(from.element, 'x:formula')].slice(0, 3).map((one) =>
      book.writeFormula(formulaOf(one), rangesOf(from)));
    out.u32(SHOWN[template] ?? BY_FORMULA).u32(template).u32(look === undefined ? NONE : Number(look)).u32(attributeNumber(from,
      'priority', 1)).u32(parameter).zeros(8).u16(bits);
    for (let i = 0; i < 3; i++) out.u32(formulas[i]?.tokens.length ?? 0);
    writeNullable(out, value);
    for (const { tokens, extra } of formulas) {
      if (tokens.length) out.u32(tokens.length).bytes(tokens).u32(extra.length).bytes(extra);
    }
  },
);

// Of Excel 2010, with its formulas in front, and with looks of its own (which are in a list of the styles here).
const RULE_14: Field = custom(
  (reader, to, book) => {
    const drawn = DRAWN[reader.u32()], said = reader.u32(), look = reader.u32(), priority = reader.i32(), parameter = reader.u32();
    const template = drawn ?? said, bits = reader.skip(8).u16(); // of such a one Excel says 0, and that it has the look 0
    reader.skip(16);
    guid('id').read(reader, to, book);
    reader.skip(4);
    const value = reader.left ? readNullable(reader) : undefined, dxf = look === NONE || drawn !== undefined ? undefined : book.look(look);
    setRule(to, { template, parameter, flags: bits, ...(value !== undefined && { text: value }) });
    if (priority >= 0) setAttribute(to, 'priority', String(priority));
    if (dxf) to.element.children.push({ ...dxf, name: 'x14:dxf' });
  },
  (out, from, book) => {
    const { template, parameter, flags: bits, text: value } = ruleOf(from), look = child(from.element, 'x14:dxf');
    const hasPriority = getAttribute(from, 'priority') !== undefined;
    const sizes = [...elements(from.element, 'xm:f')].map((one) =>
      book.writeFormula(formulaOf(one), rangesOf(from)).tokens.length);
    out.u32(SHOWN[template] ?? BY_FORMULA).u32(template).u32(look ? book.lookIndex(look) : NONE).u32(hasPriority
      ? attributeNumber(from, 'priority', 1) : NONE).u32(parameter).zeros(8).u16(bits);
    for (let i = 0; i < 3; i++) out.u32(sizes[i] ?? 0);
    out.u32(0);
    guid('id').write(out, from, book);
    out.u32(getAttribute(from, 'id') === undefined ? 0 : 1);
    writeNullable(out, value);
  },
);

const THRESHOLDS = [undefined, 'num', 'min', 'max', 'percent', 'percentile', undefined, 'formula', 'autoMin', 'autoMax'] as const;
const isPlainNumber = (value: string | undefined): value is string =>
  value !== undefined && value.trim() !== '' && Number.isFinite(Number(value));

const THRESHOLD: Field = custom(
  (reader, to, book) => {
    const type = THRESHOLDS[reader.u32()] ?? 'num', value = reader.f64(), saves = reader.u32() !== 0;
    const isEqual = reader.u32() !== 0, size = reader.u32();
    setAttribute(to, 'type', type);
    const source = size && reader.left ? readParsed(reader, book) : undefined;
    if (source !== undefined) setAttribute(to, 'val', escape(source));
    else if (type !== 'min' && type !== 'max') setAttribute(to, 'val', String(value));
    if (saves && !isEqual) setAttribute(to, 'gte', '0');
  },
  (out, from, book) => {
    const type = getAttribute(from, 'type') ?? 'num', value = getAttribute(from, 'val');
    const isNumber = isPlainNumber(value) && type !== 'formula';
    const { tokens, extra } = value === undefined || isNumber ? NO_TOKENS : book.writeFormula(unescape(value));
    const isIcon = from.parent?.element.name === 'x:iconSet';
    out.u32(Math.max(1, (THRESHOLDS as readonly unknown[]).indexOf(type))).f64(isNumber ? Number(value) : 0).u32(isIcon ? 1 : 0)
      .u32(isIcon && getAttribute(from, 'gte') !== '0' ? 1 : 0).u32(tokens.length);
    if (tokens.length) out.u32(tokens.length).bytes(tokens).u32(extra.length).bytes(extra);
  },
);
const THRESHOLD_14: Field = custom(
  (reader, to) => {
    const type = THRESHOLDS[reader.u32()] ?? 'num', value = reader.f64(), saves = reader.u32() !== 0;
    const isEqual = reader.u32() !== 0;
    setAttribute(to, 'type', type);
    if (!reader.u32() && /^(?:num|percent|percentile)$/.test(type) && !child(to.element, 'xm:f')) {
      add(to.element, 'xm:f', {}, String(value));
    }
    if (saves && !isEqual) setAttribute(to, 'gte', '0');
  },
  (out, from, book) => {
    const value = formulaOf(from.element, 'xm:f'), type = getAttribute(from, 'type') ?? 'num';
    const isIcon = from.parent?.element.name === 'x14:iconSet';
    out.u32(Math.max(1, (THRESHOLDS as readonly unknown[]).indexOf(type))).f64(isPlainNumber(value) ? Number(value) : 0)
      .u32(isIcon ? 1 : 0).u32(isIcon && getAttribute(from, 'gte') !== '0' ? 1 : 0);
    out.u32(value ? book.writeFormula(value).tokens.length : 0);
  },
);

// An icon of a rule that has its own: none at all has no set and no number.
const ICON: Field = custom(
  (reader, to) => {
    const set = ICON_SETS_14[reader.u32()], icon = reader.u32();
    setAttribute(to, 'iconSet', set ?? 'NoIcons');
    setAttribute(to, 'iconId', String(set ? icon : 0));
  },
  (out, from) => {
    const set = (ICON_SETS_14 as readonly unknown[]).indexOf(getAttribute(from, 'iconSet'));
    out.u32(set < 0 ? NONE : set).u32(set < 0 ? NONE : attributeNumber(from, 'iconId'));
  },
);

// The colors of a bar come in this order, as far as there are any. A rule that is in the file in the words of Excel 2007
// as well has no priority here, and its color there.
const BAR_COLORS = [
  'x14:fillColor', 'x14:borderColor', 'x14:negativeFillColor', 'x14:negativeBorderColor', 'x14:axisColor',
] as const;
const hasColor = (bar: Source, name: string): boolean => {
  const {
    border, negativeBarColorSameAsPositive: sameFill, negativeBarBorderColorSameAsPositive: sameBorder = '1', axisPosition,
  } = bar.element.attributes;
  switch (name) {
    case 'x14:fillColor': return bar.parent?.element.attributes['priority'] !== undefined;
    case 'x14:borderColor': return isYes(border);
    case 'x14:negativeFillColor': return !isYes(sameFill);
    case 'x14:negativeBorderColor': return isYes(border) && !isYes(sameBorder);
    default: return axisPosition !== 'none';
  }
};
const nextColor = (bar: Source): string =>
  BAR_COLORS.find((name) => hasColor(bar, name) && !child(bar.element, name)) ?? 'x14:color';
const ICON_SETS_14 = [...ICON_SETS, '3Stars', '3Triangles', '5Boxes'] as const;
const SAME_RULE = '{B025F937-C7B1-47D3-B67F-A62EFF666E3E}';

const BAR: readonly Field[] = [
  u8('minLength', { usual: 10 }), u8('maxLength', { usual: 90 }), yes('u8', 'showValue', true),
  word('u8', 'direction', ['context', 'leftToRight', 'rightToLeft'], 'context'),
  word('u8', 'axisPosition', ['automatic', 'middle', 'none'], 'automatic'),
  flags(2, 'border', '+gradient', [1, 'negativeBarColorSameAsPositive', ['1', '0'], '0'],
    '-negativeBarBorderColorSameAsPositive'),
];

export const CONDITION_SHAPES: readonly Shape[] = [
  many(461, 462, 'x:conditionalFormatting', [count('x:cfRule'), yes('u32', 'pivot'), ranges()]),
  many(463, 464, 'x:cfRule', [RULE]),
  many(465, 466, 'x:iconSet', [word('u32', 'iconSet', ICON_SETS, '3TrafficLights1'), flags(2, 1, '-showValue', 'reverse')]),
  many(467, 468, 'x:dataBar', [u8('minLength', { usual: 10 }), u8('maxLength', { usual: 90 }), yes('u8', 'showValue', true)]),
  many(469, 470, 'x:colorScale'),
  one(471, 'x:cfvo', [THRESHOLD]),
  one(564, 'x:color', [ownColor]),
  one(1146, 'x14:id', [
    skip(4),
    custom((reader, { element }) => { element.children.push(readGuid(reader) ?? ''); }, (out, { element }) => {
      writeGuid(out, formulaOf(element));
    }),
  ],
    { uri: SAME_RULE }),
  many(1135, 1136, 'x14:conditionalFormattings', [], { uri: CONDITIONS }),
  many(1046, 1047, 'x14:conditionalFormatting', [header({ ranges: 'xm:sqref' }), count('x14:cfRule'), yes('u32', 'pivot')]),
  many(1048, 1049, 'x14:cfRule', [header({ formulas: ['xm:f'] }), RULE_14]),
  many(1051, 1156, 'x14:dataBar', [skip(4), ...BAR]),
  many(1052, 1155, 'x14:iconSet',
    [skip(4), word('u32', 'iconSet', ICON_SETS_14, '3TrafficLights1'), flags(2, 'custom', '-showValue', 'reverse')]),
  many(1157, 1158, 'x14:colorScale', [skip(4)]),
  one(1050, 'x14:cfvo', [header({ formulas: ['xm:f'] }), THRESHOLD_14]),
  one(1112, 'x14:cfIcon', [skip(4), ICON]),
  ...BAR_COLORS.map((name) =>
    one(1055, name, [skip(4), ownColor], {
      inside: 'x14:dataBar', as: nextColor, when: ({ parent }) => parent !== undefined && hasColor(parent, name),
    })),
  one(1055, 'x14:color', [skip(4), ownColor]),
];

// ---- what may be typed ----

const VALIDATION = flags(4, [4, 'type', ['none', ...VALIDATION_TYPES.slice(1)]], [3, 'errorStyle', VALIDATION_ERRORS], 1,
  'allowBlank', 'showDropDown', [8, 'imeMode', ['noControl', ...IME_MODES.slice(1)]],
  'showInputMessage', 'showErrorMessage', [4, 'operator', VALIDATION_OPERATORS], '?x14:formula1', '?x14:formula2');
const MESSAGES = [nullable('errorTitle'), nullable('error'), nullable('promptTitle'), nullable('prompt')];

export const VALIDATION_SHAPES: readonly Shape[] = [
  many(573, 574, 'x:dataValidations',
    [flags(2, 'disablePrompts'), u32('xWindow', { usual: 0 }), u32('yWindow', { usual: 0 }), skip(4), count('x:dataValidation')]),
  one(64, 'x:dataValidation', [VALIDATION, ranges(), ...MESSAGES, formula('x:formula1'), formula('x:formula2')]),
  many(1054, 1154, 'x14:dataValidations', [
    skip(4), flags(2, 'disablePrompts'), u32('xWindow', { usual: 0 }), u32('yWindow', { usual: 0 }), skip(4),
    count('x14:dataValidation'),
  ], { uri: VALIDATIONS }),
  one(1053, 'x14:dataValidation',
    [header({ ranges: 'xm:sqref', formulas: ['x14:formula1/xm:f', 'x14:formula2/xm:f'] }), VALIDATION, ...MESSAGES]),
];

// ---- filters ----

const CALENDARS = [
  'none', 'gregorian', 'gregorianUs', 'japan', 'taiwan', 'korea', 'hijri', 'thai', 'hebrew', 'gregorianMeFrench',
  'gregorianArabic', 'gregorianXlitEnglish', 'gregorianXlitFrench',
] as const;
const DYNAMIC = ['null', ...Array.from({ length: 39 }, (_, i) => DYNAMIC_FILTERS[i + 1])];
const NUMBER = 4, TEXT = 6, LOGICAL = 8, EMPTY = 12, FILLED = 14; // what a filter compares with

const CRITERION: Field = custom(
  (reader, to) => {
    const kind = reader.u8(), operator = FILTER_COMPARISONS[reader.u8()] ?? 'equal', start = reader.at;
    const value = kind === NUMBER ? String(reader.f64()) : kind === LOGICAL ? (reader.u8() ? 'TRUE' : 'FALSE') : ' ';
    reader.at = start + 8;
    if (kind === FILLED || operator !== 'equal') setAttribute(to, 'operator', kind === FILLED ? 'notEqual' : operator);
    setAttribute(to, 'val', kind === TEXT ? escape(reader.utf16(reader.u32())) : value);
  },
  (out, from) => {
    const value = unescape(getAttribute(from, 'val') ?? ''), operator = getAttribute(from, 'operator') ?? 'equal';
    const isLogical = /^(?:TRUE|FALSE)$/i.test(value);
    const kind = value === ' ' && /^(?:notE|e)qual$/.test(operator) ? (operator === 'equal' ? EMPTY : FILLED)
      : isPlainNumber(value) ? NUMBER : isLogical ? LOGICAL : TEXT;
    out.u8(kind).u8(Math.max(1, (FILTER_COMPARISONS as readonly unknown[]).indexOf(operator)));
    if (kind === NUMBER) out.f64(Number(value));
    else out.u8(isLogical && value.toUpperCase() === 'TRUE' ? 1 : 0).zeros(7);
    if (kind === TEXT) out.u32(value.length).utf16(value);
  },
);

const DATE: Field = custom(
  (reader, to) => {
    const parts = [reader.u16(), reader.u16(), reader.u32(), reader.u16(), reader.u16(), reader.u16()];
    const depth = reader.skip(6).u32();
    DATE_GROUPS.slice(0, depth + 1).forEach((name, i) => setAttribute(to, name, String(parts[i])));
    setAttribute(to, 'dateTimeGrouping', DATE_GROUPS[depth] ?? 'year');
  },
  (out, from) => {
    const [
      year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0,
    ] = DATE_GROUPS.map((name) => attributeNumber(from, name));
    out.u16(year).u16(month).u32(day).u16(hour).u16(minute).u16(second).zeros(6).u32(Math.max(0,
      (DATE_GROUPS as readonly unknown[]).indexOf(getAttribute(from, 'dateTimeGrouping'))));
  },
);

const SORT_KEY: Field = custom(
  (reader, to, book) => {
    const bits = reader.u16(), by = SORT_BY[(bits >> 1) & 15] ?? 'value';
    if (bits & 1) setAttribute(to, 'descending', '1');
    if (by !== 'value') setAttribute(to, 'sortBy', by);
    range().read(reader, to, book);
    const index = reader.u32(), icon = reader.i32();
    if (by === 'icon') {
      setAttribute(to, 'iconSet', ICON_SETS_14[index] ?? 'NoIcons');
      if (icon >= 0) setAttribute(to, 'iconId', String(icon));
    } else if (by !== 'value') setAttribute(to, 'dxfId', String(index));
    if (reader.left) nullable('customList').read(reader, to, book);
  },
  (out, from, book) => {
    const by = Math.max(0, (SORT_BY as readonly unknown[]).indexOf(getAttribute(from, 'sortBy') ?? 'value'));
    const set = (ICON_SETS_14 as readonly unknown[]).indexOf(getAttribute(from, 'iconSet'));
    out.u16((isYes(getAttribute(from, 'descending')) ? 1 : 0) | (by << 1));
    range().write(out, from, book);
    if (SORT_BY[by] === 'icon') out.u32(set >>> 0).u32(attributeNumber(from, 'iconId', -1) >>> 0);
    else out.u32(by ? attributeNumber(from, 'dxfId') : 0).u32(0);
    nullable('customList').write(out, from, book);
  },
);

export const FILTER_SHAPES: readonly Shape[] = [
  many(161, 162, 'x:autoFilter', [range()]),
  many(163, 164, 'x:filterColumn', [u32('colId'), flags(2, 'hiddenButton', '-showButton')]),
  many(165, 166, 'x:filters', [yes('u32', 'blank'), word('u32', 'calendarType', CALENDARS, 'none')], {
    when: ({ parent }) => parent?.element.name === 'x:filterColumn',
  }),
  one(167, 'x:filter', [text('val')], { when: ({ element }) => element.attributes['val'] !== undefined }),
  one(1177, 'x:filter', [text('val')], { only: 'reading' }),
  one(1181, 'x:iconFilter', [word('u32', 'iconSet', ICON_SETS_14), u32('iconId', { none: NONE })], {
    only: 'reading',
  }),
  one(168, 'x:colorFilter', [u32('dxfId', { none: NONE }), yes('u32', 'cellColor', true)]),
  one(169, 'x:iconFilter', [word('u32', 'iconSet', ICON_SETS_14), u32('iconId', { none: NONE })]),
  one(170, 'x:top10', [flags(1, '+top', 'percent', '?filterVal'), f64('val'), f64('filterVal', { usual: 0 })]),
  one(171, 'x:dynamicFilter',
    [word('u32', 'type', DYNAMIC, 'null'), flags(1, '?val'), f64('val', { usual: 0 }), f64('maxVal', { usual: 0 })]),
  many(172, 173, 'x:customFilters', [yes('u32', 'and')]),
  many(1178, 1179, 'x:customFilters', [yes('u32', 'and')], { only: 'reading' }),
  one(174, 'x:customFilter', [CRITERION]),
  one(1180, 'x:customFilter', [CRITERION], { only: 'reading' }),
  one(175, 'x:dateGroupItem', [DATE]),
  many(530, 531, 'x:sortState', [flags(2, 'columnSort', 'caseSensitive', [1, 'sortMethod', ['none', 'stroke']]), range()]),
  many(532, 533, 'x:sortCondition', [SORT_KEY]),
  many(1152, 1153, 'x:sortCondition', [SORT_KEY], { only: 'reading' }),
];
