// Prefixes and suffixes of text:meta-field (ODF 1.3, part 3 §4.2.2). A field is identified by both its file and its xml:id.
import { entryOf } from '../../core/entries.ts';
import { DocumentError } from '../../core/error.ts';
import type { OdfFile } from '../../core/odf/package.ts';
import { child, decodeXml, elements, parseXml, textContent, type XmlElement } from '../../core/package/xml.ts';
import type { OdtInput } from './context.ts';

interface Words {
  readonly prefix?: string;
  readonly suffix?: string;
}

// Most documents have a manifest but no fields. Read the RDF once, only when a field needs it.
const fields = new WeakMap<OdfFile, ReadonlyMap<string, Words>>();

export function metadataOf({ file, part, warn }: OdtInput, id: string): Words | undefined {
  let found = fields.get(file);
  if (!found) fields.set(file, (found = readFields(file, warn)));
  return found.get(`${part}#${id}`);
}

function readFields(file: OdfFile, warn: OdtInput['warn']): ReadonlyMap<string, Words> {
  const found = new Map<string, Words>();
  for (const name of file.names) {
    if (!name.endsWith('.rdf') && file.type(name) !== 'application/rdf+xml') continue;
    const data = file.data(name);
    if (!data?.length) continue;
    let root: XmlElement;
    try { root = parseXml(decodeXml(data)); }
    catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      warn({ message: `The RDF metadata could not be read: ${error.message}`, where: name });
      continue;
    }
    if (root.name !== 'rdf:RDF') continue;
    for (const subject of elements(root)) {
      const about = subject.attributes['rdf:about'];
      if (!about) continue;
      const prefix = literal(subject, 'odf:prefix'), suffix = literal(subject, 'odf:suffix');
      if (prefix === undefined && suffix === undefined) continue;
      let key: string;
      try {
        const { protocol, host, pathname, hash } = new URL(about, `odf:/${name}`);
        if (protocol !== 'odf:' || host || !hash || (pathname !== '/content.xml' && pathname !== '/styles.xml')) continue;
        key = pathname.slice(1) + decodeURIComponent(hash);
      } catch { continue; }
      found.set(key, { ...found.get(key), ...(prefix !== undefined && { prefix }), ...(suffix !== undefined && { suffix }) });
    }
  }
  return found;
}

function literal(subject: XmlElement, name: string): string | undefined {
  const property = child(subject, name);
  return property && property.attributes['rdf:resource'] === undefined ? textContent(property) : entryOf(subject.attributes, name);
}
