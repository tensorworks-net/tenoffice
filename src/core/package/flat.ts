// A package in one XML file, as Word saves a "Word XML Document": every part is an element, those that are XML as they
// are and all others in base64.
import { fromBase64, toBase64 } from '../base64.ts';
import { namespaces } from './namespaces.ts';
import { child, decodeXml, elements, escapeAttribute, isElement, parseXml, scanXml, textContent, writeXml, XmlError } from './xml.ts';

export interface FlatPart {
  readonly name: string;                   // with a leading slash
  readonly type: string;
  readonly data: Uint8Array;
}

export const isFlat = (data: Uint8Array): boolean => decodeXml(data.subarray(0, 4096)).includes(namespaces['pkg']!);

export function readFlat(data: Uint8Array): FlatPart[] {
  const utf8 = new TextEncoder();
  return [...elements(parseXml(data), 'pkg:part')].flatMap((part) => {
    const { 'pkg:name': name, 'pkg:contentType': type = '' } = part.attributes, binary = child(part, 'pkg:binaryData');
    const root = child(part, 'pkg:xmlData')?.children.find(isElement);
    if (!name || !(binary ?? root)) return [];
    return [{ name, type, data: binary ? fromBase64(textContent(binary)) : utf8.encode(writeXml(root!)) }];
  });
}

// `program` is what opens the file in Windows: 'Word.Document'.
export function writeFlat(parts: Iterable<FlatPart>, program: string): Uint8Array<ArrayBuffer> {
  const out = [`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<?mso-application progid="${program}"?>\n<pkg:package xmlns:pkg="${namespaces['pkg']}">`];
  for (const { name, type, data } of parts) {
    const text = /xml$/.test(type) ? elementOf(data) : undefined;
    out.push(`<pkg:part pkg:name="${escapeAttribute(name)}" pkg:contentType="${escapeAttribute(type)}"`);
    out.push(text === undefined ? ` pkg:compression="store"><pkg:binaryData>${toBase64(data).replace(/.{76}/g, '$&\n')}</pkg:binaryData>` : `><pkg:xmlData>${text}</pkg:xmlData>`, '</pkg:part>');
  }
  return new TextEncoder().encode(`${out.join('')}</pkg:package>`);
}

// The root element of a part as text, if it can stand in another file.
function elementOf(data: Uint8Array): string | undefined {
  const text = decodeXml(data).replace(/^\ufeff?\s*<\?xml[^>]*\?>\s*/, '');
  if (text.includes('<!DOCTYPE')) return undefined;
  try {
    scanXml(text, { open() {}, close() {}, text() {} });
    return text;
  } catch (error) {
    if (error instanceof XmlError) return undefined;
    throw error;
  }
}
