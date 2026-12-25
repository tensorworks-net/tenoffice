// Formulas in pivot tables name fields, and items in them, by their places in a list that is with the formula. While it is
// read or written, such a name is a word that says the place; here it becomes the name, and the other way around.
import { child, elements, isElement, type XmlElement } from '../../core/package/xml.ts';
import { escape, isYes, unescape } from '../xlsx/fields.ts';

// Where these are in the element of the formula. SpreadsheetML has none for them, so these are without its prefix.
export const NAMES = 'pivotNames';

export const nameAt = (index: number): string => `_PivotName_${index}_`;
const PLACE = /_PivotName_(\d+)_/g;
export const placeOf = (name: string): number | undefined => {
  const found = /^_PivotName_(\d+)_$/.exec(name);
  return found ? Number(found[1]) : undefined;
};

const quoted = (name: string): string =>
  (/^[\p{L}_\\][\p{L}\p{N}_.\\]*$/u.test(name) && !/^[A-Z]{1,3}\d+$/i.test(name) ? name : `'${name.replaceAll("'", "''")}'`);

interface Field { readonly name: string; readonly items: readonly string[]; readonly calculated: ReadonlySet<number> }
const fieldsOf = (root: XmlElement): Field[] => elements(child(root, 'x:cacheFields'), 'x:cacheField').map((field) => ({
  name: unescape(field.attributes['name'] ?? ''),
  items: elements(child(field, 'x:sharedItems')).map(({ attributes }) => unescape(attributes['v'] ?? '')),
  calculated: new Set(elements(child(field, 'x:sharedItems')).flatMap(({ attributes: { f } }, i) => (isYes(f) ? [i] : []))),
}));

// Fields and items that are calculated, wherever they are in the element.
const mapFormulas = (element: XmlElement, change: (element: XmlElement) => XmlElement): XmlElement => ({
  ...element,
  children: element.children.map((node) => {
    if (!isElement(node)) return node;
    if (node.name === 'x:cacheFields' || node.name === 'x:calculatedItems') return mapFormulas(node, change);
    return node.attributes['formula'] === undefined ? node : change(node);
  }),
});

export function withNames(root: XmlElement): XmlElement {
  const fields = fieldsOf(root);
  return mapFormulas(root, (element) => {
    const names = elements(child(element, NAMES)).map((name) => textOf(name, fields));
    return {
      ...element,
      attributes: {
        ...element.attributes,
        formula: element.attributes['formula']!.replace(PLACE, (_, index: string) => escape(names[Number(index)] ?? '#NAME?')),
      },
      children: element.children.filter((node) => !isElement(node) || node.name !== NAMES),
    };
  });
}

function textOf(name: XmlElement, fields: readonly Field[]): string {
  const { field, isMissing } = name.attributes, pair = child(name, 'pairs', 'pair')?.attributes;
  if (pair) {
    const found = fields[Number(pair['field'])], index = Number(pair['item']), item = found?.items[index];
    if (!found) return '#NAME?';
    if (isYes(pair['isPosition'])) return `${quoted(found.name)}[${isYes(pair['isRelative']) && index >= 0 ? '+' : ''}${index}]`;
    return item === undefined ? '#NAME?' : `${quoted(found.name)}[${quoted(item)}]`;
  }
  const found = isYes(isMissing) ? undefined : fields[Number(field)];
  return found ? quoted(found.name) : '#NAME?';
}

// A text, or a name with an item, or without one if it is no function.
const NAME = /"(?:[^"]|"")*"|('(?:[^']|'')+'|[\p{L}_\\][\p{L}\p{N}_.\\]*)(?:\[('(?:[^']|''){1,255}'|[^\]]{0,255})\])?(?!\s*\()/gu;
const unquoted = (text: string): string => (text.startsWith("'") ? text.slice(1, -1).replaceAll("''", "'") : text);

export function withPlaces(root: XmlElement): XmlElement {
  const fields = fieldsOf(root);
  const indexOf = (texts: readonly string[], text: string): number =>
    texts.findIndex((one) => one.toLowerCase() === text.toLowerCase());
  return mapFormulas(root, (element) => {
    const names: XmlElement[] = [];
    const itemOf = (field: number, item: string): XmlElement => {
      const position = /^([+-]?)\d+$/.exec(item), at = position ? Number(item) : indexOf(fields[field]!.items, unquoted(item));
      const pair = {
        field: String(field), item: String(at), ...(position && { isPosition: '1', ...(position[1] && { isRelative: '1' }) }),
        ...(!position && fields[field]!.calculated.has(at) && { isCalculated: '1' }),
      };
      return {
        name: 'name', attributes: { field: '-1' },
        children: [{ name: 'pairs', attributes: {}, children: [{ name: 'pair', attributes: pair, children: [] }] }],
      };
    };
    const formula = unescape(element.attributes['formula']!).replace(NAME, (
      all, name: string | undefined, item: string | undefined,
    ) => {
      const field = name === undefined ? -1 : indexOf(fields.map((one) => one.name), unquoted(name));
      if (field < 0) return all;
      return nameAt(names.push(item === undefined ? { name: 'name', attributes: { field: String(field) }, children: [] }
        : itemOf(field, item)) - 1);
    });
    return {
      ...element, attributes: { ...element.attributes, formula: escape(formula) },
      children: [{ name: NAMES, attributes: {}, children: names }, ...element.children],
    };
  });
}
