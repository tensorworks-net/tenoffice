// The text of a shape is the same in both kinds of XML but for the names.
import { isElement, type XmlElement } from '../../core/package/xml.ts';
import type { RichText } from '../../core/text/text.ts';
import { readText as readMarks, writeText as writeMarks } from '../vsdx/text.ts';

const renamed = (element: XmlElement, from: string, to: string): XmlElement =>
  ({ ...element, name: element.name.replace(from, to), children: element.children.map((node) => (isElement(node) ? renamed(node, from, to) : node)) });

export const readText = (element: XmlElement): RichText => readMarks(renamed(element, 'vdx:', 'vis:'));
export const writeText = (text: RichText): XmlElement => renamed(writeMarks(text), 'vis:', 'vdx:');
