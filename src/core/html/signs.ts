// The signs of lists that Word and PowerPoint write as text before a paragraph, for those that know no lists: '1.', or '·' in Symbol.
import { elements, textContent, type XmlElement } from '../package/xml.ts';
import { cssFonts, cssLength } from './values.ts';

export interface WrittenSign {
  readonly sign: string;
  readonly font?: string | undefined;
  readonly size?: number | undefined;
  readonly kind?: string;                  // PowerPoint's: 'bullet', or 'numbullet3,1' with the number of the scheme and that of its first paragraph
}

const said = (style: string, name: string): string | undefined => new RegExp(`(?:^|;)\\s*${name}:([^;]+)`, 'i').exec(style)?.[1]?.trim();
export const isWordSign = (own: Readonly<Record<string, string>>): boolean => /^ignore$/i.test(own['mso-list'] ?? '');
export const isSlideSign = (own: Readonly<Record<string, string>>): boolean => /^"?(?:num)?bullet/i.test(own['mso-special-format'] ?? '');

export function wordSign(element: XmlElement, font?: string): WrittenSign | undefined {
  for (const inner of elements(element)) {
    const { style = '' } = inner.attributes, family = said(style, 'font-family'), own = family === undefined ? font : cssFonts(family)[0] ?? font;
    if (/mso-list:\s*ignore/i.test(style)) return { sign: textContent(inner), font: own };
    const found = wordSign(inner, own);
    if (found) return found;
  }
  return undefined;
}

// It is the first thing in its paragraph, a few elements deep.
export function slideSign(element: XmlElement): WrittenSign | undefined {
  let size: number | undefined, [inner] = elements(element);
  for (let depth = 0; inner?.name === 'span' && depth < 4; depth++, [inner] = elements(inner)) {
    const { style = '' } = inner.attributes, kind = /mso-special-format:\s*"?((?:num)?bullet[^;"]*)/i.exec(style)?.[1], family = said(style, 'font-family');
    size = cssLength(said(style, 'font-size')) ?? size;
    if (kind) return { sign: textContent(inner).trim(), kind: kind.replace('\\', ''), font: family === undefined ? undefined : cssFonts(family)[0], size };
  }
  return undefined;
}
