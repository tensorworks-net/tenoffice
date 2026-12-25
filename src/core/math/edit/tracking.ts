// Changes in an equation that are recorded, as Word does it: letters and structures that go stay and say who deleted them,
// new ones say who put them in. How letters look is not recorded there.
//
// The commands know nothing of this. What one came to is compared with what there was, and the difference is marked:
//
//   editEquation(document, selection, tracking(revisionBy('Ada'), typeText('x+1')))
import { equal } from '../../equal.ts';
import { elements, xml, type XmlElement } from '../../package/xml.ts';
import type { Revision } from '../../text/properties.ts';
import { selectedRange, type MathSelection } from '../caret.ts';
import { isTracked } from '../look.ts';
import { isStructure, partsOf, rowLength, withPart, type MathNode, type MathPlace, type Row, type RowPath, type Structure } from '../model.ts';
import { joined } from '../omml.ts';
import { isCaret, type MathChange, type MathState } from './rows.ts';

export const tracking = (who: Revision, ...changes: readonly MathChange[]): MathChange => (before) => {
  const old = before.equation.lines, bare: MathState = { ...before, equation: { ...before.equation, lines: old.map((line) => joined(line.map((node) => bareOf(node, who)))) } };
  const { equation: { lines, ...rest }, selection: { anchor, focus } } = changes.reduce((state, change) => change(state), bare);
  if (lines.length !== old.length) return { equation: { lines, ...rest }, selection: { anchor, focus } }; // lines are paragraphs' matter
  const marker = new Marker(who, before.selection), marked = lines.map((line, i) => marker.merge(old[i]!, line, [i]));
  return { equation: { lines: marked, ...rest }, selection: { anchor: marker.there(anchor), focus: marker.there(focus) } };
};

// What the command thinks is gone, and is not: so much, from there on.
interface Gap {
  readonly offset: number;
  readonly length: number;
  readonly isPassed: boolean;              // a caret there stands behind it
}

class Marker {
  readonly #who: Revision;
  readonly #caret: MathPlace | undefined;  // before the change
  readonly #gaps = new Map<string, Gap>(); // by the row as the command has it

  constructor(who: Revision, selection: MathSelection) {
    const { row, start } = selectedRange(selection);
    this.#who = who;
    this.#caret = isCaret(selection) ? { row, offset: start } : undefined;
  }

  // Where a place of the command's is.
  there({ row, offset }: MathPlace): MathPlace {
    const path = row.map((step, i) => {
      const gap = i % 2 ? this.#gaps.get(row.slice(0, i).join()) : undefined;
      return gap && step >= gap.offset ? step + gap.length : step;
    });
    const gap = this.#gaps.get(row.join());
    return { row: path, offset: gap && (offset > gap.offset || (offset === gap.offset && gap.isPassed)) ? offset + gap.length : offset };
  }

  merge(before: Row, after: Row, path: RowPath): Row {
    const old = units(before), bare = old.map((node) => bareOf(node, this.#who)), now = units(after);
    let start = 0, end = 0;
    while (start < old.length && start < now.length && equal(bare[start], now[start])) start++;
    if (start === old.length && start === now.length) return before;
    while (end < old.length - start && end < now.length - start && equal(bare.at(-1 - end), now.at(-1 - end))) end++;
    const head = old.slice(0, start), tail = old.slice(old.length - end), gone = old.slice(start, old.length - end), come = now.slice(start, now.length - end);
    if (gone.length === come.length && gone.every((node, i) => isAlike(node, come[i]!))) {
      return joined([...head, ...come.map((node, i) => this.#mergeParts(gone[i]!, node, [...path, rowLength(now.slice(0, start + i))])), ...tail]);
    }
    const kept = gone.flatMap((node) => this.#delete(node)), offset = rowLength(head);
    // Backspace leaves the caret before what it deletes, Delete behind it.
    const isPassed = come.length > 0 || (this.#caret?.offset === offset && this.#caret.row.join() === path.join());
    this.#gaps.set(path.join(), { offset, length: rowLength(kept), isPassed });
    return joined([...head, ...kept, ...come.map((node) => this.#insert(node)), ...tail]);
  }

  #insert = (node: MathNode): MathNode => mark(plain(node), this.#shell('w:ins'));

  #mergeParts(before: MathNode, after: MathNode, path: RowPath): MathNode {
    if (isOwnNew(before, this.#who)) return this.#insert(after);
    if (!isStructure(before) || !isStructure(after)) return after;
    const old = partsOf(before);
    return partsOf(after).reduce<Structure>((whole, part, i) => withPart(whole, i, this.merge(old[i]!, part, [...path, i])), after);
  }

  // What one has put in oneself just goes, and what someone deleted already stays as it is.
  #delete(node: MathNode): Row {
    const last = changesOf(node).at(-1);
    if (last?.name === 'w:del' || last?.name === 'w:moveFrom') return [node];
    return last && (last.attributes['w:author'] ?? '') === (this.#who.author ?? '') ? [] : [mark(node, this.#shell('w:del'))];
  }

  #shell(name: 'w:ins' | 'w:del'): XmlElement {
    const { id = '0', author = '', date } = this.#who;
    return xml(name, { 'w:id': id, 'w:author': author, 'w:date': date });
  }
}

// ---- nodes ----

// A row with every letter for itself.
const units = (row: Row): MathNode[] => row.flatMap((node): readonly MathNode[] => (node.type === 'run' ? Array.from(node.text, (text) => ({ ...node, text })) : [node]));

// The same letter, or the same kind of structure, whatever is in it now and however it looks.
const isAlike = (a: MathNode, b: MathNode): boolean =>
  (a.type === 'run' && b.type === 'run' ? a.text === b.text : isStructure(a) && isStructure(b) && a.type === b.type && partsOf(a).length === partsOf(b).length);

// The changes that a node is part of, the outermost first. Of a structure they stand in its properties.
function changesOf(node: MathNode): readonly XmlElement[] {
  const around = [...node.within ?? [], ...node.inside ?? []].filter(isTracked);
  for (let next = isStructure(node) ? node.control : undefined; next; ) {
    const inner: XmlElement | undefined = [...elements(next)].find(isTracked);
    if (inner) around.push(inner);
    next = inner;
  }
  return around;
}

// What someone has put in is as good as not tracked to themselves: without marks, commands build it up like any other text.
// Unless others have changed something in it.
function bareOf(node: MathNode, who: Revision): MathNode {
  if (isOwnNew(node, who)) return plain(node);
  return isStructure(node) ? withParts(node, (inner) => bareOf(inner, who)) : node;
}
function isOwnNew(node: MathNode, who: Revision): boolean {
  const [change, ...others] = changesOf(node);
  return change?.name === 'w:ins' && !others.length && (change.attributes['w:author'] ?? '') === (who.author ?? '')
    && (!isStructure(node) || partsOf(node).flat().every((inner) => isOwnNew(inner, who)));
}

function withParts<S extends Structure>(structure: S, change: (node: MathNode) => MathNode): S {
  return partsOf(structure).reduce((whole, part, i) => withPart(whole, i, part.map(change)), structure);
}

// As part of a change, with all that is in it: that is the innermost.
function mark(node: MathNode, shell: XmlElement): MathNode {
  if (node.type === 'run') return { ...node, inside: [...node.inside ?? [], shell] };
  if (!isStructure(node)) return node;
  return withParts({ ...node, control: around(node.control ?? xml('m:ctrlPr'), shell) }, (inner) => (isDeleted(inner) ? inner : mark(inner, shell)));
}
const isDeleted = (node: MathNode): boolean => changesOf(node).some(({ name }) => name === 'w:del' || name === 'w:moveFrom');

function around(control: XmlElement, shell: XmlElement): XmlElement {
  const inner = [...elements(control)].find(isTracked);
  return { ...control, children: inner ? [around(inner, shell)] : [{ ...shell, children: control.children }] };
}

// What is typed beside a change of someone's looks like it, but is none of it.
function plain(node: MathNode): MathNode {
  const { within, inside, ...rest } = node, [outer, inner] = [within, inside].map((shells) => shells?.filter((shell) => !isTracked(shell)));
  const bare = { ...rest, ...(outer?.length && { within: outer }), ...(inner?.length && { inside: inner }) } as MathNode;
  if (!isStructure(bare)) return bare;
  return withParts(bare.control ? { ...bare, control: withoutChanges(bare.control) } : bare, plain);
}
function withoutChanges(control: XmlElement): XmlElement {
  const inner = [...elements(control)].find(isTracked);
  return inner ? withoutChanges({ ...control, children: inner.children }) : control;
}
