// A page whose elements each say themselves how they look, made into one with rules for all of a kind, and classes for the
// others. Every element looks as before: a rule only has what each element that it is for says itself, with the value that
// most of them have, and what is different has a class whose rule comes later.
import { isElement, type XmlElement, type XmlNode } from '../package/xml.ts';
import { split } from './css.ts';

type Look = Map<string, string>;
interface Styled { readonly tag: string; readonly look: Look; readonly names: string[] }

export interface Classed {
  readonly nodes: readonly XmlNode[];
  readonly rules: readonly string[];       // 'p { margin: 0 }'
}

export interface ClassOptions {
  readonly leaves?: (tag: string, property: string, value: string) => boolean; // what is not worth to be said in a page
  readonly spreads?: readonly [property: string, value: string]; // it does no harm to elements that do not say it: if one has it, all of its name have
}

// A class that an element has already names its kind: 'list-paragraph'.
export function withClasses(nodes: readonly XmlNode[], { leaves = () => false, spreads }: ClassOptions = {}): Classed {
  const all = new Map<XmlElement, Styled>(), spread = new Set<string>(), kinds = new Map<string, Styled[]>();
  const visit = (element: XmlElement): void => {
    const { name: tag, attributes: { style, class: name } } = element, look: Look = new Map((style === undefined ? [] : split(style, ';')).flatMap((said): [string, string][] => {
      const at = said.indexOf(':'), property = said.slice(0, at).trim(), value = said.slice(at + 1).trim();
      return at > 0 && !leaves(tag, property, value) ? [[property, value]] : [];
    }));
    const styled = { tag, look, names: name ? name.split(/\s+/) : [] };
    all.set(element, styled);
    if (spreads && look.get(spreads[0]) === spreads[1]) spread.add(tag);
    for (const kind of [tag, ...(styled.names.length ? [`${tag}.${styled.names[0]}`] : [])]) { const known = kinds.get(kind); if (known) known.push(styled); else kinds.set(kind, [styled]); }
    for (const child of element.children) if (isElement(child)) visit(child);
  };
  for (const node of nodes) if (isElement(node)) visit(node);

  if (spreads) for (const { tag, look } of all.values()) if (spread.has(tag) && !look.has(spreads[0])) look.set(...spreads);

  // First what all elements of a name share, then those of a kind.
  const rules: string[] = [], given = new Map<Styled, Look>();
  for (const [kind, those] of [...kinds].sort(([a], [b]) => Number(a.includes('.')) - Number(b.includes('.')))) {
    const shared = sharedBy(those, given);
    if (!shared.size) { if (kind.includes('.')) for (const { names } of those) names.shift(); continue; }
    rules.push(ruleOf(kind, shared));
    for (const each of those) given.set(each, new Map([...given.get(each) ?? [], ...shared]));
  }
  const classes = new Map<string, string>(), counts = new Map<string, number>(), taken = new Set([...all.values()].flatMap(({ names }) => names));
  for (const styled of all.values()) {
    const { tag, look, names } = styled, known = given.get(styled), rest: Look = new Map([...look].filter(([property, value]) => known?.get(property) !== value));
    if (!rest.size) continue;
    const key = `${tag} ${textOf(rest)}`;
    let name = classes.get(key);
    if (!name) {
      let count = counts.get(tag) ?? 0;
      do name = `${tag}-${++count}`; while (taken.has(name));
      counts.set(tag, count);
      classes.set(key, name);
      rules.push(ruleOf(`${tag}.${name}`, rest));
    }
    names.push(name);
  }

  const change = (element: XmlElement): XmlElement => {
    const { style: _, class: _1, ...others } = element.attributes, { names } = all.get(element)!;
    return { ...element, attributes: { ...others, ...(names.length && { class: names.join(' ') }) }, children: element.children.map((child) => (isElement(child) ? change(child) : child)) };
  };
  return { nodes: nodes.map((node) => (isElement(node) ? change(node) : node)), rules };
}

// What each of them says, and does not have yet, with the value that most have: of those that are no kind of their own, if there are any.
function sharedBy(those: readonly Styled[], given: ReadonlyMap<Styled, Look>): Look {
  const shared: Look = new Map(), plain = those.filter(({ names }) => !names.length), typical = plain.length ? plain : those;
  for (const property of those[0]!.look.keys()) {
    if (!those.every(({ look }) => look.has(property) && !isPart(property, look))) continue;
    const counts = new Map<string, number>();
    for (const { look } of typical) counts.set(look.get(property)!, (counts.get(look.get(property)!) ?? 0) + 1);
    const [value] = [...counts].reduce((most, each) => (each[1] > most[1] ? each : most));
    if (given.get(those[0]!)?.get(property) !== value) shared.set(property, value);
  }
  return shared;
}

// 'border-top' beside 'border' counts by the order that they are in, so both are in one rule.
const isPart = (property: string, look: Look): boolean => [...look.keys()].some((other) => other.startsWith(`${property}-`) || property.startsWith(`${other}-`));

const textOf = (look: Look): string => [...look].map(([property, value]) => `${property}: ${value}`).join('; ');
const ruleOf = (selector: string, look: Look): string => `${selector} { ${textOf(look)} }`;

// 'Intense Quote' as the name of a class: 'intense-quote'.
export const className = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').replace(/^(?=\p{N})/u, 'n');
