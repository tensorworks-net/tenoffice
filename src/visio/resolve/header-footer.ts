// What is printed above and below every page. A file has it as XML that nothing else here is made of, so that is where it stays,
// with codes for what each page puts there: `&p` for its number, `&P` for how many there are.
import { entryOf } from '../../core/entries.ts';
import { child, elements, parseXml, textContent } from '../../core/package/xml.ts';
import { dayOf } from '../formula/dates.ts';
import { formatValue } from '../formula/format.ts';
import type { VisioDocument } from '../model.ts';

export interface Thirds { readonly left?: string; readonly center?: string; readonly right?: string }
export interface HeaderFooter {
  readonly header?: Thirds;
  readonly footer?: Thirds;
  readonly headerMargin?: number;          // points from the edge of the paper. Absent: a quarter of an inch
  readonly footerMargin?: number;
  readonly font?: string;
  readonly size?: number;                  // points
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly color?: string;                 // 'RRGGBB'
}

export const DOTS = 96, INCH = 72;         // the height of the font is in dots of a screen, below zero where it is that of the letters
export const PLACES = [['header', 'left', 'HeaderLeft'], ['header', 'center', 'HeaderCenter'], ['header', 'right', 'HeaderRight'], ['footer', 'left', 'FooterLeft'], ['footer', 'center', 'FooterCenter'], ['footer', 'right', 'FooterRight']] as const;
export const ELEMENT = /<vis:HeaderFooter(?=[\s/>])(?:"[^"]*"|[^">])*?(?:\/>|>(?:(?!<vis:HeaderFooter[\s/>])[\s\S])*?<\/vis:HeaderFooter>)/; // with none inside it

const known = new WeakMap<VisioDocument, HeaderFooter>();
export function headerFooterOf(drawing: VisioDocument): HeaderFooter {
  let all = known.get(drawing);
  if (!all) known.set(drawing, all = read(drawing.extra ?? ''));
  return all;
}

function read(extra: string): HeaderFooter {
  const [text] = ELEMENT.exec(extra) ?? [], [root] = text === undefined ? [] : elements(parseXml(`<kept>${text}</kept>`));
  if (!root) return {};
  const said = (name: string): string => { const one = child(root, `vis:${name}`); return one ? textContent(one) : ''; }, inches = (name: string): number | undefined => { const value = said(name), number = Number(value); return value.trim() && number >= 0 && number < 1000 ? number * INCH : undefined; };
  const thirds = (which: 'header' | 'footer'): Thirds | undefined => { const all = PLACES.flatMap(([where, side, name]) => (where === which && said(name) ? [[side, said(name)]] : [])); return all.length ? Object.fromEntries(all) as Thirds : undefined; };
  const header = thirds('header'), footer = thirds('footer'), headerMargin = inches('HeaderMargin'), footerMargin = inches('FooterMargin');
  const { FaceName: font, Height: height, Weight: weight, Italic: italic } = child(root, 'vis:HeaderFooterFont')?.attributes ?? {}, size = Math.abs(Number(height ?? 0)) * INCH / DOTS, [, color] = /^#?([\dA-Fa-f]{6})$/.exec(root.attributes['HeaderFooterColor'] ?? '') ?? [];
  return {
    ...(header && { header }), ...(footer && { footer }), ...(headerMargin !== undefined && { headerMargin }), ...(footerMargin !== undefined && { footerMargin }),
    ...(font && { font }), ...(size > 0 && size < 1000 && { size: Math.round(size * 4) / 4 }), ...(Number(weight) >= 600 && { bold: true }), ...(italic !== undefined && italic !== '0' && { italic: true }), ...(color && { color: color.toUpperCase() }),
  };
}

export interface PrintFacts { readonly name: string; readonly number: number; readonly count: number; readonly fileName?: string; readonly now?: Date }

// With what the codes stand for. A date that nobody says is left out.
export function headerText(text: string, { name, number, count, fileName = '', now }: PrintFacts): string {
  const [, file = fileName, ending = ''] = /^(.+)(\.[^.]*)$/s.exec(fileName) ?? [], when = (picture: string): string => (now ? formatValue(dayOf(now.getFullYear(), now.getMonth() + 1, now.getDate()) + (now.getHours() * 60 + now.getMinutes()) / 1440, picture) : '');
  const codes: Readonly<Record<string, () => string>> = { p: () => String(number), P: () => String(count), n: () => name, f: () => file, e: () => ending, d: () => when('ddddd'), D: () => when('dddddd'), t: () => when('h:mm tt'), '&': () => '&' };
  return text.replace(/&([pPnfedDt&])/g, (_, code: string) => entryOf(codes, code)!());
}
