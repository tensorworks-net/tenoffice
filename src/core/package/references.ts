// References in XML that is kept (`extra`) to other parts of the file. In a file they are ids of relationships, which
// mean something only in the part they stand in: r:id="rId3". Kept XML has to survive being moved, copied and written
// into a part of another name, so while it is kept, every attribute of the `r:` namespace (id, embed, link, pict, dm, lo,
// qs, cs…) and VML's `o:relid` says what it leads to instead:
//
//   r:id="tags|/ppt/tags/tag1.xml"                            the relationship's type, and a part's name
//   r:id="hyperlink||https://example.com/"                    two bars: an address outside of the file
//   r:embed="http://schemas.microsoft.com/…/media|/ppt/…"     the type in full, where it is not one of the common ones
//   r:id=""                                                   it led nowhere
//
// The part itself is the reader's to keep, in the document's `media` or `kept`, and the writer's to put back.
import { entryOf, setEntry } from '../entries.ts';
import type { Package, Relationship } from './opc.ts';
import { isElement, parseXml, serialize, type XmlElement, type XmlNode } from './xml.ts';

const isReference = (name: string): boolean => name.startsWith('r:') || name === 'o:relid';

// The element with its references as above, ready to be serialized. `keep` is told of each part they lead to, and
// `rename` may say under which other name that will be written.
export function keepReferences(element: XmlElement, from: Package, source: string, keep?: (part: string) => void, rename?: (part: string) => string | undefined): XmlElement {
  return mapReferences(element, (id) => {
    const found = from.relationship(source, id);
    if (!found) return '';
    if (!found.external) keep?.(found.target);
    const target = found.external ? found.target : rename?.(found.target) ?? found.target;
    return `${found.uri ?? found.type}|${found.external ? '|' : ''}${target}`;
  });
}

// Kept XML as it goes into the part `source`: its references are ids again, of relationships that are added to it.
// `place` says where a part is now, if it was written under another name, or undefined if it no longer exists.
export function restoreReferences(text: string, to: Package, source: string, place?: (part: string) => string | undefined): string {
  if (!text.includes('|')) return text;
  return restoreElement(parseXml(`<kept>${text}</kept>`), to, source, place).children.map(serialize).join('');
}

// The same for kept XML that has been parsed.
export function restoreElement(element: XmlElement, to: Package, source: string, place: (part: string) => string | undefined = (part) => part): XmlElement {
  return mapReferences(element, (reference) => {
    const { type, target, external, uri } = parseReference(reference) ?? {};
    if (type === undefined || target === undefined) return reference;
    const now = external ? target : place(target);
    return now === undefined ? '' : to.relate(source, type, now, { ...(external && { external }), ...(uri && { uri }) });
  });
}

// What a kept reference says, or undefined if it is not one.
export function parseReference(reference: string): Omit<Relationship, 'id'> | undefined {
  const bar = reference.indexOf('|');
  if (bar < 0) return undefined;
  const name = reference.slice(0, bar), external = reference[bar + 1] === '|';
  return {
    type: name.slice(name.lastIndexOf('/') + 1),
    target: reference.slice(bar + (external ? 2 : 1)),
    ...(external && { external }),
    ...(name.includes('/') && { uri: name }),
  };
}

function mapReferences(element: XmlElement, change: (value: string) => string): XmlElement {
  let attributes: Record<string, string> | undefined;
  for (const name in element.attributes) {
    if (!isReference(name)) continue;
    const old = entryOf(element.attributes, name)!, value = change(old);
    if (value !== old) setEntry(attributes ??= { ...element.attributes }, name, value);
  }
  let children: XmlNode[] | undefined;
  for (let i = 0; i < element.children.length; i++) {
    const node = element.children[i]!, mapped = isElement(node) ? mapReferences(node, change) : node;
    // A hyperlink can still jump to the next slide without its click sound. The sound and a list of
    // tags, however, each require a real relationship, even if that was already lost in the source.
    const omit = isElement(mapped) && ((mapped.name === 'a:snd' && !mapped.attributes['r:embed'])
      || (mapped.name === 'p:tags' && !mapped.attributes['r:id']) || (mapped.name === 'p:custDataLst' && !mapped.children.length));
    if (omit || mapped !== node) children ??= element.children.slice(0, i);
    if (!omit) children?.push(mapped);
  }
  return attributes || children ? { ...element, attributes: attributes ?? element.attributes, children: children ?? element.children } : element;
}
