// The text of drawings as elements of a page, for the clipboard. What the styles of a document add to it is asked for.
import { resolveColor, toHex, type Color, type ColorContext } from '../../color.ts';
import { cssString, html } from '../../html/write.ts';
import { safeLink } from '../../links.ts';
import type { XmlElement, XmlNode } from '../../package/xml.ts';
import type { CharacterProps, ParagraphProps } from '../../text/properties.ts';
import { isParagraph, type Paragraph, type RichText } from '../../text/text.ts';
import type { Theme } from '../theme.ts';

export interface TextLooks {
  readonly paragraph: (paragraph: Paragraph) => ParagraphProps; // with what it gets from styles
  readonly character: (paragraph: Paragraph, props: CharacterProps) => CharacterProps;
  readonly theme: Pick<Theme, 'major' | 'minor'>;
  readonly colors: ColorContext;
}

interface Line {
  readonly paragraph: Paragraph;
  readonly look: ParagraphProps;
  readonly node: (tag: string) => XmlElement;
}

export const cssColor = (color: Color, colors: ColorContext): string => {
  const rgba = resolveColor(color, colors);
  return rgba[3] < 1 ? `rgba(${rgba.map((value, i) => (i < 3 ? Math.round(value) : Math.round(value * 1000) / 1000)).join(',')})` : `#${toHex(rgba)}`;
};

// `tag`: what a paragraph is there, if it is not in a list.
export function textNodes({ blocks }: RichText, looks: TextLooks, tag = 'p'): XmlNode[] {
  const lines = blocks.filter(isParagraph).map((paragraph): Line => {
    const look = looks.paragraph(paragraph), style = ['margin:0', ...(look.align && /^(?:center|right|justify)$/.test(look.align) ? [`text-align:${look.align}`] : [])].join(';');
    const spans = paragraph.content.map(({ text = '', embed, props }): XmlNode => spanOf(embed ? String((embed as { text?: unknown }).text ?? '') : text, looks.character(paragraph, props), looks));
    return { paragraph, look, node: (name) => html(name, { style, ...(look.rtl && { dir: 'rtl' }) }, spans.length ? spans : [html('br')]) };
  });
  const nodes: XmlNode[] = [];
  for (let i = 0; i < lines.length;) {
    if (!isListed(lines[i]!)) { nodes.push(lines[i++]!.node(tag)); continue; }
    let end = i;
    while (end < lines.length && isListed(lines[end]!)) end++;
    nodes.push(...listNodes(lines.slice(i, end), 0));
    i = end;
  }
  return nodes;
}

const isListed = ({ look, paragraph }: Line): boolean => paragraph.content.length > 0 && look.bullet?.type !== undefined && look.bullet.type !== 'none';
const levelOf = ({ paragraph }: Line): number => paragraph.props.level ?? 0;
const TYPES: readonly (readonly [RegExp, string])[] = [[/^alphaLc/, 'lower-alpha'], [/^alphaUc/, 'upper-alpha'], [/^romanLc/, 'lower-roman'], [/^romanUc/, 'upper-roman']];

// Lists of lists: what is deeper stands in the item before it.
function listNodes(lines: readonly Line[], level: number): XmlElement[] {
  const nodes: XmlElement[] = [];
  let items: XmlElement[] = [], tag = '', type = '', start = 1;
  const close = (): void => { if (items.length) nodes.push(html(tag, { ...(type && { style: `list-style-type:${type}` }), ...(start > 1 && { start }) }, items)); items = []; };
  for (let i = 0; i < lines.length;) {
    let end = i + 1;
    const line = lines[i]!, isDeeper = levelOf(line) > level;
    while (end < lines.length && levelOf(lines[end]!) > level) end++;
    if (isDeeper) { const inner = listNodes(lines.slice(i, end), level + 1); if (items.length) items.push(html('li', { style: 'list-style-type:none' }, inner)); else nodes.push(...inner); i = end; continue; }
    const bullet = line.look.bullet!, isNumber = bullet.type === 'number', now = isNumber ? 'ol' : 'ul', kind = isNumber ? TYPES.find(([scheme]) => scheme.test(bullet.scheme ?? ''))?.[1] ?? '' : '';
    if (now !== tag || kind !== type) { close(); tag = now; type = kind; start = bullet.start ?? 1; }
    const item = line.node('li');
    items.push(end > i + 1 ? { ...item, children: [...item.children, ...listNodes(lines.slice(i + 1, end), level + 1)] } : item);
    i = end;
  }
  close();
  return nodes;
}

function spanOf(text: string, look: CharacterProps, { theme, colors }: TextLooks): XmlNode {
  const latin = look.font?.latin, family = latin?.startsWith('+mj') ? theme.major.latin : latin?.startsWith('+mn') ? theme.minor.latin : latin;
  const lines = [...(look.underline && look.underline !== 'none' ? ['underline'] : []), ...(look.strike && look.strike !== 'none' ? ['line-through'] : [])];
  const style = [
    ...(family ? [`font-family:${cssString(family)}`] : []), ...(look.size ? [`font-size:${look.size}pt`] : []), ...(look.bold ? ['font-weight:bold'] : []), ...(look.italic ? ['font-style:italic'] : []),
    ...(look.color ? [`color:${cssColor(look.color, colors)}`] : []), ...(look.highlight ? [`background-color:${cssColor(look.highlight, colors)}`] : []), ...(lines.length ? [`text-decoration:${lines.join(' ')}`] : []),
    ...(look.script === 'super' || look.script === 'sub' ? [`vertical-align:${look.script}`] : []),
  ].join(';');
  const pieces = text.split('\v').flatMap((piece, i): XmlNode[] => [...(i ? [html('br')] : []), ...(piece ? [piece] : [])]), span = html('span', style ? { style } : null, pieces), url = look.link?.url;
  return url && safeLink(url) ? html('a', { href: url }, span) : span;
}
