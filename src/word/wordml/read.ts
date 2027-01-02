// Turns the one file into the parts that the same document has since Word 2007, for the reader of those to read.
import { fromBase64 } from '../../core/base64.ts';
import { DocumentError, type ReadOptions } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { Allowance } from '../../core/limits.ts';
import { Package } from '../../core/package/opc.ts';
import { child, elements, isElement, parseXml, textContent, xml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { drawingsOf, readParts } from '../docx/read.ts';
import type { WordDocument } from '../model.ts';
import { attributeName, attributeValue, elementName } from './names.ts';

export async function read(data: Uint8Array, options: ReadOptions = {}): Promise<WordDocument> {
  const root = parseXml(data, { allowance: new Allowance('elements', options) });
  if (root.name !== 'w03:wordDocument' || !child(root, 'w03:body')) throw new DocumentError('damaged', 'There is no document in the file');
  const { file } = new Conversion(root);
  return readParts(file, options, await drawingsOf(file)).document;
}

const TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
const MAIN = '/word/document.xml';
const PICTURES: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', emz: 'image/x-emz', wmz: 'image/x-wmz', emf: 'image/x-emf', wmf: 'image/x-wmf', pcz: 'image/x-pcz' };
const TAGS = 'urn:schemas-microsoft-com:office:smarttags';

// Where the text is in one of these, elements of foreign namespaces are tags around it.
const TAGGED: ReadonlySet<string> = new Set(['w03:body', 'w03:p', 'w03:tc', 'w03:tr', 'w03:tbl', 'w03:hdr', 'w03:ftr', 'w03:hlink', 'w03:txbxContent', 'wx:sect', 'wx:sub-section']);
// Hints for other programs that stand around paragraphs.
const HINTS: ReadonlySet<string> = new Set(['wx:sect', 'wx:sub-section', 'wx:pBdrGroup', 'wx:pBdr']);

const CHANGES: Readonly<Record<string, string>> = { 'Word.Insertion': 'w:ins', 'Word.Deletion': 'w:del' };
const RANGES: Readonly<Record<string, string>> = {
  'Word.Bookmark.Start': 'w:bookmarkStart', 'Word.Bookmark.End': 'w:bookmarkEnd', 'Word.Comment.Start': 'w:commentRangeStart', 'Word.Comment.End': 'w:commentRangeEnd',
};

class Conversion {
  readonly file = new Package();
  readonly #root: XmlElement;
  readonly #space: Record<string, string>;                         // whether spaces at the ends of texts count, which is said once for all of them
  readonly #pictures = new Map<string, string>();                  // the parts, by the names they go by in the file
  readonly #comments: XmlElement[] = [];
  readonly #notes: Record<string, XmlElement[]> = { footnote: [], endnote: [] };
  #stories = 0;
  #part = MAIN;                                                    // the one that is being made

  constructor(root: XmlElement) {
    this.#root = root;
    this.#space = root.attributes['xml:space'] === 'preserve' ? { 'xml:space': 'preserve' } : {};
    const { file } = this;
    file.relate('', 'officeDocument', MAIN);
    this.#collect(root);
    const part = (relationship: string, name: string, content: XmlNode[]): void => {
      if (!content.some(isElement)) return;
      this.#add(`/word/${relationship}.xml`, relationship, xml(name, null, content));
    };
    const inside = (name: string, ...names: string[]): XmlElement[] => [...elements(child(root, name))].filter((element) => names.includes(element.name));

    // Styles: what a document begins with are the fonts.
    const fonts = child(child(root, 'w03:fonts'), 'w03:defaultFonts');
    part('styles', 'w:styles', [
      ...(fonts ? [xml('w:docDefaults', null, xml('w:rPrDefault', null, xml('w:rPr', null, this.#as(fonts, 'w:rFonts'))), xml('w:pPrDefault'))] : []),
      ...this.#all(inside('w03:styles', 'w03:latentStyles', 'w03:style')),
    ]);
    part('numbering', 'w:numbering', this.#all(inside('w03:lists', 'w03:listPicBullet', 'w03:listDef', 'w03:list')));
    part('fontTable', 'w:fonts', this.#all(inside('w03:fonts', 'w03:font')));

    const settings = child(root, 'w03:docPr');
    for (const type of ['footnote', 'endnote']) {
      const separators = [...elements(child(settings, `w03:${type}Pr`), `w03:${type}`)];
      this.#within(`/word/${type}s.xml`, () => separators.forEach((note, index) => entryOf(this.#notes, type)!.push(this.#element(note, { 'w:id': String(index - 1) }))));
    }
    part('settings', 'w:settings', this.#all([...elements(settings)]).map((node) => (isElement(node) && /^w:(foot|end)notePr$/.test(node.name)
      ? { ...node, children: node.children.filter((inner) => !isElement(inner) || !/note$/.test(inner.name)) } : node)));

    const background = child(child(child(root, 'w03:body'), 'w03:bgPict'), 'w03:background'), color = background?.attributes['w03:bgcolor']?.replace('#', '');
    file.set(MAIN, `${TYPE}document.main+xml`, xml('w:document', this.#space, color && xml('w:background', { 'w:color': color }), this.#element(child(root, 'w03:body')!)));

    // What the text has brought to light.
    part('comments', 'w:comments', this.#comments);
    for (const type of ['footnote', 'endnote']) part(`${type}s`, `w:${type}s`, entryOf(this.#notes, type)!);
    this.#properties();
  }

  #add(name: string, relationship: string, root: XmlElement): string {
    this.file.set(name, `${TYPE}${relationship}+xml`, { ...root, attributes: { ...root.attributes, ...this.#space } });
    return this.file.relate(MAIN, relationship, name);
  }

  #within<T>(part: string, make: () => T): T {
    const before = this.#part;
    this.#part = part;
    try {
      return make();
    } finally {
      this.#part = before;
    }
  }

  // Pictures stand where they are first used, for all that use them.
  #collect(element: XmlElement): void {
    for (const inner of elements(element)) {
      const name = inner.name === 'w03:binData' ? inner.attributes['w03:name'] : undefined;
      if (name === undefined) {
        this.#collect(inner);
        continue;
      }
      const extension = /\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? '', type = entryOf(PICTURES, extension);
      if (!type || this.#pictures.has(name)) continue;
      const part = `/word/media/image${this.#pictures.size + 1}.${extension}`;
      this.file.set(part, type, fromBase64(textContent(inner)));
      this.#pictures.set(name, part);
    }
  }

  // ---- elements ----

  readonly #all = (nodes: readonly XmlNode[]): XmlNode[] => nodes.flatMap((node) => (isElement(node) ? this.#convert(node) : [node]));

  // Only its names are other ones.
  #element(element: XmlElement, more?: Record<string, string>): XmlElement {
    const own = element.name.slice(element.name.indexOf(':') + 1);
    const children = TAGGED.has(element.name) ? element.children.flatMap((node) => (isElement(node) ? this.#tag(node) ?? this.#convert(node) : [node])) : this.#all(element.children);
    return { name: element.name.startsWith('w03:') ? `w:${elementName(own)}` : element.name, attributes: { ...this.#attributes(element, own), ...more }, children };
  }
  readonly #as = (element: XmlElement, name: string): XmlElement => ({ ...this.#element(element), name });

  #attributes({ attributes }: XmlElement, element: string): Record<string, string> {
    return Object.fromEntries(Object.entries(attributes).flatMap(([key, value]) => {
      if (key === 'src' && this.#pictures.has(value)) return [['r:id', this.file.relate(this.#part, 'image', this.#pictures.get(value)!)]];
      const name = key.startsWith('w03:') ? key.slice(4) : undefined;
      return [name === undefined ? [key, value] : [`w:${attributeName(name)}`, attributeValue(element, name, value)]];
    }));
  }

  #convert(element: XmlElement): XmlNode[] {
    if (HINTS.has(element.name)) return this.#all(element.children);
    if (element.name.startsWith('wx:')) return [];
    switch (element.name) {
      case 'aml:annotation': return this.#annotation(element);
      case 'w03:hlink': return [this.#link(element)];
      case 'w03:hdr': case 'w03:ftr': return this.#story(element);
      case 'w03:footnote': case 'w03:endnote': return this.#note(element);
      case 'w03:binData': case 'w03:bgPict': return [];
      default: return [this.#element(element)];
    }
  }

  // Tracked changes, bookmarks and comments all are annotations.
  #annotation(element: XmlElement): XmlNode[] {
    const { 'aml:id': id = '0', 'aml:author': author, 'aml:createdate': date, 'w03:type': type = '', 'w03:name': name, 'w03:initials': initials } = element.attributes;
    const content = child(element, 'aml:content')?.children ?? [], who = { 'w:id': id, 'w:author': author, 'w:date': date };
    if (entryOf(CHANGES, type)) return [xml(entryOf(CHANGES, type)!, who, this.#all(content))];
    if (entryOf(RANGES, type)) return [xml(entryOf(RANGES, type)!, { 'w:id': id, 'w:name': name, 'w:colFirst': element.attributes['w03:col-first'], 'w:colLast': element.attributes['w03:col-last'] })];
    if (type === 'Word.Comment') {
      this.#within('/word/comments.xml', () => this.#comments.push(xml('w:comment', { ...who, 'w:initials': initials }, this.#all(content))));
      return [xml('w:commentReference', { 'w:id': id })];
    }
    const before = type === 'Word.Formatting' ? content.find(isElement) : undefined;
    return before ? [xml(`w:${elementName(before.name.slice(4))}Change`, who, this.#element(before))] : [];
  }

  #link(element: XmlElement): XmlElement {
    const { 'w03:dest': url, 'w03:bookmark': anchor, 'w03:target': frame, 'w03:screenTip': tooltip } = element.attributes;
    return xml('w:hyperlink', { 'r:id': url && this.file.relate(this.#part, 'hyperlink', url, { external: true }), 'w:anchor': anchor, 'w:tgtFrame': frame, 'w:tooltip': tooltip }, this.#element(element).children);
  }

  #story(element: XmlElement): XmlNode[] {
    const kind = element.name === 'w03:hdr' ? 'header' : 'footer', type = element.attributes['w03:type'] ?? 'odd';
    const name = `/word/${kind}${++this.#stories}.xml`, content = this.#within(name, () => this.#element(element));
    return [xml(`w:${kind}Reference`, { 'w:type': type === 'odd' ? 'default' : type, 'r:id': this.#add(name, kind, { ...content, attributes: {} }) })];
  }

  #note(element: XmlElement): XmlNode[] {
    const type = element.name.slice(4), notes = entryOf(this.#notes, type)!, id = String(notes.length + 1);
    notes.push(this.#within(`/word/${type}s.xml`, () => this.#element(element, { 'w:id': id })));
    return [xml(`w:${type}Reference`, { 'w:id': id, 'w:customMarkFollows': element.attributes['w03:suppressRef'] })];
  }

  // Custom XML and smart tags are elements of their own in the text.
  #tag(element: XmlElement): XmlNode[] | undefined {
    const [prefix = '', name = ''] = element.name.split(':'), uri = this.#root.attributes[`xmlns:${prefix}`] ?? element.attributes[`xmlns:${prefix}`];
    if (!name || uri === undefined) return undefined;
    const smart = uri === TAGS, attributes = Object.entries(element.attributes).filter(([key]) => !key.startsWith('xmlns:') && !key.startsWith('w03:'));
    const content = element.children.flatMap((node) => (isElement(node) ? this.#tag(node) ?? this.#convert(node) : [node]));
    return [xml(smart ? 'w:smartTag' : 'w:customXml', { 'w:uri': uri, 'w:element': name },
      attributes.length > 0 && xml(smart ? 'w:smartTagPr' : 'w:customXmlPr', null, attributes.map(([key, value]) => xml('w:attr', { 'w:name': key.slice(key.indexOf(':') + 1), 'w:val': value }))),
      content)];
  }

  // ---- properties ----

  #properties(): void {
    const own = new Map([...elements(child(this.#root, 'o:DocumentProperties'))].map((element) => [element.name.slice(2), textContent(element)]));
    const make = (names: Readonly<Record<string, string>>): XmlElement[] => Object.entries(names).flatMap(([from, to]) => (own.has(from) ? [xml(to, null, own.get(from)!)] : []));
    const add = (name: string, type: string, relationship: string, root: XmlElement): void => {
      if (!root.children.length) return;
      this.file.set(name, type, root);
      this.file.relate('', relationship, name);
    };
    add('/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml', 'core-properties', xml('cp:coreProperties', null, make(CORE)));
    add('/docProps/app.xml', 'application/vnd.openxmlformats-officedocument.extended-properties+xml', 'extended-properties', xml('ep:Properties', null, make(APP)));
    add('/docProps/custom.xml', 'application/vnd.openxmlformats-officedocument.custom-properties+xml', 'custom-properties', xml('op:Properties', null,
      [...elements(child(this.#root, 'o:CustomDocumentProperties'))].map((element, index) => {
        const type = Object.entries(element.attributes).find(([key]) => key.endsWith(':dt'))?.[1] ?? '';
        return xml('op:property', { fmtid: '{D5CDD505-2E9C-101B-9397-08002B2CF9AE}', pid: index + 2, name: unescaped(element.name.slice(element.name.indexOf(':') + 1)) }, xml(entryOf(CUSTOM, type) ?? 'vt:lpwstr', null, textContent(element)));
      })));
  }
}

const CORE = {
  Title: 'dc:title', Subject: 'dc:subject', Author: 'dc:creator', Keywords: 'cp:keywords', Description: 'dc:description', LastAuthor: 'cp:lastModifiedBy', Revision: 'cp:revision',
  LastPrinted: 'cp:lastPrinted', Created: 'dcterms:created', LastSaved: 'dcterms:modified', Category: 'cp:category',
};
const APP = { Template: 'ep:Template', Manager: 'ep:Manager', Company: 'ep:Company' };
const CUSTOM: Readonly<Record<string, string>> = { float: 'vt:r8', boolean: 'vt:bool', 'dateTime.tz': 'vt:filetime' };

// Names of properties may have characters in them that those of elements may not: My_x0020_name.
const unescaped = (name: string): string => name.replace(/_x([0-9A-Fa-f]{4})_/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
