// Conditional formats. Excel 2010 brought more (x14, in the extensions of the sheet): rules of its own, and for a data bar
// of 2007 the rest of its looks, tied to it by an id. In the model a rule is one thing.
import type { Color } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CellFormat, Comparison, ConditionalFormat, ConditionalRule, DataBar, Threshold } from '../model.ts';
import {
  escape, escapeInline, flag, flagOn, integer, isYes, readColor, readFields, refs, textElement, unescape, words, writeColor,
  writeFields, type Fields,
} from './fields.ts';
import { readFormula, writeReadable } from './formula.ts';
import { readDifferential, writeDifferential } from './styles.ts';

export const CONDITIONS = '{78C0D931-6437-407d-A8EE-F0AAD7539E65}';
const SAME_RULE = '{B025F937-C7B1-47D3-B67F-A62EFF666E3E}';

export const COMPARISONS = words<Comparison>([
  'lessThan', 'lessThanOrEqual', 'equal', 'notEqual', 'greaterThanOrEqual', 'greaterThan', 'between', 'notBetween',
]);
const THRESHOLDS = words<Threshold['type']>(['min', 'max', 'number', 'percent', 'percentile', 'formula', 'autoMin', 'autoMax'], {
  number: 'num',
});

type Kind = ConditionalRule['type'];
type Rule<K extends Kind> = Extract<ConditionalRule, { readonly type: K }>;

// Which rule a type in the file is. Those of the first list have nothing more, but for formulas that say the same as the type.
const PLAIN: Readonly<Record<string, 'blanks' | 'noBlanks' | 'errors' | 'noErrors' | 'duplicates' | 'unique'>> = {
  containsBlanks: 'blanks', notContainsBlanks: 'noBlanks', containsErrors: 'errors', notContainsErrors: 'noErrors',
  duplicateValues: 'duplicates', uniqueValues: 'unique',
};
const TEXTS: Readonly<Record<string, Rule<'text'>['operator']>> = {
  containsText: 'contains', notContainsText: 'notContains', beginsWith: 'beginsWith', endsWith: 'endsWith',
};
const TOP: Fields<Rule<'top'>> = { rank: ['rank', integer], percent: ['percent', flag], bottom: ['bottom', flag] };
const AVERAGE: Fields<Rule<'average'>> = {
  below: ['aboveAverage', { read: (text) => (isYes(text) ? undefined : true), write: (is) => (is ? '0' : undefined) }],
  orEqual: ['equalAverage', flag],
  deviations: ['stdDev', integer],
};
const ICONS: Fields<Rule<'icons'>> = { reverse: ['reverse', flag], showValue: ['showValue', flagOn] };
const BAR: Fields<DataBar> = {
  showValue: ['showValue', flagOn],
  minLength: ['minLength', integer],
  maxLength: ['maxLength', integer],
};
const BAR_2010: Fields<DataBar> = {
  ...BAR,
  gradient: ['gradient', flagOn],
  direction: [
    'direction',
    { read: (text) => (text === 'leftToRight' || text === 'rightToLeft' ? text : undefined), write: (value) => value },
  ],
};
const AXIS = words(['automatic', 'middle', 'none']);

// ---- reading ----

export function readConditions(
  sheet: XmlElement, extension: XmlElement | undefined, differentials: readonly CellFormat[],
): ConditionalFormat[] {
  const result: ConditionalFormat[] = [],
    bars = new Map<string, number>(); // the ids of data bars, and where they are in the result
  for (const group of elements(sheet, 'x:conditionalFormatting')) {
    for (const element of elements(group, 'x:cfRule')) {
      const rule = readRule(element),
        { dxfId, priority = '1' } = element.attributes,
        format = dxfId === undefined ? undefined : differentials[Number(dxfId)];
      if (!rule) continue;
      const id = [...elements(child(element, 'x:extLst'), 'x:ext')]
        .map((inner) => textContent(child(inner, 'x14:id')).trim())
        .find(Boolean);
      if (id && rule.type === 'bar') bars.set(id.toUpperCase(), result.length);
      result.push(conditionOf(refs.read(attribute(group, 'sqref') ?? ''), group, element, rule, Number(priority), format));
    }
  }
  for (const group of elements(child(extension, 'x14:conditionalFormattings'), 'x14:conditionalFormatting')) {
    for (const element of elements(group, 'x14:cfRule')) {
      const rule = readRule(element),
        { id = '', priority } = element.attributes,
        known = bars.get(id.toUpperCase()),
        dxf = child(element, 'x14:dxf');
      if (rule?.type === 'bar' && known !== undefined && priority === undefined) {
        const old = result[known]!;
        result[known] = {
          ...old,
          rule: {
            ...(old.rule as DataBar),
            ...rule,
            color: child(element, 'x14:dataBar', 'x14:fillColor') ? rule.color : (old.rule as DataBar).color,
          },
        };
      } else if (rule && priority !== undefined) {
        result.push(
          conditionOf(
            refs.read(textContent(child(group, 'xm:sqref')).trim()),
            group, element, rule,
            Number(priority),
            dxf && readDifferential(dxf),
          ),
        );
      }
    }
  }
  return result;
}

const conditionOf = (
  ranges: string, group: XmlElement,
  { attributes }: XmlElement,
  rule: ConditionalRule, priority: number, format: CellFormat | undefined,
): ConditionalFormat => ({
  ranges, priority,
  ...(isYes(attributes['stopIfTrue']) && { stop: true }),
  ...(format && { format }),
  ...(isYes(attribute(group, 'pivot')) && { pivot: true }),
  rule,
});

function readRule(element: XmlElement): ConditionalRule | undefined {
  const { type = '', operator = '', text = '', timePeriod = 'today' } = element.attributes,
    prefix = element.name.slice(0, element.name.indexOf(':'));
  const formulas = [...elements(element, prefix === 'x' ? 'x:formula' : 'xm:f')].map((formula) =>
    readFormula(unescape(textContent(formula))),
  );
  const own = formulas.length ? { formulas } : {},
    inner = (name: string): XmlElement | undefined => child(element, `${prefix}:${name}`);
  const plain = entryOf(PLAIN, type), textual = entryOf(TEXTS, type);
  if (plain) return plain === 'duplicates' || plain === 'unique' ? { type: plain } : { type: plain, ...own };
  if (textual) return { type: 'text', operator: textual, text: unescape(text), ...own };
  if (type === 'cellIs') return { type: 'cell', operator: COMPARISONS.read(operator) ?? 'equal', formulas };
  if (type === 'timePeriod') return { type: 'date', period: timePeriod, ...own };
  if (type === 'top10') return { type: 'top', rank: 10, ...readFields(element, TOP) };
  if (type === 'aboveAverage') return { type: 'average', ...readFields(element, AVERAGE) };
  const scale = inner('colorScale'), bar = inner('dataBar'), icons = inner('iconSet');
  if (scale) {
    const colors = [...elements(scale, `${prefix}:color`)].map((color) => readColor(color) ?? { auto: true as const });
    return { type: 'scale', stops: readThresholds(scale, prefix).map((at, i) => ({ at, color: colors[i] ?? { auto: true } })) };
  }
  if (icons) {
    const custom = [...elements(icons, 'x14:cfIcon')].map(({ attributes: { iconSet = '', iconId = '0' } }) => ({
      set: iconSet,
      icon: Number(iconId),
    }));
    return {
      type: 'icons',
      set: attribute(icons, 'iconSet') ?? '3TrafficLights1',
      thresholds: readThresholds(icons, prefix),
      ...readFields(icons, ICONS),
      ...(isYes(attribute(icons, 'custom')) && { custom }),
    };
  }
  if (bar) return readBar(bar, prefix);
  return formulas.length && (type === 'expression' || !type) ? { type: 'formula', formulas } : undefined;
}

const readThresholds = (parent: XmlElement, prefix: string): Threshold[] =>
  [...elements(parent, `${prefix}:cfvo`)].map((element) => {
    const { type = '', val, gte } = element.attributes,
      value = prefix === 'x' ? val : textContent(child(element, 'xm:f')) || undefined;
    return {
      type: THRESHOLDS.read(type) ?? 'number',
      ...(value !== undefined && { value: readFormula(unescape(value)) }),
      ...(gte !== undefined && !isYes(gte) && { exclusive: true }),
    };
  });

function readBar(element: XmlElement, prefix: string): DataBar {
  const [min = { type: 'min' as const }, max = { type: 'max' as const }] = readThresholds(element, prefix),
    color = (name: string): Color | undefined => readColor(child(element, `${prefix}:${name}`));
  if (prefix === 'x') return { type: 'bar', min, max, color: color('color') ?? { auto: true }, ...readFields(element, BAR) };
  const {
    border, negativeBarColorSameAsPositive: sameFill,
    negativeBarBorderColorSameAsPositive: sameBorder = '1',
    axisPosition = 'automatic',
  } = element.attributes;
  const line = isYes(border) ? color('borderColor') : undefined, axis = color('axisColor');
  const negative = {
    fill: isYes(sameFill) ? undefined : color('negativeFillColor'),
    border: isYes(sameBorder) ? undefined : color('negativeBorderColor'),
  };
  return {
    type: 'bar', min, max,
    color: color('fillColor') ?? { auto: true },
    ...readFields(element, BAR_2010),
    ...(line && { border: line }),
    ...((negative.fill || negative.border) && {
      negative: { ...(negative.fill && { fill: negative.fill }), ...(negative.border && { border: negative.border }) },
    }),
    axis: { position: AXIS.read(axisPosition) ?? 'automatic', ...(axis && { color: axis }) },
  };
}

// ---- writing ----

const BLACK: Color = { rgb: '000000' };
const NEW_ICONS = new Set(['3Stars', '3Triangles', '5Boxes']);
const isNew = ({ rule }: ConditionalFormat): boolean =>
  rule.type === 'icons' && (rule.custom !== undefined || NEW_ICONS.has(rule.set));
const needsMore = (rule: ConditionalRule): rule is DataBar =>
  rule.type === 'bar' &&
  Boolean(
    rule.axis ||
    rule.negative ||
    rule.border ||
    rule.gradient !== undefined ||
    rule.direction ||
    rule.min.type === 'autoMin' ||
    rule.max.type === 'autoMax',
  );

const PLAIN_BACK = new Map<Kind, string>(Object.entries(PLAIN).map(([theirs, ours]) => [ours, theirs])),
  TEXTS_BACK = new Map(Object.entries(TEXTS).map(([theirs, ours]) => [ours, theirs]));

// `sheet` is its number, for ids that no other sheet has.
export function writeConditions(
  conditions: readonly ConditionalFormat[] = [],
  sheet: number,
  differential: (format: CellFormat) => number,
): { readonly elements: XmlElement[]; readonly extension?: XmlElement } {
  const groups = (list: readonly ConditionalFormat[]): ConditionalFormat[][] => {
    const result: ConditionalFormat[][] = [];
    for (const one of list) {
      const last = result.at(-1);
      if (last && last[0]!.ranges === one.ranges && last[0]!.pivot === one.pivot) last.push(one);
      else result.push([one]);
    }
    return result;
  };
  const hex = (number: number, digits: number): string => number.toString(16).toUpperCase().padStart(digits, '0'),
    places = new Map(conditions.map((condition, i) => [condition, i + 1]));
  const idOf = (condition: ConditionalFormat): string =>
    `{7E0FF1CE-0000-4000-8000-${hex(sheet, 4)}${hex(places.get(condition)!, 8)}}`;
  const old = conditions.filter((one) => !isNew(one)),
    more = conditions.filter((one) => isNew(one) || needsMore(one.rule));
  return {
    elements: groups(old).map((group) =>
      xml(
        'x:conditionalFormatting',
        { sqref: refs.write(group[0]!.ranges), pivot: group[0]!.pivot },
        group.map((one) => {
          const { priority, stop, format, rule } = one;
          return writeRule(
            rule, 'x',
            { dxfId: format && differential(format), priority, stopIfTrue: stop },
            needsMore(rule) && xml('x:extLst', null, xml('x:ext', { uri: SAME_RULE }, xml('x14:id', null, idOf(one)))),
          );
        }),
      ),
    ),
    ...(more.length && {
      extension: xml(
        'x14:conditionalFormattings', null,
        groups(more).map((group) =>
          xml(
            'x14:conditionalFormatting',
            { pivot: group[0]!.pivot },
            group.map((one) => {
              const { priority, stop, format, rule } = one;
              return writeRule(
                rule, 'x14',
                { ...(isNew(one) && { priority, stopIfTrue: stop }), id: idOf(one) },
                format && isNew(one) && writeDifferential(format, 'x14:dxf'),
              );
            }),
            xml('xm:sqref', null, refs.write(group[0]!.ranges)),
          ),
        ),
      ),
    }),
  };
}

type Attributes = Record<string, string | number | boolean | undefined>;
const TYPES: Readonly<Partial<Record<Kind, string>>> = {
  cell: 'cellIs', formula: 'expression', date: 'timePeriod', top: 'top10', average: 'aboveAverage', scale: 'colorScale',
  bar: 'dataBar', icons: 'iconSet',
};

function writeRule(
  rule: ConditionalRule,
  prefix: 'x' | 'x14',
  attributes: Attributes,
  ...ends: (XmlElement | undefined | false)[]
): XmlElement {
  const type =
    TYPES[rule.type] ?? PLAIN_BACK.get(rule.type) ?? (rule.type === 'text' ? TEXTS_BACK.get(rule.operator) : undefined);
  const formulas = 'formulas' in rule ? (rule.formulas ?? []) : [];
  return xml(
    `${prefix}:cfRule`,
    { type, ...attributes, ...ownAttributes(rule) },
    formulas.map((formula) => textElement(prefix === 'x' ? 'x:formula' : 'xm:f', writeReadable(formula))),
    writeLooks(rule, prefix),
    ends,
  );
}

function ownAttributes(rule: ConditionalRule): Attributes {
  switch (rule.type) {
    case 'cell': return { operator: rule.operator };
    case 'text': return { operator: TEXT_OPERATORS[rule.operator], text: escapeInline(rule.text) };
    case 'date': return { timePeriod: rule.period };
    case 'top': return writeFields(rule, TOP);
    case 'average': return writeFields(rule, AVERAGE);
    default: return {};
  }
}
const TEXT_OPERATORS = {
  contains: 'containsText', notContains: 'notContains', beginsWith: 'beginsWith', endsWith: 'endsWith',
} as const;

function writeLooks(rule: ConditionalRule, prefix: 'x' | 'x14'): XmlElement | undefined {
  const threshold = ({ type, value, exclusive }: Threshold): XmlElement => {
    const plain = prefix === 'x' && type.startsWith('auto') ? (type === 'autoMin' ? 'min' : 'max') : type,
      text = value === undefined ? undefined : escape(writeReadable(value));
    return prefix === 'x'
      ? xml('x:cfvo', { type: THRESHOLDS.write(plain), val: text, gte: exclusive ? false : undefined })
      : xml(
          'x14:cfvo',
          { type: THRESHOLDS.write(plain), gte: exclusive ? false : undefined },
          text !== undefined && xml('xm:f', null, text),
        );
  };
  if (rule.type === 'scale')
    return xml(
      `${prefix}:colorScale`,
      null,
      rule.stops.map(({ at }) => threshold(at)),
      rule.stops.map(({ color }) => writeColor(color, `${prefix}:color`)),
    );
  if (rule.type === 'icons') {
    const { set, thresholds, custom } = rule;
    return xml(
      `${prefix}:iconSet`,
      { iconSet: set, ...writeFields(rule, ICONS), ...(custom && { custom: true }) },
      thresholds.map(threshold),
      custom?.map((one) => xml('x14:cfIcon', { iconSet: one.set, iconId: one.icon })),
    );
  }
  if (rule.type !== 'bar') return undefined;
  const { min, max, color, border, negative, axis } = rule;
  if (prefix === 'x') return xml('x:dataBar', writeFields(rule, BAR), threshold(min), threshold(max), writeColor(color));
  // Excel takes the colors one after the other for what the attributes say there is: that of the bar is in the rule of Excel 2007, and
  // would be taken here for that of the border or the axis. The axis has to have one.
  return xml(
    'x14:dataBar',
    {
      minLength: 10, maxLength: 90,
      ...writeFields(rule, BAR_2010),
      ...(border && { border: true }),
      ...(!negative?.fill && { negativeBarColorSameAsPositive: true }),
      ...(border && negative?.border && { negativeBarBorderColorSameAsPositive: false }),
      ...(axis && axis.position !== 'automatic' && { axisPosition: axis.position }),
    },
    threshold(min),
    threshold(max),
    writeColor(border, 'x14:borderColor'),
    writeColor(negative?.fill, 'x14:negativeFillColor'),
    border && writeColor(negative?.border, 'x14:negativeBorderColor'),
    axis?.position !== 'none' && writeColor(axis?.color ?? BLACK, 'x14:axisColor'),
  );
}
