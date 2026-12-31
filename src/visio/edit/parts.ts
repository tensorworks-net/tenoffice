// XML collections attached to the drawing. Editing one entry must leave unrelated
// settings, rules and extension elements in their original order.
import type { KeptPart } from '../../core/document/document.ts';
import type { Draft } from '../../core/drawing/edit/draft.ts';
import { DocumentError } from '../../core/error.ts';
import { readKept } from '../../core/package/kept.ts';
import { child, isElement, parseXml, serialize, writeXml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { VisioDocument } from '../model.ts';
import { DOCUMENT_PART } from '../vsdx/names.ts';

export function parsePart(bytes: Uint8Array): XmlElement | undefined {
  try { return parseXml(bytes); }
  catch (error) { if (!(error instanceof DocumentError)) throw error; return undefined; }
}

interface Index { readonly file: KeptPart; readonly path: string; readonly root: XmlElement }
const indexes = new WeakMap<Uint8Array, XmlElement | null>();

// Keep only the indexes. Large linked data rows are read separately and on demand.
export function* indexesOf(kept: VisioDocument['kept'], ...types: string[]): Generator<Index> {
  if (!kept) return;
  for (const [path, file] of Object.entries(kept.parts)) {
    if (file.from?.source !== DOCUMENT_PART || !types.includes(file.from.type)) continue;
    let root = indexes.get(file.data);
    if (root === undefined) indexes.set(file.data, root = parsePart(file.data) ?? null);
    if (root) yield { path, root, file };
  }
}

export function setIndex(draft: Draft<VisioDocument>, path: string, root: XmlElement): void {
  const data = new TextEncoder().encode(writeXml(root));
  indexes.set(data, root);
  draft.set(['kept', 'parts', path, 'data'], data);
}

// A page copy owns its update triggers. For a document trigger, the copy
// needs an additional target. Keep all other XML exactly where it was.
export function triggerPages(extra: string | undefined, change: (id: string) => readonly string[]): string | undefined {
  if (!extra?.includes('<vis:Trigger')) return extra;
  const given = readKept(extra);
  if (!given) return extra;
  let changed = false;
  const result: XmlElement[] = [];
  for (const element of given) {
    if (element.name !== 'vis:Trigger') { result.push(element); continue; }
    const children: XmlNode[] = [];
    let removed = false;
    for (const node of element.children) {
      if (!isElement(node) || node.name !== 'vis:RefBy' || node.attributes['T'] !== 'Page' || node.attributes['ID'] === undefined) { children.push(node); continue; }
      const id = node.attributes['ID'], ids = change(id);
      if (ids.length === 1 && ids[0] === id) { children.push(node); continue; }
      changed = true;
      if (!ids.length) removed = true;
      for (const target of ids) children.push({ ...node, attributes: { ...node.attributes, ID: target } });
    }
    if (!removed || children.some(isElement)) result.push({ ...element, children });
  }
  return changed ? result.map(serialize).join('') || undefined : extra;
}

// An issue without a page is about the document. Without a shape it is about the whole page.
export const targetId = (id: string | undefined): string | undefined => id === '4294967295' || id === '-1' ? undefined : id;

export function withoutIssues(root: XmlElement, remove: (issue: XmlElement) => boolean): XmlElement {
  const list = child(root, 'vis:Issues');
  if (!list) return root;
  const children = list.children.filter((node) => !isElement(node) || node.name !== 'vis:Issue' || !remove(node));
  return children.length === list.children.length ? root : { ...root, children: root.children.map((node) => node === list ? { ...list, children } : node) };
}

type Removed = (page: string, shape?: string) => boolean;

// Close a ShapeSheet window whose sheet has gone. A drawing window can still
// show a different page with the same rulers, guides and stencil windows.
function windowsOf(root: XmlElement, removed: Removed, fallback?: string): XmlElement {
  const children: XmlNode[] = [];
  let changed = false;
  for (const node of root.children) {
    if (isElement(node) && node.name === 'vis:Window') {
      const { WindowType, ContainerType, Container, Page, Sheet } = node.attributes;
      if (WindowType === 'Sheet' && ContainerType === 'Page' && Container && removed(Container, targetId(Sheet))) {
        changed = true;
        continue;
      }
      const page = Page ?? Container;
      if (WindowType === 'Drawing' && (!ContainerType || ContainerType === 'Page') && fallback && page && removed(page)) {
        children.push({ ...node, attributes: { ...node.attributes, Page: fallback, ...(Container && { Container: fallback }) } });
        changed = true;
        continue;
      }
    }
    children.push(node);
  }
  return changed ? { ...root, children } : root;
}

export function dropTargets(draft: Draft<VisioDocument>, removed: Removed, fallback?: string): void {
  for (const { path, root } of indexesOf(draft.get(['kept']), 'validation', 'windows')) {
    const next = root.name === 'vis:Windows' ? windowsOf(root, removed, fallback) : withoutIssues(root, (issue) => {
      const target = child(issue, 'vis:IssueTarget')?.attributes, page = targetId(target?.['PageID']);
      return page !== undefined && removed(page, targetId(target?.['ShapeID']));
    });
    if (next !== root) setIndex(draft, path, next);
  }
}
