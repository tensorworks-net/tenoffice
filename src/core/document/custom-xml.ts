// Office's custom XML data store (MS-OSHARED 2.3.6). A substorage is one XML document and
// the properties that identify it to fields and content controls. Both streams can go into
// OOXML unchanged, including source prefixes and processing instructions.
import { entryOf, setEntry } from '../entries.ts';
import { DocumentError } from '../error.ts';
import { findStorage, readStream, type CfbStorage } from '../package/cfb.ts';
import { decodeXml, parseXml, scanXml, writeXml, type XmlElement } from '../package/xml.ts';
import type { KeptPart, Warning } from './document.ts';

export const CUSTOM_XML_PROPERTIES = 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml';

export interface CustomXmlItem { readonly data?: Uint8Array; readonly properties?: Uint8Array }

function metadata(properties: Uint8Array, repair: boolean): { id: string; properties: Uint8Array } | undefined {
  let root: XmlElement;
  try { root = parseXml(properties); }
  catch (error) {
    if (!(error instanceof DocumentError)) throw error;
    if (!repair) return undefined;
    // Some legacy Office files repeat the opening tag of the schema reference list.
    const original = decodeXml(properties), corrected = original.replace(/<ds:schemaRefs>\s*<ds:schemaRefs>/, '<ds:schemaRefs>');
    if (corrected === original) return undefined;
    root = parseXml(corrected);
    properties = new TextEncoder().encode(writeXml(root));
  }
  const id = root.name === 'ds:datastoreItem' && root.attributes['ds:itemID'];
  return id && /^\{[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\}$/i.test(id) ? { id: id.toUpperCase(), properties } : undefined;
}

export const customXmlId = (properties: Uint8Array): string | undefined => metadata(properties, false)?.id;

function itemOf({ data, properties }: CustomXmlItem): { id: string; properties: Uint8Array; data: Uint8Array } | undefined {
  if (!data || !properties) return undefined;
  try {
    const info = metadata(properties, true);
    if (!info) return undefined;
    // Large datasets have no need of a second copy as a tree.
    let found = false;
    scanXml(decodeXml(data), { open() { found = true; }, close() {} });
    if (found) return { ...info, data };
  } catch (error) {
    if (!(error instanceof DocumentError)) throw error;
  }
  return undefined;
}

function* itemsOf(file: CfbStorage): Generator<CustomXmlItem> {
  const store = findStorage(file, 'MsoDataStore');
  if (store) for (const storage of store.entries.values()) {
    if (!('entries' in storage)) continue;
    const data = readStream(storage, 'Item'), properties = readStream(storage, 'Properties');
    yield { ...(data && { data }), ...(properties && { properties }) };
  }
}

export function readCustomXml(file: CfbStorage, source: string, warn?: (warning: Warning) => void): Record<string, KeptPart> {
  return customXmlOf(itemsOf(file), source, warn);
}

export function customXmlOf(items: Iterable<CustomXmlItem>, source: string, warn: (warning: Warning) => void = () => {}): Record<string, KeptPart> {
  const parts: Record<string, KeptPart> = {}, ids = new Set<string>();
  for (const sourceItem of items) {
    const item = itemOf(sourceItem);
    if (!item || ids.has(item.id)) {
      warn({ message: 'A custom XML item is damaged or has a duplicate ID' });
      continue;
    }
    const { data, properties, id } = item;
    ids.add(id);
    const name = `/customXml/item${ids.size}.xml`, target = `/customXml/itemProps${ids.size}.xml`;
    const from = { source, id: `rIdCustomXml${ids.size}`, type: 'customXml' };
    setEntry(parts, name, { type: 'application/xml', data, from, relationships: [{ id: 'rId1', type: 'customXmlProps', target }] });
    setEntry(parts, target, { type: CUSTOM_XML_PROPERTIES, data: properties });
  }
  return parts;
}

// The portable parts of a binary document's kept data, for an OOXML writer.
export function customXmlParts(parts: Readonly<Record<string, KeptPart>>): Record<string, KeptPart> {
  const result: Record<string, KeptPart> = {};
  for (const [name, part] of Object.entries(parts)) {
    if (part.from?.type !== 'customXml') continue;
    setEntry(result, name, part);
    for (const { type, target, external } of part.relationships ?? []) {
      const properties = !external && type === 'customXmlProps' && entryOf(parts, target);
      if (properties && properties.type === CUSTOM_XML_PROPERTIES) setEntry(result, target, properties);
    }
  }
  return result;
}
