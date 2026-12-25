// What a page says of itself in its head, as the properties of a document.
import type { DocumentProperties } from '../document/document.ts';
import { entryOf } from '../entries.ts';
import { child, elements, textContent, type XmlElement } from '../package/xml.ts';

const NAMES: Readonly<Record<string, keyof DocumentProperties>> = {
  author: 'author', keywords: 'keywords', description: 'description', subject: 'subject', generator: 'application',
  classification: 'category', changedby: 'lastAuthor', created: 'created', changed: 'modified', 'dcterms.created': 'created',
  'dcterms.modified': 'modified',
};
const DAY = /^\d{4}-\d\d-\d\d/;

export function propertiesOf(root: XmlElement): DocumentProperties {
  const head = child(root, 'head'),
    title = textContent(child(head, 'title')).replace(/\s+/g, ' ').trim(),
    found: Record<string, string> = {};
  for (const { attributes: { name = '', content = '' } } of elements(head, 'meta')) {
    const key = entryOf(NAMES, name.toLowerCase()), value = content.trim();
    if (key && value && (DAY.test(value) || (key !== 'created' && key !== 'modified'))) found[key] ??= value;
  }
  return { ...(title && { title }), ...found };
}
