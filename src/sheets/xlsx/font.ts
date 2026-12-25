// Fonts of cells (CT_Font), of runs in them (CT_RPrElt) and in conditional formats: the same children in another order.
import type { UnderlineStyle } from '../../core/text/properties.ts';
import { attribute, child, elements, parseXml, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CellFont } from '../model.ts';
import { inOrder } from './extra.ts';
import { escapeInline, number, readColor, unescape, words, writeColor } from './fields.ts';

const SCRIPT = words(['normal', 'super', 'sub'], { normal: 'baseline', super: 'superscript', sub: 'subscript' });
// The order Excel writes. The schema allows any for fonts, and this one for runs.
const ORDER = [
  'x:rFont', 'x:charset', 'x:family', 'x:b', 'x:i', 'x:strike', 'x:outline', 'x:shadow', 'x:condense', 'x:extend', 'x:color',
  'x:sz', 'x:u', 'x:vertAlign', 'x:name', 'x:scheme',
];

export function readFont(element: XmlElement | undefined, nameElement = 'x:name'): CellFont {
  if (!element) return {};
  const value = (name: string): string | undefined => attribute(child(element, name), 'val');
  const yes = (name: string): boolean | undefined => {
    const found = child(element, name);
    return found && !['0', 'false', 'off'].includes(found.attributes['val'] ?? '1');
  };
  const size = number.read(value('x:sz') ?? ''),
    color = readColor(child(element, 'x:color')),
    family = number.read(value('x:family') ?? '');
  const charset = number.read(value('x:charset') ?? ''),
    scheme = value('x:scheme'),
    script = SCRIPT.read(value('x:vertAlign') ?? '');
  const line = child(element, 'x:u') && (value('x:u') ?? 'single'), strike = yes('x:strike'), name = value(nameElement);
  const flags = Object.entries({
    bold: yes('x:b'),
    italic: yes('x:i'),
    outline: yes('x:outline'),
    shadow: yes('x:shadow'),
  }).filter(([, is]) => is !== undefined);
  return {
    ...(name && { font: { latin: unescape(name) } }),
    ...(size !== undefined && { size }),
    ...Object.fromEntries(flags),
    ...(strike !== undefined && { strike: strike ? 'single' as const : 'none' as const }),
    ...(line && { underline: line.replace('Accounting', '') as UnderlineStyle }),
    ...(line?.endsWith('Accounting') && { accounting: true }),
    ...(color && { color }),
    ...(script && { script }),
    ...((scheme === 'major' || scheme === 'minor') && { scheme }),
    ...(family !== undefined && { family }),
    ...(charset !== undefined && { charset }),
  };
}

// `extra` has children that go before those of the same name.
export function writeFont(font: CellFont, name = 'x:font', nameElement = 'x:name', extra?: string): XmlElement {
  const {
    bold, italic, strike, outline, shadow, underline, accounting, color, size, script, font: names, family, charset, scheme,
  } = font;
  const flag = (element: string, is: boolean | undefined): XmlElement | undefined =>
    is === undefined ? undefined : xml(element, is ? null : { val: 0 });
  const value = (element: string, val: string | number | undefined): XmlElement | undefined =>
    val === undefined ? undefined : xml(element, { val });
  const line =
    underline === undefined
      ? undefined
      : ['none', 'single', 'double'].includes(underline)
        ? underline
        : /double/i.test(underline)
          ? 'double'
          : 'single';
  const more = extra ? [...elements(parseXml(`<extra>${extra}</extra>`))] : [],
    given = new Set(more.map((element) => element.name));
  const own = [
    flag('x:b', bold),
    flag('x:i', italic),
    flag('x:strike', strike === undefined ? undefined : strike !== 'none'),
    flag('x:outline', outline),
    flag('x:shadow', shadow),
    line &&
      (line === 'single' && !accounting
        ? xml('x:u')
        : value('x:u', line === 'none' ? line : line + (accounting ? 'Accounting' : ''))),
    value('x:vertAlign', script && SCRIPT.write(script)),
    value('x:sz', size),
    writeColor(color),
    value(nameElement, names?.latin === undefined ? undefined : escapeInline(names.latin)),
    value('x:family', family),
    value('x:charset', charset),
    value('x:scheme', scheme),
  ].filter((element): element is XmlElement => Boolean(element));
  return xml(name, null, inOrder([...own.filter((element) => !given.has(element.name)), ...more], ORDER));
}

// Some of an element's children as text to keep.
export const keptChildren = (element: XmlElement, names: readonly (string | false | undefined | '')[]): string =>
  inOrder([...elements(element)].filter((inner) => names.includes(inner.name)), ORDER).map(serialize).join('');
