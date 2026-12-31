// VDX stores windows, validation rules, solutions and data in the drawing. A package has a part
// for each list, plus one for each solution and each set of ADO rows (MS-VSDX 2.3.3).
// Only the saved data travels between them. Never contact the data source.
import type { KeptPart, OfficeDocument } from '../../core/document/document.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { DocumentError } from '../../core/error.ts';
import { child, elements, isElement, parseXml, textContent, writeXml, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { languageId, languageTag } from '../languages.ts';
import type { Row, VisioPage, VisioShape } from '../model.ts';
import { withRowKeys } from '../vsdx/ado.ts';
import { DOCUMENT_PART, relationshipOf, typeOf } from '../vsdx/names.ts';
import { WINDOWS } from '../vsdx/windows.ts';
import { localName } from './cells.ts';

type Kept = OfficeDocument['kept'];
type Warning = (message: string) => void;
const DIRECTORY = '/visio/data/';
const parts = new Map([['Windows', 'windows'], ['DataConnections', 'connections'], ['DataRecordSets', 'recordsets'], ['Validation', 'validation']]);
const VALIDATION = '/visio/validation.xml', SOLUTIONS = '/visio/solutions/';
const bytesOf = (element: XmlElement, prefix?: string): Uint8Array =>
  new TextEncoder().encode(writeXml(element, prefix ? { prefix } : { declaration: false }));

// An ADO schema may declare its own namespaces on an ancestor of the xml element.
const declarations = (node: XmlElement) => Object.fromEntries(Object.entries(node.attributes).filter(([name]) => name.startsWith('xmlns:')));

// SolutionXML and its unqualified children inherit the drawing namespace in VDX.
// In a separate solution part they have no namespace. Leave custom namespaces alone.
function separate(node: XmlElement): XmlElement {
  if (!node.name.startsWith('vdx:')) return node;
  return { ...node, name: node.name.slice(4), children: node.children.map((one) => isElement(one) ? separate(one) : one) };
}

export function keepLists(root: XmlElement, kept: Kept): Kept {
  const lists = elements(root).filter(({ name }) => parts.has(localName(name)));
  const solutions = elements(root).filter(({ name }) => localName(name) === 'SolutionXML');
  if (!lists.length && !solutions.length) return kept;
  const files: Record<string, KeptPart> = { ...kept?.parts };
  if (solutions.length) {
    // Each solution owns its payload's namespace. Preserve both the wrapper and its XML as one part.
    const relationships = solutions.map((node, i) => {
      const target = `${SOLUTIONS}solution${i + 1}.xml`, id = `rId${i + 1}`;
      const attributes = { ...declarations(root), ...node.attributes };
      setEntry(files, target, { type: typeOf('solution'), data: bytesOf({ ...separate(node), attributes }) });
      return { id, type: 'solution', uri: relationshipOf('solution'), target };
    });
    const list = xml('vis:Solutions', { 'xml:space': 'preserve' }, solutions.map((node, i) =>
      xml('vis:Solution', { Name: node.attributes['Name'] ?? '' }, xml('vis:Rel', { 'r:id': relationships[i]!.id }))));
    const from = { source: DOCUMENT_PART, id: 'rIdSolutions', type: 'solutions', uri: relationshipOf('solutions') };
    setEntry(files, `${SOLUTIONS}solutions.xml`, { type: typeOf('solutions'), data: bytesOf(list, 'vis'), from, relationships });
  }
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
      if (name === 'DataColumn' && /^\d+$/.test(node.attributes['LangID'] ?? '')) {
        const tag = languageTag(Number(node.attributes['LangID']), 'Property');
        if (tag) node = { ...node, attributes: { ...node.attributes, LangID: tag } };
      }
      const converted = { ...node, name: `vis:${name}`, children: node.children.map((child) => isElement(child) ? inPackage(child, node) : child) };
      if (name === 'DataRecordSet' && child(converted, 'vis:PrimaryKey')) {
        const ado = elements(node).find((one) => localName(one.name) === 'ADOData');
        const rows = elements(ado).find((one) => localName(one.name) === 'xml');
        if (rows) return withRowKeys(converted, rows);
      }
      return converted;
    };
    const from = { source: DOCUMENT_PART, id: `rId${type}`, type, uri: relationshipOf(type) };
    setEntry(files, type === 'windows' ? WINDOWS : type === 'validation' ? VALIDATION : `${DIRECTORY}${type}.xml`, {
      type: typeOf(type), data: bytesOf(inPackage(list), 'vis'), from, ...(relationships.length && { relationships }),
    });
  }
  return { format: 'vsdx', parts: files };
}

// VDX maps fields by row name. In a package the DataLinked cell also controls which properties
// are refreshed (MS-VSDX 2.2.10.2.1, 2.4.4.76). Share the column index across all shapes in a set.
export function linkedPages(root: XmlElement, pages: readonly VisioPage[]): readonly VisioPage[] {
  const sets = elements(root).find(({ name }) => localName(name) === 'DataRecordSets');
  if (!sets) return pages;
  const byPage = new Map<string, Map<string, Set<string>>>(), combined = new WeakSet<Set<string>>();
  for (const set of elements(sets)) {
    const fields = elements(set).find(({ name }) => localName(name) === 'DataColumns');
    const names = new Set(elements(fields).flatMap(({ name, attributes }) => localName(name) === 'DataColumn' && attributes['Name'] ? [attributes['Name']] : []));
    if (!names.size) continue;
    for (const { name, attributes: { PageID, ShapeID } } of elements(set)) {
      if (localName(name) !== 'RowMap' || !PageID || !ShapeID) continue;
      let shapes = byPage.get(PageID);
      if (!shapes) byPage.set(PageID, shapes = new Map());
      let previous = shapes.get(ShapeID);
      if (!previous) { shapes.set(ShapeID, names); continue; }
      if (previous === names) continue;
      if (!combined.has(previous)) {
        previous = new Set(previous); // stop sharing only for shapes linked to more than one set
        combined.add(previous);
        shapes.set(ShapeID, previous);
      }
      for (const key of names) previous.add(key);
    }
  }
  return pages.map((page) => {
    const links = byPage.get(page.id);
    if (!links) return page;
    const linked = (shape: VisioShape): VisioShape => {
      const names = links.get(shape.id), section = entryOf(shape.sections, 'Property');
      const children = shape.shapes ? { ...shape, shapes: shape.shapes.map(linked) } : shape;
      if (!names || !section || section.deleted || shape.deleted) return children;
      let rows: Record<string, Row> | undefined;
      for (const [name, row] of Object.entries(section.rows)) {
        if (row.deleted || !names.has(name) || row.cells['DataLinked']) continue;
        setEntry(rows ??= { ...section.rows }, name, { ...row, cells: { ...row.cells, DataLinked: { value: 1 } } });
      }
      return rows ? { ...children, sections: { ...shape.sections, Property: { ...section, rows } } } : children;
    };
    return { ...page, shapes: page.shapes.map(linked) };
  });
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
  let customXml = false;
  for (const file of Object.values(kept.parts)) {
    const { from } = file;
    if (from?.type === 'customXml' && !customXml) {
      customXml = true;
      warn('The custom XML data store cannot be included in a Visio 2003 XML drawing');
    }
    if (from?.source !== DOCUMENT_PART || !['connections', 'recordsets', 'windows', 'validation', 'solutions'].includes(from.type)) continue;
    const list = parsed(file, warn);
    if (!list) continue;
    if (from.type === 'solutions') {
      const targets = new Map(file.relationships?.filter(({ type, external }) => type === 'solution' && !external).map(({ id, target }) => [id, target]));
      for (const one of elements(list, 'vis:Solution')) {
        const id = child(one, 'vis:Rel')?.attributes['r:id'], target = id && targets.get(id), part = target && entryOf(kept.parts, target);
        if (!part || part.type !== typeOf('solution')) { warn('A solution has no saved XML to include'); continue; }
        const payload = parsed(part, warn);
        if (!payload) continue;
        if (localName(payload.name) !== 'SolutionXML') { warn('A solution has no SolutionXML element'); continue; }
        result.push(payload);
      }
      continue;
    }
    const prefix = from.type === 'windows' ? 'vdx' : from.type === 'validation' ? 'v14' : 'vx';
    if (parts.get(list.name.replace(/^vis:/, '')) !== from.type) continue;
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
      // The VDX root already preserves whitespace. Windows does not allow
      // xml:space, and the optional parent ID must be unsigned (Aspose
      // writes -1 when no parent exists).
      if (name === 'Windows' && attributes['xml:space'] === 'preserve') {
        const { 'xml:space': _, ...rest } = attributes;
        attributes = rest;
      }
      if (name === 'Window' && attributes['ParentWindow'] === '-1') {
        const { ParentWindow: _, ...rest } = attributes;
        attributes = rest;
      }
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
