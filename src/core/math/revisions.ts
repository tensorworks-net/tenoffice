// The tracked changes in an equation: which there are, and accepting or rejecting them. In its markup, for that is how a
// document has it, and whoever only settles changes need not load all that equations can be.
import { entryOf } from '../entries.ts';
import { readKept } from '../package/kept.ts';
import { elements, isElement, serialize, type XmlElement, type XmlNode } from '../package/nodes.ts';
import type { Revision } from '../text/properties.ts';

export type MathRevisionKind = 'inserted' | 'deleted' | 'movedFrom' | 'movedTo';
export interface MathRevision {
  readonly kind: MathRevisionKind;
  readonly revision: Revision;
}

const KINDS: Readonly<Record<string, MathRevisionKind>> = { 'w:ins': 'inserted', 'w:del': 'deleted', 'w:moveFrom': 'movedFrom', 'w:moveTo': 'movedTo' };
const mayHaveSome = (omml: string): boolean => /<w:(ins|del|move(From|To))[\s/>]/.test(omml);

function revisionOf({ name, attributes }: XmlElement): MathRevision | undefined {
  const kind = entryOf(KINDS, name), { 'w:author': author, 'w:date': date } = attributes;
  return kind && { kind, revision: { ...(author !== undefined && { author }), ...(date !== undefined && { date }) } };
}
const isSame = (a: MathRevision, b: MathRevision): boolean => a.kind === b.kind && a.revision.author === b.revision.author && a.revision.date === b.revision.date;

// What one person did in one go is one of them, however many places it is in.
export function mathRevisions(omml: string): readonly MathRevision[] {
  const found: MathRevision[] = [];
  const visit = (element: XmlElement): void => {
    const own = revisionOf(element);
    if (own && !found.some((other) => isSame(own, other))) found.push(own);
    for (const inner of elements(element)) visit(inner);
  };
  if (mayHaveSome(omml)) readKept(omml)?.forEach(visit);
  return found;
}

// Without some of its changes, which are part of it now or gone from it. Undefined if nothing is left of the equation.
export function settleMath(omml: string, accept: boolean, which: readonly MathRevision[]): string | undefined {
  // What of a change is to be done: 'goes' with what is in it, 'stays' without the mark; nothing if it is not one of them.
  const fate = (element: XmlElement): 'goes' | 'stays' | undefined => {
    const own = revisionOf(element);
    if (!own || !which.some((one) => isSame(own, one))) return undefined;
    return (own.kind === 'deleted' || own.kind === 'movedFrom') === accept ? 'goes' : 'stays';
  };
  const settle = (nodes: readonly XmlNode[]): readonly XmlNode[] => nodes.flatMap((node): readonly XmlNode[] => {
    if (!isElement(node)) return [node];
    const own = fate(node);
    if (own === 'goes' || changesOfStructure(node).some((change) => fate(change) === 'goes')) return [];
    const children = settle(node.children);
    if (own === 'stays') return children;
    return isEmptied(node, children) ? [] : [{ ...node, children }];
  });
  const [settled] = settle(readKept(omml) ?? []);
  return settled && isElement(settled) ? serialize(settled) : undefined;
}

// Runs, and what is around some of them, have no use without letters; parts of structures have.
const HOLDERS = new Set(['m:r', 'm:oMath', 'm:oMathPara', ...Object.keys(KINDS)]);
const isEmptied = ({ name, children: before }: XmlElement, after: readonly XmlNode[]): boolean =>
  HOLDERS.has(name) && before.some(hasContent) && !after.some(hasContent);
const hasContent = (node: XmlNode): boolean => isElement(node) && !/^(m|w):\w+Pr$/.test(node.name);

// Of a structure as a whole. They stand in what its properties say of its own look, one in another.
function changesOfStructure({ name, children }: XmlElement): readonly XmlElement[] {
  const props = name.startsWith('m:') ? children.find((node): node is XmlElement => isElement(node) && node.name === `${name}Pr`) : undefined, found: XmlElement[] = [];
  for (let next = props && [...elements(props, 'm:ctrlPr')][0]; next; ) {
    next = [...elements(next)].find((inner) => Object.hasOwn(KINDS, inner.name));
    if (next) found.push(next);
  }
  return found;
}
