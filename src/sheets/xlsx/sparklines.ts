// Charts within cells, which are in an extension of the sheet (x14:sparklineGroups).
import { child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { SparklineGroup } from '../model.ts';
import { flag, isYes, number, readColor, readFields, unless, words, writeColor, writeFields, type Fields } from './fields.ts';
import { readFormula, writeFormula } from './formula.ts';

export const SPARKLINES = '{05C60535-1F16-4FD2-B633-F4F36F0B64E0}';

const GROUP: Fields<SparklineGroup> = {
  type: ['type', unless(words(['line', 'column', 'winLoss'], { winLoss: 'stacked' }), 'line')],
  weight: ['lineWeight', unless(number, 0.75)],
  empty: ['displayEmptyCellsAs', unless(words(['gap', 'zero', 'span']), 'zero')],
  rtl: ['rightToLeft', flag],
};
const COLORS = {
  series: 'colorSeries', negative: 'colorNegative', axis: 'colorAxis', markers: 'colorMarkers', first: 'colorFirst',
  last: 'colorLast', high: 'colorHigh', low: 'colorLow',
} as const;
const SHOWN = {
  markers: 'markers', high: 'high', low: 'low', first: 'first', last: 'last', negative: 'negative', axis: 'displayXAxis',
  hidden: 'displayHidden',
} as const;
const LIMITS = { min: ['minAxisType', 'manualMin'], max: ['maxAxisType', 'manualMax'] } as const;

export function readSparklines(extension: XmlElement | undefined): SparklineGroup[] {
  return [...elements(child(extension, 'x14:sparklineGroups'), 'x14:sparklineGroup')].map((element): SparklineGroup => {
    const text = (parent: XmlElement, name: string): string => textContent(child(parent, name)).trim(), { attributes } = element;
    const lines = [...elements(child(element, 'x14:sparklines'), 'x14:sparkline')].map((line) => ({
      source: readFormula(text(line, 'xm:f')),
      cell: text(line, 'xm:sqref'),
    }));
    const colors = Object.entries(COLORS).flatMap(([part, name]) => {
      const color = readColor(child(element, `x14:${name}`));
      return color ? [[part, color]] : [];
    });
    const show = (Object.keys(SHOWN) as (keyof typeof SHOWN)[]).filter((what) => isYes(attributes[SHOWN[what]])),
      dates = isYes(attributes['dateAxis']) ? readFormula(text(element, 'xm:f')) : '';
    const limits = Object.entries(LIMITS).flatMap(([end, [type, manual]]) => {
      const kind = attributes[type],
        value = kind === 'custom' ? number.read(attributes[manual] ?? '') : kind === 'group' ? kind : undefined;
      return value === undefined ? [] : [[end, value]];
    });
    return {
      type: 'line',
      ...readFields(element, GROUP),
      lines,
      ...(dates && { dates }),
      ...(colors.length && { colors: Object.fromEntries(colors) as SparklineGroup['colors'] & object }),
      ...(show.length && { show }),
      ...Object.fromEntries(limits),
    };
  });
}


export function writeSparklines(groups: readonly SparklineGroup[] = []): XmlElement | undefined {
  if (!groups.length) return undefined;
  return xml('x14:sparklineGroups', null, groups.map((group) => {
    const { lines, dates, colors = {}, show = [] } = group;
    const limits = Object.entries(LIMITS).flatMap(([end, [type, manual]]) => {
      const value = group[end as keyof typeof LIMITS];
      return typeof value === 'number'
        ? [
            [manual, number.write(value)],
            [type, 'custom'],
          ]
        : value === 'group'
          ? [[type, value]]
          : [];
    });
    return xml(
      'x14:sparklineGroup',
      {
        ...Object.fromEntries(limits),
        ...writeFields(group, GROUP),
        ...(dates !== undefined && { dateAxis: true }),
        ...Object.fromEntries(show.map((what) => [SHOWN[what], true])),
      },
      Object.entries(COLORS).map(([part, name]) => writeColor(colors[part as keyof typeof COLORS], `x14:${name}`)),
      dates !== undefined && xml('xm:f', null, writeFormula(dates)),
      xml(
        'x14:sparklines', null,
        lines.map(({ source, cell }) =>
          xml('x14:sparkline', null, source && xml('xm:f', null, writeFormula(source)), xml('xm:sqref', null, cell)),
        ),
      ),
    );
  }));
}
