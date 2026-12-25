// XML as documents keep it for writing back, which is put into files as it is: elements one after another, with the prefixes
// of this library, as `serialize` has written them (nodes.ts). Read here without what it takes to read a file, for who only
// edits.
import { setEntry } from '../entries.ts';
import { decodeAttribute, decodeText, type XmlElement, type XmlNode } from './nodes.ts';

const NAME = '[\\w:.\\x80-\\uffff-]+', VALUE = '\\s*=\\s*(?:"([^<"]*)"|\'([^<\']*)\')', DEEPEST = 200;
const PIECE = new RegExp(`<(?:/(?<closing>${NAME})|(?<name>${NAME})(?<attributes>(?:\\s+${NAME}${VALUE})*))\\s*(?<empty>/?)>|(?<text>[^<]+)`, 'gy');
const ATTRIBUTE = new RegExp(`(${NAME})${VALUE}`, 'g');
// Characters that XML has no way to say, and an & that begins nothing.
const WRONG = /[\0-\x08\v\f\x0e-\x1f]|&(?!#?\w+;)/;

interface Building { readonly name: string; readonly attributes: Record<string, string>; readonly children: XmlNode[] }

// Undefined if it is not whole, or something else.
export function readKept(xml: string): readonly XmlElement[] | undefined {
  if (WRONG.test(xml)) return undefined;
  const all: XmlElement[] = [], open: Building[] = [];
  let end = 0;
  for (const { 0: { length }, groups } of xml.matchAll(PIECE)) {
    const { closing, name, attributes = '', empty, text } = groups!, around = open.at(-1);
    end += length;
    if (closing) {
      if (open.pop()?.name !== closing) return undefined;
    } else if (name) {
      const element: Building = { name, attributes: {}, children: [] };
      for (const [, key, one, other] of attributes.matchAll(ATTRIBUTE)) setEntry(element.attributes, key!, decodeAttribute(one ?? other!));
      (around?.children ?? all as XmlNode[]).push(element);
      if (!empty && open.push(element) > DEEPEST) return undefined;
    } else if (around) around.children.push(decodeText(text!));
    else if (text!.trim()) return undefined;
  }
  return open.length || end < xml.length ? undefined : all;
}
