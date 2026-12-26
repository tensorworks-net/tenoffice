// <office:settings> (§3.10): what the application wants to remember, among it a few switches that change the layout. And
// the parts of a file that are kept as they are: macros, forms, toolbars.
import type { KeptPart, OfficeDocument } from '../document/document.ts';
import { entryOf, setEntry } from '../entries.ts';
import { child, decodeXml, elements, parseXml, serialize, textContent, xml, type XmlElement } from '../package/xml.ts';
import { mended } from './kept.ts';
import type { OdfFile } from './package.ts';
import { number } from './values.ts';

export type SettingValue = string | number | boolean;

const CONFIGURATION = 'ooo:configuration-settings', VIEW = 'ooo:view-settings';
const itemsOf = (file: OdfFile, set: string): XmlElement | undefined => {
  for (const element of elements(file.section('settings.xml', 'office:settings'), 'config:config-item-set')) if (element.attributes['config:name'] === set) return element;
  return undefined;
};
const read = (set: XmlElement | undefined): ReadonlyMap<string, SettingValue> => new Map([...elements(set, 'config:config-item')].map((element) => {
  const text = textContent(element), type = element.attributes['config:type'];
  return [element.attributes['config:name'] ?? '', type === 'boolean' ? text === 'true' : type === 'string' || type === 'base64Binary' ? text : number(text) ?? 0];
}));

export const readConfiguration = (file: OdfFile): ReadonlyMap<string, SettingValue> => read(itemsOf(file, CONFIGURATION));

// Of the first view of the document
export function readView(file: OdfFile): ReadonlyMap<string, SettingValue> {
  const views = [...elements(itemsOf(file, VIEW), 'config:config-item-map-indexed')][0];
  return new Map([...read(itemsOf(file, VIEW)), ...read(child(views, 'config:config-item-map-entry'))]);
}
export const viewEntry = (file: OdfFile): XmlElement | undefined => child([...elements(itemsOf(file, VIEW), 'config:config-item-map-indexed')][0], 'config:config-item-map-entry');

// Printers are those of whoever saved it. The last ones are read from the document, and written by what it says then.
const FORGOTTEN = /^(Printer(Setup|Name)|CurrentDatabase|Rsid(Root)?|RedlineProtectionKey|TabsRelativeToIndent$|GutterAtTop$|ParagraphSummation$)/;

// How it was looked at is not kept, but for what changes the document that one sees.
const KEPT_VIEW: ReadonlySet<string> = new Set(['ShowRedlineChanges']);

export const configItem = (name: string, value: SettingValue): XmlElement =>
  xml('config:config-item', { 'config:name': name, 'config:type': typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'int' : 'string' }, String(value));

export function writeSettings(own: Readonly<Record<string, SettingValue | undefined>>, kept: XmlElement | undefined, view: readonly XmlElement[] = []): XmlElement {
  const items = Object.entries(own).filter((entry): entry is [string, SettingValue] => entry[1] !== undefined), names = new Set(items.map(([name]) => name));
  const [shown, others] = [true, false].map((inView) => [...elements(kept)].filter(({ attributes: { 'config:name': name = '' } }) => !names.has(name) && KEPT_VIEW.has(name) === inView)) as [XmlElement[], XmlElement[]];
  return xml('office:settings', null,
    view.length + shown.length > 0 && xml('config:config-item-set', { 'config:name': VIEW }, shown, view),
    others.length + items.length > 0 && xml('config:config-item-set', { 'config:name': CONFIGURATION }, others, items.map(([name, value]) => configItem(name, value))));
}

// ---- kept ----

const encode = (element: XmlElement): KeptPart => ({ type: 'text/xml', data: new TextEncoder().encode(serialize(element)) });
const DROPPED = /^(content|styles|meta|settings)\.xml$|^mimetype$|^META-INF\/|^(Thumbnails|Pictures|ObjectReplacements|Media)\/|^layout-cache$|^(Object|Obj)\b|\/$|^manifest\.rdf$/;

// What of the file has no place in the model. Elements of the document itself have names that begin with 'office:'.
export function keepParts(file: OdfFile, used: ReadonlySet<string>, more: Readonly<Record<string, XmlElement | undefined>> = {}): OfficeDocument['kept'] {
  const parts: Record<string, KeptPart> = {};
  for (const name of file.isFlat ? [] : file.names) {
    if (DROPPED.test(name) || used.has(name)) continue;
    const data = file.data(name);
    if (data) setEntry(parts, name, { type: file.type(name) || (name.endsWith('.xml') ? 'text/xml' : ''), data });
  }
  const set = [...elements(itemsOf(file, CONFIGURATION))].filter(({ attributes }) => !FORGOTTEN.test(attributes['config:name'] ?? '')), view = [...elements(itemsOf(file, VIEW))].filter((element) => KEPT_VIEW.has(element.attributes['config:name'] ?? '') && textContent(element) === 'false');
  const configuration = xml('config:config-item-set', { 'config:name': CONFIGURATION }, set, view);
  const scripts = file.section('content.xml', 'office:scripts');
  for (const [name, element] of Object.entries({ 'office:settings': configuration, 'office:scripts': scripts, ...more })) if (element && [...elements(element)].length) setEntry(parts, name, encode(mended(element)));
  return { format: 'odf', parts };
}

export function keptPart({ kept }: Pick<OfficeDocument, 'kept'>, name: string): XmlElement | undefined {
  const part = kept?.format === 'odf' ? entryOf(kept.parts, name) : undefined;
  if (!part) return undefined;
  try {
    return parseXml(decodeXml(part.data));
  } catch {
    return undefined;                      // somebody has put something else there
  }
}
export function keptParts({ kept }: Pick<OfficeDocument, 'kept'>, warn: (message: string) => void): Readonly<Record<string, KeptPart>> {
  if (kept?.format === 'odf') return kept.parts;
  if (Object.values(kept?.parts ?? {}).some(({ type }) => /vbaProject/i.test(type))) warn('Macros of Microsoft Office cannot be written in this format');
  return {};
}
