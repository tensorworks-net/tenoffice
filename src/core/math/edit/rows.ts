// Rows cut and put together, and the selection in them: what all commands on an equation are made of.
import type { XmlElement } from '../../package/xml.ts';
import { selectedRange, type MathRange, type MathSelection } from '../caret.ts';
import { propertiesIn } from '../look.ts';
import { isHiddenPart, isStructure, nodeLength, partsOf, rowAt, rowLength, withRow, type Equation, type MathNode, type MathPlace, type MathRun, type Row, type RowPath } from '../model.ts';
import { joined } from '../omml.ts';

// An equation while it is edited. A change makes another one of it.
export interface MathState {
  readonly equation: Equation;
  readonly selection: MathSelection;
}
export type MathChange = (state: MathState) => MathState;

export const caret = (row: RowPath, offset: number): MathSelection => ({ anchor: { row, offset }, focus: { row, offset } });
export const isCaret = (selection: MathSelection): boolean => {
  const { start, end } = selectedRange(selection);
  return start === end;
};
export const rowOf = ({ equation }: MathState, { row }: Pick<MathRange, 'row'>): Row => rowAt(equation, row) ?? [];

export function slice(row: Row, from: number, to = Infinity): Row {
  const result: MathNode[] = [];
  let start = 0;
  for (const node of row) {
    const end = start + nodeLength(node);
    if (node.type === 'run') {
      const text = node.text.slice(Math.max(0, from - start), Math.max(0, to - start));
      // A line begins where the run did.
      const { align: _, break: __, ...rest } = node;
      if (text) result.push(text === node.text ? node : { ...(from > start ? rest : node), text });
    } else if (start === end ? start >= from && (start < to || to === Infinity) : start >= from && end <= to) {
      result.push(node);
    }
    start = end;
  }
  return result;
}

// Other content for a part of a row, with the caret after it.
export function replace({ equation }: MathState, { row, start, end }: MathRange, content: Row): MathState {
  const own = rowAt(equation, row) ?? [], next = joined([...slice(own, 0, start), ...content, ...slice(own, end)]);
  return { equation: withRow(equation, row, next), selection: caret(row, start + rowLength(content)) };
}

// The first part of a structure that is to be filled in, at an offset of a row.
export function firstEmpty(node: MathNode | undefined, row: RowPath, offset: number): MathPlace | undefined {
  if (!isStructure(node)) return undefined;
  for (const [i, part] of partsOf(node).entries()) {
    if (isHiddenPart(node, i)) continue;
    const path = [...row, offset, i];
    if (!rowLength(part)) return { row: path, offset: 0 };
    let start = 0;
    for (const inner of part) {
      const found = firstEmpty(inner, path, start);
      if (found) return found;
      start += nodeLength(inner);
    }
  }
  return undefined;
}

// How what is typed at an offset looks: as what is before it.
export function lookAt(row: Row, offset: number): Partial<MathRun> {
  let start = 0, before: MathNode | undefined, inside = false;
  for (const node of row) {
    const end = start + nodeLength(node);
    if (start < offset || (!before && node.type === 'run')) [before, inside] = [node, start < offset && offset < end];
    if (end >= offset && before) break;
    start = end;
  }
  if (!before || before.type === 'kept') return {};
  if (before.type === 'run') {
    const { style, script, normal, look, within, inside: changes } = before;
    return { ...(style && { style }), ...(script && { script }), ...(normal && { normal }), ...(look && { look }), ...(within && inside && { within }), ...(changes && inside && { inside: changes }) };
  }
  const look: XmlElement | undefined = propertiesIn(before.control);
  return look ? { look } : {};
}
