// Lists to tick off. Google Docs and others say what is ticked in attributes for those who do not see it, with a picture of
// a box beside it. Here it is always a box as a form has it, before the text of its item and a blank.
import { elements, isElement, type XmlElement, type XmlNode } from '../package/xml.ts';

const isBox = ({ name, attributes: { type } }: XmlElement): boolean => name === 'input' && type?.toLowerCase() === 'checkbox';

// The box that is the first thing in an item, also with a label around it.
export function boxOf(item: XmlElement): XmlElement | undefined {
  for (const node of item.children) {
    if (typeof node === 'string' ? !node.trim() : !isElement(node)) continue;
    return typeof node === 'string' ? undefined : isBox(node as XmlElement) ? node as XmlElement : /^(?:label|span|p|div)$/.test((node as XmlElement).name) ? boxOf(node as XmlElement) : undefined;
  }
  return undefined;
}

export const hasBoxes = (source: string): boolean => /aria-checked|\bcheckbox\b/i.test(source);
export function withBoxes<T extends XmlElement>(element: T): T {
  const children = element.children.map((node) => (isElement(node) ? withBoxes(node) : node)), own = { ...element, children };
  if (element.name !== 'li') return own;
  const { 'aria-checked': ticked } = element.attributes, box = boxOf(own);
  if (box) return { ...own, children: spaced(children, box) };
  if (ticked === undefined) return own;
  const rest = children.filter((node) => !isElement(node) || node.attributes['aria-roledescription'] !== 'checkbox');
  return { ...own, children: [{ name: 'input', attributes: { type: 'checkbox', ...(ticked === 'true' && { checked: '' }) }, children: [] } as XmlElement, ' ', ...rest] };
}

const spaced = (nodes: readonly XmlNode[], box: XmlElement): XmlNode[] => nodes.flatMap((node, i): XmlNode[] => {
  if (node !== box) return [isElement(node) && [...elements(node)].length ? { ...node, children: spaced(node.children, box) } : node];
  const next = nodes[i + 1];
  return typeof next === 'string' && /^\s/.test(next) ? [node] : [node, ' '];
});
