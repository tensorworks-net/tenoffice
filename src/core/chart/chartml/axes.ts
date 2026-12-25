// c:catAx, c:dateAx, c:valAx and c:serAx.
import { entryOf } from '../../entries.ts';
import { child, xml, type XmlElement } from '../../package/xml.ts';
import type { ReadContext, WriteContext } from '../../drawing/ooxml/context.ts';
import type { Axis, BuiltInUnit, DisplayUnits } from '../model.ts';
import { choice, extensions, fieldsOf, flag, missing2007, number, parseNumber, readFields, string, switchOf, whole, within, writeFields, type Codec, type Field } from './codec.ts';
import { looked, look, textLook } from './looks.ts';
import { numberFormat, title, unitsLabel } from './titles.ts';

const TICKS = choice({ none: 'none', in: 'inside', out: 'outside', cross: 'cross' }, 'cross');
const TIME = choice({ days: 'days', months: 'months', years: 'years' }, 'days');
const BUILT_IN = Object.fromEntries(([
  'hundreds', 'thousands', 'tenThousands', 'hundredThousands', 'millions', 'tenMillions', 'hundredMillions', 'billions', 'trillions', 'percentage',
] satisfies BuiltInUnit[]).map((unit) => [unit, unit])) as Record<BuiltInUnit, BuiltInUnit>;

const f = fieldsOf<Axis>();

// c:crosses with a word, or c:crossesAt with a value.
const crossesAt: Field<Axis> = {
  name: 'c:crosses',
  read(parent, into, context) {
    const value = child(parent, 'c:crossesAt'), word = child(parent, 'c:crosses');
    const found = value ? number.read(value, context) : word && WHERE.read(word, context);
    if (found !== undefined) into.crossesAt = found;
  },
  write: ({ crossesAt: at }, context) =>
    (at === undefined ? [] : [typeof at === 'number' ? number.write(at, 'c:crossesAt', context) : WHERE.write(at, 'c:crosses', context)]),
};
const WHERE = choice({ autoZero: 'auto', min: 'min', max: 'max' }, 'auto');

const displayUnits: Codec<DisplayUnits> = {
  read(element, context) {
    const builtIn = child(element, 'c:builtInUnit'), custom = child(element, 'c:custUnit'), label = child(element, 'c:dispUnitsLbl');
    const unit = custom ? number.read(custom, context) : builtIn && choice(BUILT_IN, 'thousands').read(builtIn, context);
    return unit === undefined ? undefined : { unit, ...(label && { label: unitsLabel.read(label, context) ?? {} }) };
  },
  write: ({ unit, label }, name, context) => xml(name, null,
    typeof unit === 'number' ? number.write(unit, 'c:custUnit', context) : choice(BUILT_IN).write(unit, 'c:builtInUnit', context),
    label && unitsLabel.write(label, 'c:dispUnitsLbl', context)),
};

const COMMON: readonly Field<Axis>[] = [
  f('c:axId', 'id', string),
  within('c:scaling', [
    f('c:logBase', 'logBase', number),
    f('c:orientation', 'reversed', { // Excel takes the element for required
      read: (element) => element.attributes['val'] === 'maxMin' || undefined,
      write: (value, name) => xml(name, { val: value ? 'maxMin' : 'minMax' }),
    }, false),
    f('c:max', 'max', number), f('c:min', 'min', number),
  ], true),
  switchOf<Axis>()('c:delete', 'hidden'),
  f('c:axPos', 'position', choice({ l: 'left', r: 'right', t: 'top', b: 'bottom' })),
  f('c:majorGridlines', 'majorGridlines', looked()),
  f('c:minorGridlines', 'minorGridlines', looked()),
  f('c:title', 'title', title),
  numberFormat(),
  missing2007(f('c:majorTickMark', 'majorTicks', TICKS), 'majorTicks', 'outside'),
  f('c:minorTickMark', 'minorTicks', TICKS),
  f('c:tickLblPos', 'labels', choice({ nextTo: 'nextTo', low: 'low', high: 'high', none: 'none' }, 'nextTo')),
  look(), textLook(),
  f('c:crossAx', 'crosses', string),
  crossesAt,
];

const between = f('c:crossBetween', 'betweenCategories', {
  read: (element) => element.attributes['val'] !== 'midCat',
  write: (value, name) => xml(name, { val: value ? 'between' : 'midCat' }),
});
const auto = f('c:auto', 'auto', flag);
const offset = f('c:lblOffset', 'labelOffset', whole);
const major = f('c:majorUnit', 'majorUnit', number), minor = f('c:minorUnit', 'minorUnit', number);
const skips = [f('c:tickLblSkip', 'labelEvery', whole), f('c:tickMarkSkip', 'tickEvery', whole)];

const KINDS: Readonly<Record<string, { readonly type: Axis['type']; readonly fields: readonly Field<Axis>[] }>> = {
  'c:catAx': {
    type: 'category',
    fields: [
      ...COMMON, auto, f('c:lblAlgn', 'labelAlign', choice({ ctr: 'center', l: 'left', r: 'right' }, 'center')), offset, ...skips,
      f('c:noMultiLvlLbl', 'singleLevel', flag), extensions(),
    ],
  },
  'c:dateAx': {
    type: 'date',
    fields: [
      ...COMMON, auto, offset, f('c:baseTimeUnit', 'baseTimeUnit', TIME), major, f('c:majorTimeUnit', 'majorTimeUnit', TIME),
      minor, f('c:minorTimeUnit', 'minorTimeUnit', TIME), extensions(),
    ],
  },
  'c:valAx': { type: 'value', fields: [...COMMON, between, major, minor, f('c:dispUnits', 'displayUnits', displayUnits), extensions()] },
  'c:serAx': { type: 'series', fields: [...COMMON, ...skips, extensions()] },
};

export function readAxis(element: XmlElement, context: ReadContext): Axis | undefined {
  const kind = entryOf(KINDS, element.name);
  const axis = kind && readFields(kind.fields, element, context);
  if (!axis || axis.id === undefined) return undefined;
  return { ...axis, type: kind.type, id: axis.id };
}

export function writeAxis(axis: Axis, context: WriteContext): XmlElement {
  const [name, { fields }] = Object.entries(KINDS).find(([, { type }]) => type === axis.type)!;
  return xml(name, null, writeFields(fields, { ...axis, position: axis.position ?? (axis.type === 'value' ? 'left' : 'bottom') }, context));
}

// The schema wants numbers for ids. What the file had are numbers; axes made since get one that is free.
export function axisNumbers(axes: readonly Axis[]): (id: string) => string {
  const numbers = new Map<string, string>();
  const isNumber = (id: string): boolean => /^-?\d{1,10}$/.test(id) && Math.abs(parseNumber(id)!) < 2 ** 32;
  const taken = new Set(axes.map(({ id }) => id).filter(isNumber));
  let next = 500_000_000;
  return (id) => {
    if (isNumber(id)) return id;
    let found = numbers.get(id);
    if (!found) {
      while (taken.has(String(next))) next++;
      numbers.set(id, found = String(next++));
    }
    return found;
  };
}
