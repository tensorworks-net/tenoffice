// Links of cells. Places in the workbook are '#Sheet1.A1' in the file.
import { parseAddress, quoteSheet, splitAddresses, toAddresses } from '../../core/odf/addresses.ts';
import type { Hyperlink } from '../../core/text/properties.ts';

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
