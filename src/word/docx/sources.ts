// The sources of citations (§22.6): a custom XML part of its own, `b:Sources`.
import { entryOf, setEntry } from '../../core/entries.ts';
import { child, decodeXml, elements, isElement, serialize, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { Package } from '../../core/package/opc.ts';
import type { Bibliography, Person, Role, Source, SourceText, SourceType } from '../model.ts';
import { MAIN } from './parts.ts';

type StyleSheet = Exclude<Bibliography['style'], string>;
type StyleName = Extract<Bibliography['style'], string>;
// What Word does its styles with today.
const STYLE_SHEETS: Readonly<Record<StyleName, StyleSheet>> = {
  APA: { name: 'APA', file: '\\APASixthEditionOfficeOnline.xsl', version: '6' },
  MLA: { name: 'MLA', file: '\\MLASeventhEditionOfficeOnline.xsl', version: '7' },
  Chicago: { name: 'Chicago', file: '\\CHICAGO.XSL', version: '16' },
  IEEE: { name: 'IEEE', file: '\\IEEE2006OfficeOnline.xsl', version: '2006' },
};

// Elements go by the key with a capital letter, but for these.
const ELEMENTS: Readonly<Record<string, string>> = { url: 'URL', doi: 'DOI', kind: 'Type', language: 'LCID', type: 'SourceType', producer: 'ProducerName' };
const KEYS = new Map(Object.entries(ELEMENTS).map(([key, name]) => [name, key]));
const TEXTS: ReadonlySet<string> = new Set<SourceText>([
  'title', 'shortTitle', 'year', 'month', 'day', 'city', 'stateProvince', 'countryRegion', 'publisher', 'edition', 'volume', 'numberVolumes', 'issue', 'pages', 'chapterNumber', 'bookTitle', 'journalName',
  'periodicalTitle', 'publicationTitle', 'conferenceName', 'internetSiteTitle', 'url', 'yearAccessed', 'monthAccessed', 'dayAccessed', 'doi', 'standardNumber', 'institution', 'department', 'thesisType', 'medium',
  'version', 'comments', 'albumTitle', 'recordingNumber', 'productionCompany', 'distributor', 'broadcaster', 'broadcastTitle', 'station', 'theater', 'court', 'reporter', 'caseNumber', 'abbreviatedCaseNumber',
  'patentNumber', 'kind', 'language', 'guid', 'refOrder',
]);
const elementOf = (key: string): string => `b:${entryOf(ELEMENTS, key) ?? key[0]!.toUpperCase() + key.slice(1)}`;
const keyOf = (element: string): string => { const name = element.slice(2); return KEYS.get(name) ?? name[0]!.toLowerCase() + name.slice(1); };

export interface SourcesPart {
  readonly bibliography: Bibliography;
  readonly parts: readonly string[];       // that it was read from
}

export function readSources(file: Package, main: string): SourcesPart | undefined {
  for (const { target, type, external } of file.relationships(main)) {
    if (type !== 'customXml' || external) continue;
    const root = rootOf(file, target), props = root && file.related(target, 'customXmlProps');
    if (root) return { bibliography: read(root), parts: [target, ...(props === undefined ? [] : [props])] };
  }
  return undefined;
}

// Custom XML may be anything, large and damaged too, so only what begins like this is read.
function rootOf(file: Package, name: string): XmlElement | undefined {
  try {
    const root = /<(?:\w+:)?Sources[\s>]/.test(decodeXml((file.data(name) ?? new Uint8Array()).subarray(0, 1000))) ? file.xml(name) : undefined;
    return root?.name === 'b:Sources' ? root : undefined;
  } catch {
    return undefined;
  }
}

function read(root: XmlElement): Bibliography {
  const { SelectedStyle: file = '', StyleName: name = '', Version: version } = root.attributes;
  const known = Object.values(STYLE_SHEETS).find((sheet) => sheet.name === name && sheet.file.toLowerCase() === file.toLowerCase() && sheet.version === version);
  return { style: (known?.name as StyleName | undefined) ?? { name, file, ...(version !== undefined && { version }) }, sources: [...elements(root, 'b:Source')].map(readSource) };
}

function readSource(element: XmlElement): Source {
  const found: Record<string, string> = {}, people: Partial<Record<Role, readonly Person[] | string>> = {};
  let extra = '';
  for (const node of element.children) {
    if (!isElement(node)) continue;
    const key = keyOf(node.name);
    if (node.name === 'b:Author') for (const role of elements(node)) people[keyOf(role.name) as Role] = readPeople(role);
    else if ((key === 'type' || key === 'tag' || TEXTS.has(key)) && !(Object.hasOwn(found, key))) setEntry(found, key, textContent(node));
    else extra += serialize(node);
  }
  const { tag = '', type = 'Misc', ...texts } = found;
  return { tag, type: type as SourceType, ...(Object.keys(people).length && { people }), ...texts, ...(extra && { extra }) };
}

function readPeople(role: XmlElement): readonly Person[] | string {
  const corporate = child(role, 'b:Corporate');
  if (corporate) return textContent(corporate);
  return [...elements(child(role, 'b:NameList'), 'b:Person')].map((person) => Object.fromEntries([...elements(person)].map((name) => [keyOf(name.name), textContent(name)])));
}

// ---- writing ----

const DATA = 'application/xml', PROPS = 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml';
const STORE = '{8B2F1F0E-6C1D-4B7A-9E53-2D5A7C3E9B10}'; // any will do

export function writeSources({ style, sources }: Bibliography, file: Package): void {
  let number = 1;
  while (file.has(`/customXml/item${number}.xml`) || file.has(`/customXml/itemProps${number}.xml`)) number++;
  const name = `/customXml/item${number}.xml`, props = `/customXml/itemProps${number}.xml`, sheet = typeof style === 'string' ? STYLE_SHEETS[style] : style;
  file.set(name, DATA, xml('b:Sources', { SelectedStyle: sheet.file, StyleName: sheet.name, Version: sheet.version }, sources.map(writeSource)));
  file.set(props, PROPS, xml('ds:datastoreItem', { 'ds:itemID': STORE }, xml('ds:schemaRefs', null, xml('ds:schemaRef', { 'ds:uri': 'http://schemas.openxmlformats.org/officeDocument/2006/bibliography' }))));
  file.relate(MAIN, 'customXml', name);
  file.relate(name, 'customXmlProps', props);
}

// In a document that is shared anyone may add others, which are left out if no element can be called that.
const named = <T>(values: Readonly<Record<string, T>>): [string, T][] => Object.entries(values).filter(([key]) => /^[a-z]\w*$/i.test(key));

const writeSource = ({ tag, type, people, extra, ...texts }: Source): XmlElement => xml('b:Source', null,
  named({ tag, type, ...texts }).map(([key, text]) => xml(elementOf(key), null, text)),
  people && xml('b:Author', null, named(people).map(([role, who]) => xml(elementOf(role), null, typeof who === 'string' ? xml('b:Corporate', null, who) : xml('b:NameList', null, who.map(writePerson))))),
  extra !== undefined && { raw: extra });
const writePerson = (person: Person): XmlElement => xml('b:Person', null, (['last', 'first', 'middle'] as const).map((key) => person[key] !== undefined && xml(elementOf(key), null, person[key])));
