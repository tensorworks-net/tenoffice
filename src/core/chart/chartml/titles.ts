// What a chart says in words: titles, the labels of points and trendlines, the legend, the data table.
import { attribute, child, xml } from '../../package/xml.ts';
import type { ChartTitle, DataLabel, DataLabels, DataTable, LabelLook, Legend, LegendEntry, ManualLayout } from '../model.ts';
import {
  byIndex, choice, content, extensions, fieldsOf, flag, isOn, isYes, kept, number, readFields, struct, switchOf, writeFields, type Codec, type Field,
} from './codec.ts';
import { data, pointsOfLabels, writeData } from './data.ts';
import { look, looked, readRich, textLook, writeRich } from './looks.ts';

// ---- where things go ----

const place = fieldsOf<ManualLayout>();
const only = (word: string): Codec<boolean> => ({ // the other word says what holds anyway
  read: (element) => attribute(element, 'val') === word || undefined,
  write: (value, name) => (value ? xml(name, { val: word }) : undefined),
});
const PLACE: readonly Field<ManualLayout>[] = [
  place('c:layoutTarget', 'inner', only('inner')),
  place('c:xMode', 'xEdge', only('edge')),
  place('c:yMode', 'yEdge', only('edge')),
  place('c:wMode', 'rightEdge', only('edge')),
  place('c:hMode', 'bottomEdge', only('edge')),
  place('c:x', 'x', number),
  place('c:y', 'y', number),
  place('c:w', 'width', number),
  place('c:h', 'height', number),
];

// A c:layout with nothing in it says the same as none.
export const layout: Codec<ManualLayout> = {
  read(element, context) {
    const manual = child(element, 'c:manualLayout');
    const found = manual && readFields(PLACE, manual, context);
    return found && Object.keys(found).length ? found : undefined;
  },
  write: (value, name, context) => xml(name, null, xml('c:manualLayout', null, writeFields(PLACE, value, context))),
};

// ---- number formats ----

export const numberFormat = <T extends { readonly format?: string; readonly formatLinked?: boolean }>(name = 'c:numFmt'): Field<T> => ({
  name,
  read(parent, into) {
    const element = child(parent, name);
    if (!element) return;
    into.format = attribute(element, 'formatCode') ?? '';
    const linked = isYes(attribute(element, 'sourceLinked'));
    if (linked !== undefined) into.formatLinked = linked;
  },
  write: ({ format, formatLinked }) =>
    (format === undefined && formatLinked === undefined ? [] : [xml(name, { formatCode: format ?? 'General', sourceLinked: formatLinked })]),
});

// ---- titles ----

// c:tx: text of its own, or a cell's.
const words = <T extends Pick<DataLabel, 'text' | 'source' | 'font' | 'body'>>(): Field<T> => ({
  name: 'c:tx',
  read(parent, into, context) {
    const element = child(parent, 'c:tx');
    const rich = child(element, 'c:rich');
    if (rich) Object.assign(into, readRich(rich, context));
    else if (element) {
      const source = data(false).read(element, context);
      if (source) into.source = source;
    }
  },
  write: (from, context) =>
    (from.text ? [xml('c:tx', null, writeRich(from.text, from, 'c:rich', context))] : from.source ? [xml('c:tx', null, writeData(from.source, context, false))] : []),
});

// Text of its own says itself what it looks like: a c:txPr beside it means nothing.
const lookOfWords = <T extends Pick<DataLabel, 'text' | 'font' | 'paragraph' | 'body'>>(): Field<T> => {
  const field = textLook<T>();
  return {
    name: field.name,
    read: (parent, into, context) => { if (!into.text) field.read(parent, into, context); },
    write: (from, context) => (from.text ? [] : field.write(from, context)),
  };
};

const ofTitle = fieldsOf<ChartTitle>();

export const title = struct<ChartTitle>(
  words(), ofTitle('c:layout', 'layout', layout), switchOf<ChartTitle>()('c:overlay', 'overlay'), look(), lookOfWords(), extensions(),
);

// Of a trendline, and of an axis' units.
export const trendlineLabel = struct<ChartTitle>(ofTitle('c:layout', 'layout', layout), words(), numberFormat(), look(), lookOfWords(), extensions());
export const unitsLabel = struct<ChartTitle>(ofTitle('c:layout', 'layout', layout), words(), look(), lookOfWords());

// ---- labels of points ----

const LABEL_EXTENSION = '{CE6537A1-D6FC-4f65-9D91-7224C49458BB}';

const ofLabel = fieldsOf<LabelLook>();
const CONTENTS = [
  ['c:showLegendKey', 'showLegendKey'], ['c:showVal', 'showValue'], ['c:showCatName', 'showCategory'], ['c:showSerName', 'showSeries'],
  ['c:showPercent', 'showPercent'], ['c:showBubbleSize', 'showSize'],
] as const;

// What a label shows is said in full or not at all: that is how it has to be written, so that is how it is read.
const contents: Field<LabelLook> = {
  name: 'c:showVal',
  read(parent, into, context) {
    if (CONTENTS.some(([name]) => child(parent, name))) for (const [name, key] of CONTENTS) into[key] = isOn(child(parent, name), context);
  },
  write: (from) => (CONTENTS.some(([, key]) => from[key] !== undefined) ? CONTENTS.map(([name, key]) => xml(name, { val: from[key] ?? false })) : []),
};

const LABEL: readonly Field<LabelLook>[] = [
  numberFormat(), look(), textLook(),
  ofLabel('c:dLblPos', 'position', choice({
    bestFit: 'bestFit', b: 'bottom', ctr: 'center', inBase: 'insideBase', inEnd: 'insideEnd', l: 'left', outEnd: 'outsideEnd', r: 'right', t: 'top',
  })),
  contents,
  ofLabel('c:separator', 'separator', content),
];

const ofPoint = fieldsOf<DataLabel>();

// The shape of a label (a callout, say) is in an extension, for c:spPr may not have one there.
const labelShape = <T extends LabelLook>(): Field<T> => {
  const field = look<Pick<LabelLook, 'geometry'>>('c15:spPr');
  return {
    name: 'c15:spPr',
    read(parent, into, context) {
      const found: Pick<LabelLook, 'geometry'> = {};
      field.read(parent, found, context);
      if (found.geometry) into.geometry = found.geometry;
    },
    write: ({ geometry }, context) => (geometry ? field.write({ geometry }, context) : []),
  };
};

// Where a label is and, in an extension, how large someone made it: one layout here.
const labelPlace: Field<DataLabel> = {
  name: 'c:layout',
  read: ofPoint('c:layout', 'layout', layout).read,
  write({ layout: value }, context) {
    if (!value) return [];
    const { width: _, height: __, ...rest } = value;
    return Object.keys(rest).length ? [layout.write(rest, 'c:layout', context)] : [];
  },
};
const labelSize: Field<DataLabel> = {
  name: 'c15:layout',
  read(parent, into, context) {
    const element = child(parent, 'c15:layout');
    const { width, height } = (element && layout.read(element, context)) ?? {};
    if (width !== undefined || height !== undefined) into.layout = { ...into.layout, ...(width !== undefined && { width }), ...(height !== undefined && { height }) };
  },
  write({ layout: { width, height } = {} }, context) {
    if (width === undefined && height === undefined) return [];
    return [layout.write({ ...(width !== undefined && { width }), ...(height !== undefined && { height }) }, 'c15:layout', context)];
  },
};

const point = struct<DataLabel>(
  ofPoint('c:delete', 'hidden', flag),
  labelPlace,
  words(),
  ...LABEL.map((field): Field<DataLabel> => (field.name === 'c:txPr' ? lookOfWords() : field)),
  extensions({
    [LABEL_EXTENSION]: [labelShape(), labelSize, kept('c15:dlblFieldTable'), ofPoint('c15:showDataLabelsRange', 'showRange', flag)],
  }),
);

// A label that is taken away has nothing else: the schema has a choice there.
export const pointLabel: Codec<DataLabel> = {
  read: point.read,
  write: (value, name, context) => point.write(value.hidden ? { hidden: true, ...(value.extra && { extra: value.extra }) } : value, name, context),
};

const ofLabels = fieldsOf<DataLabels>();
const leaderLines = (show: string, lines: string): Field<DataLabels> => ({
  name: show, also: lines,
  read(parent, into, context) {
    const element = child(parent, lines), shown = child(parent, show);
    if (shown && !(isYes(attribute(shown, 'val')) ?? true)) into.leaderLines = false;
    else if (shown || element) into.leaderLines = element ? looked().read(element, context) ?? {} : {};
  },
  write({ leaderLines: value }, context) {
    if (value === undefined) return [];
    const flag = xml(show, { val: !!value });
    if (!value) return [flag];
    // With the default stroke Excel emits just the flag. An empty c15:leaderLines
    // would add a second child to the single-element extension (tdf#81396).
    const style = looked().write(value, lines, context);
    return style?.children.length ? [flag, style] : [flag];
  },
});

// `pies`: only there the standard has leader lines; elsewhere they are in an extension.
const labelFields = (pies: boolean): Codec<DataLabels> => struct<DataLabels>(
  byIndex<DataLabels>()('c:dLbl', 'points', pointLabel),
  ofLabels('c:delete', 'hidden', flag),
  ...LABEL,
  { ...leaderLines('c:showLeaderLines', 'c:leaderLines'), write: (from, context) => (pies ? leaderLines('c:showLeaderLines', 'c:leaderLines').write(from, context) : []) },
  extensions({
    [LABEL_EXTENSION]: [
      labelShape(),
      kept('c15:layout'),
      kept('c15:dlblFieldTable'),
      ofLabels('c15:showDataLabelsRange', 'showRange', flag),
      { ...leaderLines('c15:showLeaderLines', 'c15:leaderLines'), write: (from, context) => (pies ? [] : leaderLines('c15:showLeaderLines', 'c15:leaderLines').write(from, context)) },
    ],
  }),
);

// As for a single point, c:delete and the label properties are alternatives.
// Per-point settings come before that choice and remain valid (BIFF pies).
export function labels(pies: boolean): Codec<DataLabels> {
  const codec = labelFields(pies);
  return {
    read: codec.read,
    write: (value, name, context) => {
      const { hidden, points, extra } = value;
      return codec.write(hidden ? { hidden, ...(points && { points }), ...(extra && { extra }) } : value, name, context);
    },
  };
}

// The cells whose text labels show.
export const labelRange: Codec<NonNullable<DataLabels['range']>> = pointsOfLabels;

// ---- legend ----

const ofLegend = fieldsOf<Legend>();
const ofEntry = fieldsOf<LegendEntry>();

export const legend = struct<Legend>(
  ofLegend('c:legendPos', 'position', choice({ r: 'right', l: 'left', t: 'top', b: 'bottom', tr: 'topRight' }, 'right')),
  byIndex<Legend>()('c:legendEntry', 'entries', struct<LegendEntry>(ofEntry('c:delete', 'hidden', flag), textLook(), extensions())),
  ofLegend('c:layout', 'layout', layout),
  switchOf<Legend>()('c:overlay', 'overlay'),
  look(), textLook(), extensions(),
);

// ---- data table ----

const shows = switchOf<DataTable>();

export const dataTable = struct<DataTable>(
  shows('c:showHorzBorder', 'horizontalBorder'),
  shows('c:showVertBorder', 'verticalBorder'),
  shows('c:showOutline', 'outline'),
  shows('c:showKeys', 'keys'),
  look(), textLook(), extensions(),
);
