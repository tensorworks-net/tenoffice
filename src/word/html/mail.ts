// A page as a mail. The programs that show mail know much less than browsers do: some leave out what stands in the head, and
// Outlook lays out as Word does. So every element says itself how it looks, the text stands in a table as wide as a
// page, for want of anything else that gives it a width, and what they are known not to understand is said in another way.
import { entryOf } from '../../core/entries.ts';
import { split } from '../../core/html/css.ts';
import { html } from '../../core/html/write.ts';
import { isElement, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { written, type Css } from './write-look.ts';

const PIXEL = 0.75, MARGIN = '16px';
const LAYOUT = { border: '0', cellpadding: '0', cellspacing: '0' };

const cssOf = ({ attributes: { style = '' } }: XmlElement): Css => Object.fromEntries(split(style, ';').filter(Boolean).map((said) => [said.slice(0, said.indexOf(':')).trim(), said.slice(said.indexOf(':') + 1).trim()]));
const styled = (css: Css): Readonly<Record<string, string>> => (Object.keys(css).length ? { style: written(css) } : {});
const pixels = (length = ''): string | undefined => { const points = /^([\d.]+)pt$/.exec(length)?.[1]; return points === undefined ? undefined : String(Math.round(Number(points) / PIXEL)); };

// What is not understood, by element.
const CHANGES: Readonly<Record<string, (element: XmlElement, css: Css, base: Css) => Readonly<Record<string, string>>>> = {
  // Lists are indented by their margin.
  ol: ({ attributes }, css) => ({ ...attributes, ...styled(withMargin(css)) }),
  ul: ({ attributes }, css) => ({ ...attributes, ...styled(withMargin(css)) }),
  // The width that counts is the attribute.
  table: ({ attributes }, css) => ({ ...LAYOUT, ...(pixels(css['width']) && { width: pixels(css['width'])! }), ...attributes }),
  // Text in a cell does not look like what is around the table.
  td: ({ attributes }, css, base) => ({ ...attributes, ...styled({ ...base, ...css }) }),
  th: ({ attributes }, css, base) => ({ ...attributes, ...styled({ ...base, ...css }) }),
  img: ({ attributes }, { float, ...css }) => ({ border: '0', ...(float && { align: float }), ...attributes, ...styled({ ...(float && { float }), ...css, 'max-width': '100%', height: 'auto' }) }),
};
function withMargin({ margin: _, 'padding-left': left, 'padding-right': right, ...css }: Css): Css {
  return { margin: left ? `0 0 0 ${left}` : right ? `0 ${right} 0 0` : '0', padding: '0', ...css };
}

const forMail = (node: XmlNode, base: Css): XmlNode => (!isElement(node) ? node
  : { ...node, attributes: entryOf(CHANGES, node.name)?.(node, cssOf(node), base) ?? node.attributes, children: node.children.map((child) => forMail(child, base)) });

// `width` is that of the text, in points. `base`: what the text of a page looks like if it says nothing.
export function mailBody(nodes: readonly XmlNode[], base: Css, width: number, background?: string): XmlElement {
  const { 'font-family': family, 'font-size': size, color } = base, font: Css = { ...(family && { 'font-family': family }), ...(size && { 'font-size': size }), ...(color && { color }) }, wide = String(Math.round(width / PIXEL));
  const cell = (attributes: Readonly<Record<string, string>>, children: readonly XmlNode[]): XmlElement => html('tbody', null, html('tr', null, html('td', attributes, children)));
  const text = html('table', { ...LAYOUT, role: 'presentation', width: wide, style: `width:${wide}px;max-width:100%` }, cell({ align: 'left', style: written({ 'text-align': 'left', ...base }) }, nodes.map((node) => forMail(node, font)).flatMap((node) => ['\n', node])));
  return html('body', { style: written({ margin: '0', padding: '0', ...(background && { 'background-color': background }) }) },
    '\n', html('table', { ...LAYOUT, role: 'presentation', width: '100%', ...(background && { bgcolor: background }) }, cell({ align: 'center', style: `padding:${MARGIN}` }, [text])), '\n');
}
