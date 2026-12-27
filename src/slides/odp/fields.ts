// The field types Impress uses in DrawingML, including its four ways to show a file name.
import type { TextField } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import { textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import { pageValue, slideName } from '../resolve/fields.ts';
import type { Sheet } from '../resolve/index.ts';

const FILES = { file: 'full', file1: 'path', file2: 'name', file3: 'name-and-extension' };

export function readPageField(element: XmlElement, count: number, name: string): TextField | undefined {
  const make = (field: string, text: string): TextField => ({ type: 'field', field, text });
  switch (element.name) {
    case 'text:page-count': return make('slidecount', String(count));
    case 'loext:page-name': case 'text:page-name': return make('slidename', name || textContent(element));
    case 'text:author-name': return element.attributes['text:fixed'] === 'true' ? undefined : make('author', textContent(element));
    case 'text:file-name': {
      const display = element.attributes['text:display'] ?? 'full';
      const field = Object.entries(FILES).find(([, mode]) => mode === display)?.[0];
      return field ? make(field, textContent(element)) : undefined;
    }
    default: return undefined;
  }
}

export function writePageField(field: TextField, sheet: Sheet): XmlElement | undefined {
  const name = sheet.slide && slideName(sheet.slide, Number(sheet.path[1]));
  const text = pageValue(field, sheet.presentation.slides.length, name) ?? field.text;
  switch (field.field) {
    case 'slidecount': return xml('text:page-count', null, text);
    case 'slidename': return xml('loext:page-name', null, text);
    case 'author': return xml('text:author-name', { 'text:fixed': 'false' }, text);
    default: {
      const display = entryOf(FILES, field.field);
      return display ? xml('text:file-name', { 'text:display': display }, text) : undefined;
    }
  }
}
