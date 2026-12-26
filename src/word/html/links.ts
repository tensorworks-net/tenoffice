// Links to a place in the document, in a page and in the model.
import type { Hyperlink } from '../../core/text/properties.ts';

// The bookmark that every document of Word has without saying so: where it begins. In a page that is a link to '#'.
const TOP = '_top';

export function nameOfLink(href: string): string {
  const name = href.slice(1) || TOP;
  try { return decodeURIComponent(name); } catch { return name; }
}

export function hrefOf({ url, anchor }: Hyperlink): string | undefined {
  const place = anchor && `#${anchor.replace(/%(?=[\da-f]{2})/gi, '%25')}`;
  return url !== undefined ? url + (place ?? '') : anchor === TOP ? '#' : place || undefined;
}
