// In a saved ADO row a field called "Last name" is usually c1, with rs:name="Last name"
// in its schema. The prefixes differ even among drawings written by Visio itself.
import { entryOf } from '../../core/entries.ts';
import { limit } from '../../core/limits.ts';
import { child, elements, isElement, xml, type XmlElement } from '../../core/package/xml.ts';

const named = (node: XmlElement, name: string): boolean => node.name === name || node.name.endsWith(`:${name}`);
const inside = (node: XmlElement | undefined, name: string): XmlElement | undefined => elements(node).find((one) => named(one, name));
export const ROW_ID = '_Visio_RowID_';

interface Rows {
  readonly data: XmlElement;
  readonly rows: ReadonlyMap<string, XmlElement>;
  readonly aliases: ReadonlyMap<string, string>;
  readonly rowId: string;
}

export function rowsIn(root: XmlElement): Rows | undefined {
  const data = inside(root, 'data');
  if (!data) return undefined;
  const aliases = new Map<string, string>();
  for (const node of elements(inside(inside(root, 'Schema'), 'ElementType'))) {
    const attribute = node.attributes['name'];
    if (!attribute || !named(node, 'AttributeType')) continue;
    const field = Object.entries(node.attributes).find(([key]) => key.endsWith(':name'))?.[1];
    aliases.set(field ?? attribute, attribute);
  }
  const rows = new Map<string, XmlElement>(), rowId = aliases.get(ROW_ID) ?? 'c0';
  for (const row of elements(data)) {
    if (!named(row, 'row')) continue;
    const key = entryOf(row.attributes, rowId) ?? row.attributes[ROW_ID];
    if (key === undefined) continue;
    if (rows.has(key)) return undefined;
    rows.set(key, row);
  }
  return { data, rows, aliases, rowId };
}

// VDX gives only the names of the primary key fields. MS-VSDX 2.3.4.2.70, 83 additionally
// require the value of each field once per linked row, however many shapes that row supplies.
export function withRowKeys(set: XmlElement, root: XmlElement): XmlElement {
  const table = rowsIn(root);
  if (!table) return set;
  const linked = new Set<string>();
  for (const map of elements(set, 'vis:RowMap')) {
    const id = map.attributes['RowID'];
    if (id && table.rows.has(id)) linked.add(id);
  }
  if (!linked.size || linked.size * elements(set, 'vis:PrimaryKey').length > limit('repeated')) return set;
  const columns = new Set(elements(child(set, 'vis:DataColumns'), 'vis:DataColumn').map((column) => column.attributes['ColumnNameID']));
  const used = new Set<string>();
  return { ...set, children: set.children.map((node) => {
    if (!isElement(node) || node.name !== 'vis:PrimaryKey' || child(node, 'vis:RowKeyValue')) return node;
    const key = node.attributes['ColumnNameID'];
    if (!key || !columns.has(key)) return node;
    const field = table.aliases.get(key) ?? key;
    if (used.has(field)) return node;
    used.add(field);
    const children = Array.from(linked, (id) => xml('vis:RowKeyValue', { RowID: id, Value: entryOf(table.rows.get(id)!.attributes, field) ?? 'Null' }));
    return { ...node, children };
  }) };
}
