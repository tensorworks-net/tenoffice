// The structure of a page that says itself what is on it (core/access): what the scene does not know, such as lists, and in
// which order it is read. The elements are made before the page is drawn. What nothing shows never becomes a part of the document.
import type { AccessNode, AccessRole } from '../../access/tree.ts';
import type { Tag } from '../scene.ts';
import type { Element, Role, Structure } from './structure.ts';

const ROLES: Partial<Record<AccessRole, Tag['role']>> = {
  paragraph: 'P', table: 'Table', row: 'TR', cell: 'TD', columnHeader: 'TH', rowHeader: 'TH', picture: 'Figure', note: 'Note',
};
const HEADINGS = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6'] as const;
const ASIDE: ReadonlySet<AccessRole> = new Set(['header', 'footer', 'comments']);

// Gives the elements by the tags of the groups that show them, in their order: something may be on a page twice.
export function planPage(page: AccessNode, structure: Structure): Map<string, Element[]> {
  const shown = new Map<string, Element[]>();

  function visit(node: AccessNode, around: Element): void {
    if (node.unseen || ASIDE.has(node.role)) return;
    if (node.role === 'list') return list(node, around, goesOn(node) ? around.parts?.findLast(isList) : undefined);
    const role = roleOf(node), element = role && elementOf(node, role, around);
    // The first row of a page also has the cells that reach down into it from rows before. An empty one does not say that it goes on.
    const isFromAbove = ({ row }: AccessNode): boolean => node.role === 'row' && row !== undefined && node.row !== undefined && row < node.row;
    for (const child of node.children ?? []) visit(isFromAbove(child) ? { ...child, continued: true } : child, element ?? around);
  }

  function elementOf(node: AccessNode, role: Role, around: Element): Element {
    const { tag = '', continued } = node, element = (continued && structure.known.get(tag)) || structure.plan(role, around, tagOf(node, role));
    if (!tag) return element;
    structure.known.set(tag, element);
    const same = shown.get(tag);
    if (same) same.push(element);
    else shown.set(tag, [element]);
    return element;
  }

  // `before` is the list on the page before that this one goes on with. Its last item may go on, too.
  function list({ children: items = [] }: AccessNode, around: Element, before?: Element): void {
    const own = before ?? structure.plan('L', around);
    for (const [i, { children: parts = [] }] of items.entries()) {
      const last = i === 0 && parts[0] && (parts[0].continued || parts[0].role === 'list') ? before?.parts?.at(-1)?.parts?.[0] : undefined;
      const body = last ?? structure.plan('LBody', structure.plan('LI', own));
      for (const part of parts) {
        if (part.role === 'list') list(part, body, part === parts[0] ? last?.parts?.findLast(isList) : undefined);
        else visit(part, body);
      }
    }
  }

  visit(page, structure.root);
  return shown;
}

const isList = ({ role }: Element): boolean => role === 'L';
// It says so itself where the page ends between two items; else the first paragraph in it does, on whichever level.
function goesOn({ continued, children: [item] = [] }: AccessNode): boolean {
  const first = item?.children?.[0];
  return continued ?? (first?.role === 'list' ? goesOn(first) : first?.continued) ?? false;
}

// A group that something shows as a whole is a picture with text in it: a diagram.
function roleOf({ role, level = 1, tag }: AccessNode): Role | undefined {
  if (role === 'heading') return HEADINGS[level - 1] ?? 'H6';
  return ROLES[role] ?? (tag === undefined ? undefined : 'Figure');
}

function tagOf({ role: kind, name, description, children, columns, rows }: AccessNode, role: Role): Partial<Tag> {
  if (role === 'TH' || role === 'TD') return { columns, rows, scope: kind === 'rowHeader' ? 'Row' : 'Column' };
  if (role === 'Table') return { alt: name };
  // A name alone says no more than that it is a picture: if somebody has given it one, the scene has it.
  if (role === 'Figure' && (description || children)) return { alt: [name, description].filter(Boolean).join('. ') };
  return {};
}
