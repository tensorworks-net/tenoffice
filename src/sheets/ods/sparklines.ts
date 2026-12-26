// Charts within cells: calcext:sparkline-groups, which LibreOffice has beside the standard.
import type { Color } from '../../core/color.ts';
import { toAddresses, toFormula } from '../../core/odf/addresses.ts';
import { color, complexColor, length, number, toLength, words, writeComplexColor } from '../../core/odf/values.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import type { SparklineGroup } from '../model.ts';
import { rangesOf } from './conditions.ts';

const TYPES = words<SparklineGroup['type']>({ line: 'line', column: 'column', stacked: 'winLoss' });
const COLORS = ['series', 'negative', 'axis', 'markers', 'first', 'last', 'high', 'low'] as const;
const SHOWN = { markers: 'markers', high: 'high', low: 'low', first: 'first', last: 'last', negative: 'negative', axis: 'display-x-axis', hidden: 'display-hidden' } as const;
type Shown = keyof typeof SHOWN;

export function readSparklines(table: XmlElement, sheetColor: (color: Color) => Color): SparklineGroup[] {
  return [...elements(child(table, 'calcext:sparkline-groups'), 'calcext:sparkline-group')].map((element): SparklineGroup => {
    const { attributes } = element, said = (name: string): string | undefined => attributes[`calcext:${name}`];
    const lines = [...elements(child(element, 'calcext:sparklines'), 'calcext:sparkline')].map((line) => ({
      source: toFormula(line.attributes['calcext:data-range'])?.replace(/^\((.*)\)$/s, '$1') ?? '', cell: rangesOf(line.attributes['calcext:cell-address']),
    }));
    const colors = Object.fromEntries(COLORS.flatMap((part) => {
      const themed = complexColor(element, `calcext:sparkline-${part}-complex-color`), own = themed ? sheetColor(themed) : color(said(`color-${part}`));
      return own ? [[part, own]] : [];
    }));
    const show = (Object.keys(SHOWN) as Shown[]).filter((what) => said(SHOWN[what]) === 'true'), weight = length(said('line-width')), empty = said('display-empty-cells-as');
    const limit = (end: 'min' | 'max'): number | 'group' | undefined => { const type = said(`${end}-axis-type`); return type === 'custom' ? number(said(`manual-${end}`)) : type === 'group' ? type : undefined; };
    const min = limit('min'), max = limit('max');
    return {
      type: TYPES.read(said('type')) ?? 'line', lines, ...(weight !== undefined && weight !== 0.75 && { weight }), ...(Object.keys(colors).length && { colors }), ...(show.length && { show }),
      ...((empty === 'gap' || empty === 'span') && { empty }), ...(said('right-to-left') === 'true' && { rtl: true }), ...(min !== undefined && { min }), ...(max !== undefined && { max }),
    };
  });
}

export function writeSparklines(groups: readonly SparklineGroup[] = [], sheet: string, id: (index: number) => string, rgb: (color: Color) => string): XmlElement | undefined {
  if (!groups.length) return undefined;
  return xml('calcext:sparkline-groups', null, groups.map((group, i) => {
    const { type, lines, weight = 0.75, colors = {}, show = [], empty = 'zero', rtl, min, max } = group, shown = COLORS.flatMap((part) => (colors[part] ? [[part, colors[part]] as const] : []));
    const limit = (end: 'min' | 'max', value: SparklineGroup['min']): Record<string, string | number> => ({ [`calcext:${end}-axis-type`]: typeof value === 'number' ? 'custom' : value ?? 'individual', ...(typeof value === 'number' && { [`calcext:manual-${end}`]: value }) });
    return xml('calcext:sparkline-group', {
      'calcext:id': id(i), 'calcext:type': TYPES.write(type), 'calcext:line-width': toLength(weight), 'calcext:display-empty-cells-as': empty, ...Object.fromEntries(show.map((what) => [`calcext:${SHOWN[what]}`, 'true'])),
      ...limit('min', min), ...limit('max', max), 'calcext:right-to-left': rtl ? 'true' : undefined, ...Object.fromEntries(shown.map(([part, own]) => [`calcext:color-${part}`, `#${rgb(own).toLowerCase()}`])),
    }, shown.map(([part, own]) => writeComplexColor(own, `calcext:sparkline-${part}-complex-color`)),
    xml('calcext:sparklines', null, lines.map(({ source, cell }) => xml('calcext:sparkline', { 'calcext:cell-address': toAddresses(cell, sheet), 'calcext:data-range': toAddresses(source, sheet) }))));
  }));
}
