// Excel repairs a workbook with more than 32,767 UTF-16 units in a cell.
// Keep the original once in the shared strings part. Only a cell carrying its
// reference and still showing the same prefix may use it.
import { crc32 } from '../../core/package/checksum.ts';
import { child, elements, writeXml, type XmlElement } from '../../core/package/xml.ts';
import { plainText, type RichText } from '../../core/text/text.ts';
import { LONGEST_TEXT, visibleText } from '../text-limit.ts';
import { readText, writeText } from './strings.ts';

const ID = '{BAE14C20-2380-40AF-A282-EF0471423DEE}', NS = 'urn:tenoffice:spreadsheet:text:1';

const OPEN = '<extLst><ext uri="' + ID + '">', CLOSE = '</ext></extLst>';
type Text = string | RichText;
interface Saved { readonly key: string; readonly item: string; readonly shown: string; readonly extension: string }
export interface Original { readonly value: Text; readonly shown: string }

export class TextBackups {
  readonly #items = new Map<Text, Saved>();

  save(original: Text, text: string): Saved {
    const saved = this.#items.get(original);
    if (saved) return saved;
    // Excel strips a redeclared default namespace here. It keeps the explicit x: prefix.
    const item = writeXml(writeText(original, 'x:si'), { declaration: false });
    // The index is unique in this book. Include the content in case a cell is pasted into another.
    const key = this.#items.size + '-' + crc32(new TextEncoder().encode(item)).toString(36);
    const extension = OPEN + '<original xmlns="' + NS + '" ref="' + key + '"/>' + CLOSE;
    const entry = { key, item, shown: visibleText(text), extension };
    this.#items.set(original, entry);
    return entry;
  }

  *write(): Generator<string> {
    if (!this.#items.size) return;
    yield OPEN + '<texts xmlns="' + NS + '">';
    for (const { key, item } of this.#items.values()) yield '<original key="' + key + '">' + item + '</original>';
    yield '</texts>' + CLOSE;
  }
}

function readOriginal(element: XmlElement): Original | undefined {
  const value = readText(child(element, 'x:si')), text = typeof value === 'string' ? value : plainText(value);
  return text.length > LONGEST_TEXT ? { value, shown: visibleText(text) } : undefined;
}

export function readOriginals(extensions: XmlElement, originals: Map<string, Original>): void {
  const ext = elements(extensions, 'x:ext').find((item) => item.attributes.uri === ID);
  const texts = child(ext, 'texts');
  if (texts?.attributes.xmlns !== NS) return;
  for (const element of elements(texts, 'original')) {
    const key = element.attributes.key, original = readOriginal(element);
    if (key && original) originals.set(key, original);
  }
}

export function recoverText(extensions: XmlElement, shown: string, originals?: ReadonlyMap<string, Original>): Text {
  if (shown.length < LONGEST_TEXT - 1 || shown.length > LONGEST_TEXT) return shown;
  const ext = elements(extensions, 'x:ext').find((item) => item.attributes.uri === ID);
  const original = child(ext, 'original');
  if (original?.attributes.xmlns !== NS) return shown;
  // Earlier versions kept the whole item inside each cell.
  const ref = original.attributes.ref, saved = ref === undefined ? readOriginal(original) : originals?.get(ref);
  return saved?.shown === shown ? saved.value : shown;
}
