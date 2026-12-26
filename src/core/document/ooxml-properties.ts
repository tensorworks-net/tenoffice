// Title, author and the like, which every OOXML file has in three parts of docProps: core.xml (Dublin Core), app.xml and
// custom.xml. What the model has no property for goes in `extra`, but for what the application counted when it saved
// (pages, words, the titles of parts): that is stale once anything changes, and it makes them anew.
import { entryOf, setEntry } from '../entries.ts';
import type { DocumentProperties, Warning } from './document.ts';
import type { Package } from '../package/opc.ts';
import { elements, parseXml, serialize, textContent, xml, type XmlElement } from '../package/xml.ts';

type TextKey = Exclude<keyof DocumentProperties, 'custom' | 'revision'>;

const CORE: Readonly<Record<string, TextKey>> = {
  'dc:title': 'title', 'dc:subject': 'subject', 'dc:creator': 'author', 'cp:keywords': 'keywords', 'dc:description': 'description', 'dc:language': 'language',
  'cp:lastModifiedBy': 'lastAuthor', 'cp:lastPrinted': 'printed', 'dcterms:created': 'created', 'dcterms:modified': 'modified',
  'cp:category': 'category', 'cp:contentStatus': 'status',
};
const APP: Readonly<Record<string, TextKey>> = { 'ep:Template': 'template', 'ep:Manager': 'manager', 'ep:Company': 'company', 'ep:Application': 'application' };
// The property that an element of core.xml or app.xml holds.
export const propertyOf = (element: string): TextKey | undefined => entryOf(CORE, element) ?? entryOf(APP, element);
const COUNTED: ReadonlySet<string> = new Set([
  'Pages', 'Words', 'Characters', 'CharactersWithSpaces', 'Lines', 'Paragraphs', 'Slides', 'Notes', 'HiddenSlides', 'MMClips', 'PresentationFormat', 'HeadingPairs',
  'TitlesOfParts', 'HLinks', 'HyperlinksChanged', 'LinksUpToDate', 'ScaleCrop', 'SharedDoc', 'DocSecurity', 'DigSig', 'AppVersion',
].map((name) => `ep:${name}`));
const CUSTOM = '{D5CDD505-2E9C-101B-9397-08002B2CF9AE}'; // the set that custom properties are in
const DATES: ReadonlySet<string> = new Set<TextKey>(['printed', 'created', 'modified']);
const FIRST_DATE = Date.UTC(1601, 0, 1), PLAIN_DATE = /^\d{4}(-\d\d(-\d\d(T([01]\d|2[0-3]):\d\d:\d\d(\.\d+)?Z)?)?)?$/;

// The three parts, by the relationships they are found by (the second is that of ISO "strict" files).
const PARTS = {
  core: { types: ['core-properties'], name: '/docProps/core.xml', content: 'application/vnd.openxmlformats-package.core-properties+xml' },
  app: { types: ['extended-properties', 'extendedProperties'], name: '/docProps/app.xml', content: 'application/vnd.openxmlformats-officedocument.extended-properties+xml' },
  custom: { types: ['custom-properties', 'customProperties'], name: '/docProps/custom.xml', content: 'application/vnd.openxmlformats-officedocument.custom-properties+xml' },
} as const;

export const PROPERTY_RELATIONSHIPS: readonly string[] = Object.values(PARTS).flatMap(({ types }) => types);

export function readProperties(file: Package, warn?: (warning: Warning) => void): DocumentProperties {
  const load = ({ types }: { readonly types: readonly string[] }): XmlElement | undefined => {
    try {
      const part = types.map((type) => file.related('', type)).find((name) => name !== undefined);
      return part === undefined ? undefined : file.xml(part);
    } catch (error) {
      warn?.({ message: `Properties of the document could not be read: ${(error as Error).message}` });
      return undefined;
    }
  };
  const result: { -readonly [K in keyof DocumentProperties]: DocumentProperties[K] } = {};
  const left: Record<'cp:coreProperties' | 'ep:Properties' | 'op:Properties', XmlElement[]> = { 'cp:coreProperties': [], 'ep:Properties': [], 'op:Properties': [] };
  const read = (part: XmlElement | undefined, names: Readonly<Record<string, TextKey>>, rest: XmlElement[]): void => {
    for (const element of elements(part)) {
      const key = entryOf(names, element.name), text = textContent(element).trim();
      if (element.name === 'cp:revision' && /^\d+$/.test(text)) result.revision = Number(text);
      else if (key && text) result[key] = text;
      else if (!key && text && !COUNTED.has(element.name)) rest.push(element);
    }
  };
  read(load(PARTS.core), CORE, left['cp:coreProperties']);
  read(load(PARTS.app), APP, left['ep:Properties']);

  const custom: Record<string, Variant> = {};
  for (const property of elements(load(PARTS.custom), 'op:property')) {
    const variant = elements(property)[0], value = readVariant(variant), name = property.attributes['name'];
    if (!name || !variant) continue;
    if (value !== undefined) setEntry(custom, name, value);
    if (value === undefined || writeVariant(value).name !== variant.name || property.attributes['linkTarget']) {
      const { pid: _, fmtid, ...attributes } = property.attributes; // numbered anew when written
      left['op:Properties'].push({ ...property, attributes: fmtid && fmtid.toUpperCase() !== CUSTOM ? { fmtid, ...attributes } : attributes });
    }
  }
  const extra = Object.entries(left).filter(([, rest]) => rest.length).map(([name, rest]) => serialize(xml(name, null, rest))).join('');
  return { ...result, ...(Object.keys(custom).length > 0 && { custom }), ...(extra && { extra }) };
}

type Variant = string | number | boolean;

// Undefined for what is not a single value: vectors, blobs, streams.
function readVariant(element: XmlElement | undefined): Variant | undefined {
  const text = textContent(element);
  switch (element?.name.slice(3)) {
    case 'lpwstr': case 'lpstr': case 'bstr': case 'filetime': case 'date': return text;
    case 'bool': return /^\s*(true|1)\s*$/i.test(text);
    case 'i1': case 'i2': case 'i4': case 'i8': case 'int': case 'ui1': case 'ui2': case 'ui4': case 'ui8': case 'uint':
    case 'r4': case 'r8': case 'decimal': case 'cy': return Number(text) || 0;
    default: return undefined;
  }
}

const DATE_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$/;

function writeVariant(value: Variant): XmlElement {
  if (typeof value === 'boolean') return xml('vt:bool', null, String(value));
  if (typeof value === 'string') {
    const date = DATE_TIME.test(value) ? officeDate(value) : undefined;
    return xml(date ? 'vt:filetime' : 'vt:lpwstr', null, date ?? value);
  }
  return xml(Number.isInteger(value) && Math.abs(value) < 2 ** 31 ? 'vt:i4' : 'vt:r8', null, String(value));
}

// A date as Office reads it, or nothing: it refuses the whole file for one that is none or before 1601, and for a time without seconds or
// with a zone that is more than 12 hours behind Greenwich or 13 before it. OpenDocument says no zone.
function officeDate(value: string): string | undefined {
  const text = value.replace(/T\d\d:\d\d(:\d\d(\.\d+)?)?$/, '$&Z'), time = Date.parse(text);
  if (!(time >= FIRST_DATE)) return undefined;
  return PLAIN_DATE.test(text) ? text : new Date(time).toISOString().replace('.000Z', 'Z');
}

export function writeProperties(file: Package, properties: DocumentProperties): void {
  const add = ({ types, name, content }: (typeof PARTS)[keyof typeof PARTS], root: XmlElement): void => {
    if (!root.children.length) return;
    file.set(name, content, root);
    file.relate('', types[0], name);
  };
  const write = (names: Readonly<Record<string, TextKey>>): XmlElement[] => Object.entries(names).flatMap(([name, key]) => {
    const given = properties[key], value = given && DATES.has(key) ? officeDate(given) : given;
    return value ? xml(name, name.startsWith('dcterms:') ? { 'xsi:type': 'dcterms:W3CDTF' } : null, value) : [];
  });
  const extra = parseXml(`<extra>${properties.extra ?? ''}</extra>`);
  const left = (name: string): XmlElement[] => [...elements(extra, name)].flatMap((root) => [...elements(root)]);
  add(PARTS.core, xml('cp:coreProperties', null, write(CORE), properties.revision !== undefined && xml('cp:revision', null, String(properties.revision)), left('cp:coreProperties')));
  add(PARTS.app, xml('ep:Properties', null, write(APP), left('ep:Properties')));

  // A property that is still what it was goes back in the type it had.
  const custom = Object.entries(properties.custom ?? {}), before = left('op:Properties');
  const valueOf = (property: XmlElement): Variant | undefined => readVariant(elements(property)[0]);
  const same = (name: string, value: Variant) => before.find((property) => property.attributes['name'] === name && valueOf(property) === value);
  const all = [...custom.map(([name, value]) => same(name, value) ?? xml('op:property', { name }, writeVariant(value))), ...before.filter((property) => valueOf(property) === undefined)];
  add(PARTS.custom, xml('op:Properties', null, all.map(({ name, attributes, children }, i) =>
    ({ name, attributes: { fmtid: CUSTOM, ...attributes, pid: String(i + 2) }, children }))));
}
