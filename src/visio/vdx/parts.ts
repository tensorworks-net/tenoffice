// A VDX keeps its windows, connections and recordsets in the drawing and the ADO rows inside each recordset.
// A package has a part for each list (MS-VSDX 2.3.3.2 and 2.3.3.10) and one for each set of rows.
// Only the saved data travels between them. Never contact the data source.
import type { KeptPart, OfficeDocument } from '../../core/document/document.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { DocumentError } from '../../core/error.ts';
import { elements, isElement, parseXml, textContent, writeXml, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { languageId } from '../languages.ts';
import { DOCUMENT_PART, relationshipOf, typeOf } from '../vsdx/names.ts';
import { WINDOWS } from '../vsdx/windows.ts';
import { localName } from './cells.ts';

type Kept = OfficeDocument['kept'];
type Warning = (message: string) => void;
const DIRECTORY = '/visio/data/';
const parts = new Map([['Windows', 'windows'], ['DataConnections', 'connections'], ['DataRecordSets', 'recordsets']]);
const bytesOf = (element: XmlElement, prefix?: string): Uint8Array =>
  new TextEncoder().encode(writeXml(element, prefix ? { prefix } : { declaration: false }));

// An ADO schema may declare its own namespaces on an ancestor of the xml element.
const declarations = (node: XmlElement) => Object.fromEntries(Object.entries(node.attributes).filter(([name]) => name.startsWith('xmlns:')));

export function keepLists(root: XmlElement, kept: Kept): Kept {
  const lists = elements(root).filter(({ name }) => parts.has(localName(name)));
  if (!lists.length) return kept;
  const files: Record<string, KeptPart> = { ...kept?.parts };
  let count = 0;
  for (const list of lists) {
    const type = parts.get(localName(list.name))!, relationships: NonNullable<KeptPart['relationships']>[number][] = [];
    const inPackage = (node: XmlElement, parent = list): XmlElement => {
      const name = localName(node.name);
      if (name === 'ADOData') {
        const rows = elements(node).find((one) => localName(one.name) === 'xml');
        if (!rows) return node;
        const id = `rId${++count}`, target = `${DIRECTORY}recordset${count}.xml`;
        const attributes = { ...declarations(root), ...declarations(list), ...declarations(parent), ...declarations(node), ...rows.attributes };
        setEntry(files, target, { type: typeOf('recordset'), data: bytesOf({ ...rows, name: 'xml', attributes }) });
        relationships.push({ id, type: 'recordset', uri: relationshipOf('recordset'), target });
        return xml('vis:Rel', { 'r:id': id });
      }
      if (name === 'PrimaryKey' && !node.attributes['ColumnNameID']) {
        return xml('vis:PrimaryKey', { ...node.attributes, ColumnNameID: textContent(node) });
      }
      if (name.includes(':')) return node;
      return { ...node, name: `vis:${name}`, children: node.children.map((child) => isElement(child) ? inPackage(child, node) : child) };
    };
    const from = { source: DOCUMENT_PART, id: `rId${type}`, type, uri: relationshipOf(type) };
    setEntry(files, type === 'windows' ? WINDOWS : `${DIRECTORY}${type}.xml`, {
      type: typeOf(type), data: bytesOf(inPackage(list), 'vis'), from, ...(relationships.length && { relationships }),
    });
  }
  return { format: 'vsdx', parts: files };
}

function parsed(part: KeptPart, warn: Warning): XmlElement | undefined {
  try { return parseXml(part.data); }
  catch (error) {
    if (!(error instanceof DocumentError)) throw error;
    warn('A saved data part could not be read');
    return undefined;
  }
}

export function inlineLists({ kept }: OfficeDocument, warn: Warning): XmlElement[] {
  const result: XmlElement[] = [];
  if (!kept) return result;
  for (const file of Object.values(kept.parts)) {
    const { from } = file;
    if (from?.source !== DOCUMENT_PART || (from.type !== 'connections' && from.type !== 'recordsets' && from.type !== 'windows')) continue;
    const prefix = from.type === 'windows' ? 'vdx' : 'vx';
    const list = parsed(file, warn);
    if (!list || parts.get(list.name.replace(/^vis:/, '')) !== from.type) continue;
    const targets = new Map(file.relationships?.filter(({ type, external }) => type === 'recordset' && !external).map(({ id, target }) => [id, target]));
    const inline = (node: XmlElement): XmlElement | undefined => {
      const name = node.name.replace(/^vis:/, '');
      if (from.type === 'recordsets' && name === 'Rel') {
        const id = node.attributes['r:id'], target = id && targets.get(id), part = target && entryOf(kept.parts, target);
        if (!part) { warn('A recordset has no saved rows to include'); return undefined; }
        const rows = parsed(part, warn);
        if (!rows) return undefined;
        if (rows.name !== 'xml') { warn('A recordset has no saved rows to include'); return undefined; }
        return xml('vx:ADOData', null, { ...rows, name: 'vdx:xml' });
      }
      if (name.includes(':')) return node;
      let attributes = node.attributes;
      if (name === 'PrimaryKey') {
        const { ColumnNameID, ...rest } = attributes;
        return xml('vx:PrimaryKey', rest, ColumnNameID ?? textContent(node));
      }
      if (name === 'DataColumn' && attributes['LangID']) {
        const id = languageId(attributes['LangID']);
        if (id !== undefined) attributes = { ...attributes, LangID: String(id) };
      }
      return { name: `${prefix}:${name}`, attributes, children: node.children.flatMap((child): XmlNode[] => {
        const one = isElement(child) ? inline(child) : child;
        return one === undefined ? [] : [one];
      }) };
    };
    const converted = inline(list);
    if (converted) result.push(converted);
  }
  return result;
}
