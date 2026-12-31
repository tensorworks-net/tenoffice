// Columns of a page or a section, including sections in a text frame or table cell.
import { amount, integer, length, round, toLength } from '../../core/odf/values.ts';
import { child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import type { SectionProps } from '../model.ts';

const MOST_COLUMNS = 45; // as for Word sections

export function readColumns(element: XmlElement | undefined): SectionProps['columns'] {
  const count = amount(element?.attributes['fo:column-count'], MOST_COLUMNS) ?? 1, gap = length(element?.attributes['fo:column-gap']) ?? 0;
  if (!element || count < 2) return undefined;
  const own = [...elements(element, 'style:column')].slice(0, count), sum = own.reduce((total, { attributes }) => total + (integer(attributes['style:rel-width']?.replace('*', '')) ?? 0), 0);
  const separator = child(element, 'style:column-sep') ? { separator: true } : {};
  const sides = own.map(({ attributes }) => ({ share: integer(attributes['style:rel-width']?.replace('*', '')) ?? 0, start: length(attributes['fo:start-indent']) ?? 0, end: length(attributes['fo:end-indent']) ?? 0 }));
  if (!sides.length || !sum) return { count, gap, ...separator };
  const gaps = sides.map(({ end }, i) => round(end + (sides[i + 1]?.start ?? 0), 2)), widths = sides.map(({ share, start, end }) => ({ share, inset: start + end }));
  return { count, gap: gaps[0] ?? gap, ...separator, ...(widths.some(({ share }) => Math.abs(share - widths[0]!.share) > sum / 500) && { widths: widths.map(({ share, inset }, i) => ({ width: share / sum, gap: i < count - 1 ? gaps[i]! : 0, inset })) }) } as SectionProps['columns'];
}

// Shares of the width become widths once that is known.
export function fitColumns(columns: SectionProps['columns'], room: number): SectionProps['columns'] {
  if (!columns?.widths) return columns;
  const own = columns.widths as readonly { readonly width: number; readonly gap: number; readonly inset?: number }[];
  return { ...columns, widths: own.map(({ width, gap, inset = 0 }) => ({ width: round(width * room - inset, 2), gap })) };
}

export function writeColumns(columns: SectionProps['columns'], room: number): XmlElement | undefined {
  if (!columns || columns.count < 2) return undefined;
  const { gap, separator, widths } = columns, count = Math.min(columns.count, MOST_COLUMNS), line = separator && xml('style:column-sep', { 'style:width': '0.5pt', 'style:color': '#000000', 'style:height': '100%', 'style:style': 'solid', 'style:vertical-align': 'top' });
  const each = widths ?? Array.from({ length: count }, () => ({ width: (room - (count - 1) * gap) / count, gap }));
  // Each has half of the gap on its sides, and that counts for its share.
  const own = each.slice(0, count).map(({ width, gap: after }, i) => ({ start: i ? each[i - 1]!.gap / 2 : 0, end: i < count - 1 ? after / 2 : 0, width }));
  return xml('style:columns', { 'fo:column-count': count, 'fo:column-gap': toLength(gap) }, line,
    own.map(({ start, end, width }) => xml('style:column', { 'style:rel-width': `${Math.max(1, Math.round((start + end + width) * 20))}*`, 'fo:start-indent': toLength(round(start, 2)), 'fo:end-indent': toLength(round(end, 2)) })));
}
