// Links of cells. Places in the workbook are '#Sheet1.A1' in the file.
import { parseAddress, quoteSheet, splitAddresses, toAddresses } from '../../core/odf/addresses.ts';
import type { Hyperlink } from '../../core/text/properties.ts';

// What a cell's style has it in, where the cell is no text: LibreOffice reads the second one since it has a name of its own.
export const LINKS = ['style:hyperlink', 'loext:hyperlink'] as const;

const decode = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export function linkOf(href: string, title?: string): Hyperlink {
  const at = href.indexOf('#'), more = title ? { tooltip: title } : {};
  if (at !== 0) return { url: href, ...more };
  const target = decode(href.slice(1)), place = parseAddress(target);
  return { anchor: place ? `${place.sheet === undefined ? '' : `${quoteSheet(place.sheet)}!`}${place.cells.replaceAll('$', '')}` : target, ...more };
}

export function hrefOf({ url, anchor }: Hyperlink): string {
  const place = anchor === undefined ? '' : `#${splitAddresses(toAddresses(anchor))[0]?.replace(/^\./, '') ?? anchor}`;
  return `${url ?? ''}${place}`;
}
