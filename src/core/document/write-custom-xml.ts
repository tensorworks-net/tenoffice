// MS-OSHARED 2.3.6. The names of the substorages are local to the file. A binding
// names the item by the GUID in its Properties stream.
import { toBase64 } from '../base64.ts';
import { newGuid } from '../drawing/edit/ids.ts';
import { entryOf } from '../entries.ts';
import { writeGuid, type CfbSource } from '../package/cfb.ts';
import { writeXml, xml } from '../package/xml.ts';
import { CUSTOM_XML_PROPERTIES, customXmlId } from './custom-xml.ts';
import type { OfficeDocument } from './document.ts';

// Office encodes each GUID in base64 with a case-insensitive alphabet. Checked
// against binary files from PowerPoint 16, including the identifier in the test.
const FROM = 'abcdefghijklmnopqrstuvwxyz0123456789+/', TO = '012345ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞß';
const storageName = (id: string): string => toBase64(writeGuid(id)).replace(/[a-z0-9+/]/g, (c) => TO[FROM.indexOf(c)]!);

export function writeCustomXml(kept: OfficeDocument['kept']): readonly (readonly [string, CfbSource])[] {
  if (!kept) return [];
  const items: [string, CfbSource][] = [], used = new Set<string>(), seen = new Set<Uint8Array>();
  for (const { from, data, relationships } of Object.values(kept.parts)) {
    if (from?.type !== 'customXml' || !data.length) continue;
    const link = relationships?.find(({ type, external }) => !external && type === 'customXmlProps');
    const part = link && entryOf(kept.parts, link.target);
    const source = part?.type === CUSTOM_XML_PROPERTIES ? part.data : undefined;
    // OOXML allows an item without properties. The compound file requires both
    // streams, and two items referring to the same properties need distinct IDs.
    let id = source && !seen.has(source) && customXmlId(source);
    if (source) seen.add(source);
    let properties: Uint8Array;
    if (source && id && !used.has(id)) {
      properties = source;
    } else {
      id = newGuid();
      properties = new TextEncoder().encode(writeXml(xml('ds:datastoreItem', { 'ds:itemID': id })));
    }
    used.add(id);
    items.push([storageName(id), { entries: [['Item', data], ['Properties', properties]] }]);
  }
  return items.length ? [['MsoDataStore', { entries: items }]] : [];
}
