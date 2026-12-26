// Title, author and the like of OpenDocument files: <office:meta>, which is in meta.xml or, in a flat file, in the
// document itself. What the model has no property for goes in `extra`, but for what the application counted when it saved.
import { entryOf, setEntry } from '../entries.ts';
import type { DocumentProperties } from './document.ts';
import { child, elements, isElement, parseXml, serialize, textContent, xml, type XmlElement } from '../package/xml.ts';

type TextKey = Exclude<keyof DocumentProperties, 'custom' | 'revision' | 'extra'>;

const META: Readonly<Record<string, TextKey>> = {
  'dc:title': 'title', 'dc:subject': 'subject', 'dc:description': 'description', 'dc:language': 'language',
  'meta:initial-creator': 'author', 'dc:creator': 'lastAuthor', 'meta:generator': 'application',
  'meta:creation-date': 'created', 'dc:date': 'modified', 'meta:print-date': 'printed',
};
const NO_DATE = /^0+-0+-0+/; // that some files have for one that is not known
// OpenDocument has no place for these. LibreOffice puts them among the user-defined ones under these names.
const USER_DEFINED: Readonly<Record<string, TextKey>> = { Company: 'company', Manager: 'manager', category: 'category', contentStatus: 'status' };

// From <office:meta>, or the element it is in.
export function readOdfProperties(root: XmlElement | undefined): DocumentProperties {
  const meta = root?.name === 'office:meta' ? root : child(root, 'office:meta');
  const result: { -readonly [K in keyof DocumentProperties]: DocumentProperties[K] } = {};
  const keywords: string[] = [], extra: XmlElement[] = [], custom: Record<string, string | number | boolean> = {};
  for (const element of elements(meta)) {
    const text = textContent(element).trim(), key = entryOf(META, element.name);
    if (key) {
      if (text && !NO_DATE.test(text)) result[key] = text;
    } else if (element.name === 'meta:keyword') {
      if (text) keywords.push(text);
    } else if (element.name === 'meta:editing-cycles') {
      if (/^\d+$/.test(text)) result.revision = Number(text);
    } else if (element.name === 'meta:user-defined') {
      const name = element.attributes['meta:name'], known = name === undefined ? undefined : entryOf(USER_DEFINED, name);
      const value = readValue(element.attributes['meta:value-type'], textContent(element));
      if (known && typeof value === 'string' && value) result[known] = value;
      else if (name) setEntry(custom, name, value);
    } else if (element.name === 'meta:template') {
      const title = element.attributes['xlink:title'];
      if (title) result.template = title;
      const { 'xlink:role': _, ...attributes } = element.attributes; // that some wrote, but is not allowed
      if (attributes['xlink:href']) extra.unshift({ ...element, attributes }); // first, as it is written
    } else if (element.name !== 'meta:document-statistic' && (element.name !== 'meta:editing-duration' || DURATION.test(text))) extra.push(element);
  }
  return {
    ...result,
    ...(keywords.length > 0 && { keywords: keywords.join(', ') }),
    ...(Object.keys(custom).length > 0 && { custom }),
    ...(extra.length > 0 && { extra: serialize(xml('office:meta', null, extra)) }),
  };
}

function readValue(type: string | undefined, text: string): string | number | boolean {
  if (type === 'boolean') return text.trim() === 'true';
  const number = type === 'float' && text.trim() ? Number(text) : NaN;
  return Number.isNaN(number) ? text : number;
}

const DATE = /^\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\d([.,]\d+)?(Z|[+-]\d\d:\d\d)?)?$/;
const DURATION = /^-?P(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?$/;

function writeValue(name: string, value: string | number | boolean): XmlElement {
  const type = typeof value === 'number' ? 'float' : typeof value === 'boolean' ? 'boolean' : DATE.test(value) ? 'date' : DURATION.test(value) ? 'time' : 'string';
  return xml('meta:user-defined', { 'meta:name': name, 'meta:value-type': type }, String(value));
}

// Programs read files by who wrote them, with allowances for the mistakes of each: so a file says that it is ours.
const GENERATOR = 'Tenoffice';

// The <office:meta> element.
export function writeOdfProperties(properties: DocumentProperties): XmlElement {
  const isDate = (name: string): boolean => name.endsWith('date');
  const texts = Object.entries(META).flatMap(([name, key]) => {
    const value = key === 'application' ? GENERATOR : properties[key];
    return value && (!isDate(name) || DATE.test(value)) ? xml(name, null, value) : [];
  });
  const keywords = (properties.keywords ?? '').split(',').map((keyword) => keyword.trim()).filter(Boolean);
  const kept = child(parseXml(`<extra>${properties.extra ?? ''}</extra>`), 'office:meta')?.children.filter(isElement) ?? [];
  // A template that is still the same keeps its address.
  const isTemplate = (element: XmlElement): boolean => element.name === 'meta:template';
  const template = kept.find((element) => isTemplate(element) && (element.attributes['xlink:title'] ?? '') === (properties.template ?? ''))
    ?? (properties.template && xml('meta:template', { 'xlink:type': 'simple', 'xlink:actuate': 'onRequest', 'xlink:title': properties.template, 'xlink:href': '' }));
  return xml('office:meta', null,
    texts,
    keywords.map((keyword) => xml('meta:keyword', null, keyword)),
    properties.revision !== undefined && xml('meta:editing-cycles', null, String(properties.revision)),
    template || null,
    kept.filter((element) => !isTemplate(element)),
    Object.entries(USER_DEFINED).map(([name, key]) => properties[key] && writeValue(name, properties[key])).filter((element) => typeof element === 'object'),
    Object.entries(properties.custom ?? {}).map(([name, value]) => writeValue(name, value)));
}
