// Where links lead: an address, or '#' and the name of something in the document.
import type { Hyperlink } from '../text/properties.ts';
import type { OdfInput } from './context.ts';

export function linkTo(href: string, { anchor }: Pick<OdfInput, 'anchor'> = {}, title?: string): Hyperlink {
  const name = href.startsWith('#') ? decode(href.slice(1)) : undefined;
  return { ...(name === undefined ? { url: href } : { anchor: anchor?.(name) ?? name }), ...(title && { tooltip: title }) };
}
const decode = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
