// Rich text in cells and comments: HTML as it was in 1998, with colors and fonts of its own.
import { entryOf } from '../../core/entries.ts';
import { cssColor } from '../../core/html/values.ts';
import {
  child, elements, isElement, serialize, textContent, xml, type XmlElement, type XmlNode, type XmlRaw,
} from '../../core/package/xml.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import type { Inline, RichText } from '../../core/text/text.ts';
import type { CellFont } from '../model.ts';
import { richOf, runsOf } from '../xlsx/strings.ts';
import type { StyleWriter } from './styles.ts';
import { FAMILIES } from './tables.ts';

const HTML = 'http://www.w3.org/TR/REC-html40';

// The prefix may be any, for this library does not know the namespace.
const local = (name: string): string => name.slice(name.indexOf(':') + 1);
const TAGS: Readonly<Record<string, CharacterProps>> = {
  B: { bold: true },
  I: { italic: true },
  U: { underline: 'single' },
  S: { strike: 'single' },
  Sup: { script: 'super' },
  Sub: { script: 'sub' },
};

export function readRich(data: XmlElement): string | RichText {
  if (![...elements(data)].length) return textContent(data);
  const runs: Inline[] = [];
  const walk = (element: XmlElement, props: CharacterProps): void => {
    for (const node of element.children) {
      if (typeof node === 'string') runs.push({ text: node, props });
      else if (isElement(node))
        walk(node, { ...props, ...entryOf(TAGS, local(node.name)), ...(local(node.name) === 'Font' && fontOf(node)) });
    }
  };
  walk(data, {});
  return runs.every(({ props = {} }) => !Object.keys(props).length) ? runs.map(({ text }) => text).join('') : richOf(runs);
}

function fontOf(element: XmlElement): CharacterProps {
  const own = new Map(Object.entries(element.attributes).map(([name, value]) => [local(name), value])),
    color = cssColor(own.get('Color')),
    size = Number(own.get('Size')),
    face = own.get('Face');
  const family = entryOf(FAMILIES, own.get('Family') ?? ''),
    font: CellFont = {
      ...(color && { color }),
      ...(size > 0 && { size }),
      ...(face && { font: { latin: face } }),
      ...(family && { family }),
    };
  return font as CharacterProps;
}

export function writeRich(text: RichText, attributes: Record<string, string>, styles: StyleWriter): XmlRaw {
  const content = runsOf(text).map(({ text, props }): XmlNode => {
    const { bold, italic, underline, strike, script, color, size, font } = props,
      wrap = (is: unknown, name: string, inner: XmlNode): XmlNode => (is && is !== 'none' ? xml(name, null, inner) : inner);
    const own = { 'html:Face': font?.latin, 'html:Size': size, 'html:Color': color && styles.color(color) };
    let node: XmlNode = Object.values(own).some((value) => value !== undefined) ? xml('Font', own, text) : text;
    for (const [is, name] of [
      [script === 'super', 'Sup'],
      [script === 'sub', 'Sub'],
      [strike, 'S'],
      [underline, 'U'],
      [italic, 'I'],
      [bold, 'B'],
    ] as const)
      node = wrap(is, name, node);
    return node;
  });
  return {
    raw: serialize(xml('ss:Data', { ...attributes, 'xmlns': HTML, 'xmlns:html': HTML }, content)).replaceAll('\n', '&#10;'),
  };
}

export const dataOf = (cell: XmlElement | undefined): XmlElement | undefined => child(cell, 'ss:Data');
