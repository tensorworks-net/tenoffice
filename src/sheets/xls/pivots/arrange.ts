// What SpreadsheetML wants of the elements of pivot tables: that they come in its order, and that lists say how many there
// are in them.
import { isElement, type XmlElement, type XmlNode } from '../../../core/package/xml.ts';

const ORDER = [
  'location', 'pivotFields', 'rowFields', 'rowItems', 'colFields', 'colItems', 'pageFields', 'dataFields', 'formats',
  'pivotTableStyleInfo', 'filters', 'cacheSource', 'cacheFields', 'calculatedItems', 'extLst',
].map((name) => `x:${name}`);
const LISTS = new Set([...ORDER.filter((name) => name.endsWith('s')), 'x:items', 'x:sharedItems', 'x:groupItems']);

const orderOf = (node: XmlNode): number => (isElement(node) ? ORDER.indexOf(node.name) : 0);

export const arranged = (root: XmlElement): XmlElement =>
  withCounts({ ...root, children: [...root.children].sort((one, other) => orderOf(one) - orderOf(other)) });

const withCounts = (element: XmlElement): XmlElement => {
  const { name, attributes, children } = element;
  return {
    name, attributes: LISTS.has(name) && children.length ? { ...attributes, count: String(children.length) } : attributes,
    children: children.some(isElement) ? children.map((node) => (isElement(node) ? withCounts(node) : node)) : children,
  };
};
