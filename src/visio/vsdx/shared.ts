// What the files before 2013 have as well: the numbers of shapes and pages, and what is glued to what.
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { Connect } from '../model.ts';

// Gives out numbers: the one that is wanted if nobody has it, else one that nobody wants. Formulas and connections go by
// them, so the first of two that want the same keeps it.
export function numbers(wanted: Iterable<string | undefined>, first: number): (wanted: string | undefined) => string {
  const taken = new Set<string>();
  let next = first;
  for (const one of wanted) if (one !== undefined && /^\d{1,10}$/.test(one)) next = Math.max(next, Number(one) + 1);
  return (one) => {
    const id = one !== undefined && /^\d{1,10}$/.test(one) && !taken.has(one) ? one : String(next++);
    taken.add(id);
    return id;
  };
}

export function readConnect({ attributes }: XmlElement): Connect[] {
  const { FromSheet: from, FromCell: fromCell, FromPart: fromPart, ToSheet: to, ToCell: toCell, ToPart: toPart } = attributes;
  if (from === undefined || to === undefined) return [];
  const part = (text: string | undefined): number | undefined => (text !== undefined && /^-?\d+$/.test(text) ? Number(text) : undefined);
  const first = part(fromPart), second = part(toPart);
  return [{ from, ...(fromCell && { fromCell }), ...(first !== undefined && { fromPart: first }), to, ...(toCell && { toCell }), ...(second !== undefined && { toPart: second }) }];
}

export const writeConnect = ({ from, fromCell, fromPart, to, toCell, toPart }: Connect, name = 'vis:Connect'): XmlElement =>
  xml(name, { FromSheet: from, FromCell: fromCell, FromPart: fromPart, ToSheet: to, ToCell: toCell, ToPart: toPart });
