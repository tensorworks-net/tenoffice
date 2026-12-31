// Visio 2003 and later keep some XML alongside the document in root-level object records. Each
// has the class ID followed by two length-prefixed UTF-16 strings, the name and the XML itself.
// The other classes include namespace declarations and objects unrelated to XML.
import { DocumentError } from '../../core/error.ts';
import { parseXml, type XmlElement } from '../../core/package/xml.ts';
import { viewOf, type Container } from './container.ts';

const OBJECT = 0xd1, SOLUTION = 0x00d00170, ELEMENT = 0x00d00171;
const UTF16 = new TextDecoder('utf-16le');

function xmlIn(data: Uint8Array): XmlElement | undefined {
  if (data.length < 26) return undefined;
  const view = viewOf(data), kind = view.getUint32(0, true);
  if ((kind !== SOLUTION && kind !== ELEMENT) || view.getUint32(4) !== 0 || view.getUint32(8) !== 0xc0000000 || view.getUint32(12) !== 0x46) return undefined;
  const size = view.getUint32(16, true), at = 20 + size;
  if (size < 2 || size % 2 || at + 4 > data.length || view.getUint16(at - 2) !== 0) return undefined;
  const length = view.getUint32(at, true), end = at + 4 + length;
  if (length < 4 || length % 2 || end > data.length || view.getUint16(end - 2) !== 0) return undefined;
  const name = UTF16.decode(data.subarray(20, at - 2));
  if (kind === ELEMENT && !['v14:Validation', 'vx:DataConnections', 'vx:DataRecordSets'].includes(name)) return undefined;
  const node = parseXml(UTF16.decode(data.subarray(at + 4, end - 2)));
  return node.name === (kind === SOLUTION ? 'SolutionXML' : name) ? node : undefined;
}

export function extensionsOf(container: Container, warn: (message: string) => void): XmlElement[] {
  const result: XmlElement[] = [];
  if (container.isWide) for (const pointer of container.root.parts) {
    if (pointer.type !== OBJECT || !pointer.length) continue;
    const part = container.open(pointer);
    if (!part) continue;
    try {
      const element = xmlIn(part.data);
      if (element) result.push(element);
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      warn('An XML extension in the drawing could not be read');
    }
  }
  return result;
}
