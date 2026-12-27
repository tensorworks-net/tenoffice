// The parts of a document's file: what they are called, their types, and how a reader gets at them.
import type { Warning } from '../../core/document/document.ts';
import { DocumentError } from '../../core/document/document.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { namespaces } from '../../core/package/namespaces.ts';
import { chooseAlternates, type Package } from '../../core/package/opc.ts';
import { elements, isElement, parseXml, writeXml, XmlError, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { chooseContent, LATER, UNDERSTOOD } from './alternates.ts';

const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
const MS_RELATIONSHIPS = 'http://schemas.microsoft.com/office/';
export const MAIN = '/word/document.xml';

export interface PartKind {
  readonly relationship: string;
  readonly name: string;
  readonly type: string;
  readonly uri?: string;                   // of the relationship, if it is not one of the standard's
}
const part = (relationship: string, uri?: string, name = relationship, type = `${WORD}${name}+xml`): PartKind => ({ relationship, name: `/word/${name}.xml`, type, ...(uri && { uri: MS_RELATIONSHIPS + uri }) });
export const PARTS = {
  styles: part('styles'),
  numbering: part('numbering'),
  settings: part('settings'),
  fontTable: part('fontTable'),
  footnotes: part('footnotes'),
  endnotes: part('endnotes'),
  comments: part('comments'),
  commentsExtended: part('commentsExtended', '2011/relationships/commentsExtended'),
  commentsIds: part('commentsIds', '2016/09/relationships/commentsIds'),
  commentsExtensible: part('commentsExtensible', '2018/08/relationships/commentsExtensible'),
  theme: { relationship: 'theme', name: '/word/theme/theme1.xml', type: 'application/vnd.openxmlformats-officedocument.theme+xml' },
} as const satisfies Readonly<Record<string, PartKind>>;
export const STORY_TYPES = { header: `${WORD}header+xml`, footer: `${WORD}footer+xml` } as const;

// These names are reserved before the document, styles and other parts are written. OPC ignores case.
const FIXED = new Set([MAIN, ...Object.values(PARTS).map(({ name }) => name)].map((name) => name.toLowerCase()));
export const isFixedPart = (name: string): boolean => FIXED.has(name.toLowerCase());

// ---- reading ----

export class Loader {
  readonly file: Package;
  readonly main: string;
  readonly #warn: (warning: Warning) => void;
  readonly #themed: boolean;               // there is a theme
  #strict = false;                         // which the main part says, and that is the first to be loaded

  constructor(file: Package, main: string, warn: (warning: Warning) => void) {
    this.file = file;
    this.main = main;
    this.#warn = warn;
    this.#themed = this.partOf(PARTS.theme) !== undefined;
  }

  partOf(kind: PartKind): string | undefined {
    return this.file.related(this.main, kind.relationship);
  }

  // The root of a part, or undefined if there is none or it makes no sense: the rest of the document may.
  load(name: string | undefined): XmlElement | undefined {
    const root = name !== undefined && this.file.has(name) ? this.#rootOf(name) : undefined;
    this.#strict ||= root?.attributes['w:conformance'] === 'strict';
    const known = root && onlyRoot(withoutForeign(this.#strict ? shapesOfStrict(root) : root));
    return known && !this.#themed ? withoutTheme(known) : known;
  }

  #rootOf(name: string): XmlElement | undefined {
    try {
      return this.file.xml(name);
    } catch (error) {
      if (!(error instanceof XmlError || error instanceof DocumentError)) throw error;
      this.#warn({ message: `A part could not be read: ${error.message}`, where: name });
      return error instanceof XmlError && name !== this.main ? beforeDamage(this.file.data(name)!) : undefined;
    }
  }

  // The same for parts that are lists of definitions, where a choice between versions can be made right away.
  definitions(name: string | undefined): XmlElement | undefined {
    const root = this.load(name);
    return root && chooseAlternates(root, UNDERSTOOD);
  }
}

// What is whole of a part that is damaged further on. Word does so with styles, as was measured; with comments, notes and headers
// it is done here so that less is lost. Without the text itself Word gives up, and so does the reader.
function beforeDamage(data: Uint8Array): XmlElement | undefined {
  const children: XmlElement[] = [];
  let root: XmlElement | undefined;
  try {
    parseXml(data, { isPiece: (_, parents) => parents.length === 1, take: (child, parents) => { root = parents[0]; children.push(child); } });
  } catch (error) {
    if (!(error instanceof XmlError)) throw error;
  }
  return root && { ...root, children };
}

// The root may be a choice between two.
function onlyRoot(root: XmlElement): XmlElement {
  const [only, more] = root.name === 'mc:AlternateContent' ? elements(chooseContent(root).content) : [];
  return only && !more ? only : root;
}

// In strict files Word has its shapes in the namespace of the drawing around them, and their text in yet another one.
const SHAPES: Readonly<Record<string, string>> = { 'wp:wsp': 'wps', 'wp:wgp': 'wpg', 'wp:grpSp': 'wpg', 'wp:wpc': 'wpc' };
function shapesOfStrict(element: XmlElement, around = ''): XmlElement {
  const inside = entryOf(SHAPES, element.name) ?? around, text = element.name === 'wne:txbxContent';
  const name = text ? 'w:txbxContent' : inside && element.name.startsWith('wp:') ? inside + element.name.slice(2) : element.name;
  return { ...element, name, children: element.children.map((node) => (isElement(node) ? shapesOfStrict(node, text ? '' : inside) : node)) };
}

// Colors of a theme that is not there are what they were when the file was made.
const THEMED = [[['w:fill'], ['w:themeFill', 'w:themeFillTint', 'w:themeFillShade']], [['w:color', 'w:val'], ['w:themeColor', 'w:themeTint', 'w:themeShade']]] as const;
function withoutTheme(element: XmlElement): XmlElement {
  const attributes = { ...element.attributes };
  for (const [colors, names] of THEMED) if (colors.some((name) => /^[\da-f]{6}$/i.test(attributes[name] ?? ''))) for (const name of names) delete attributes[name];
  return { ...element, attributes, children: element.children.map((node) => (isElement(node) ? withoutTheme(node) : node)) };
}

// Namespaces that this library does not know. What a reader may pass over is left out, as Word does; the others are
// declared again where they are used, for that is what may be kept.
function withoutForeign(root: XmlElement): XmlElement {
  const foreign = new Map(Object.entries(root.attributes).flatMap(([name, uri]) => (name.startsWith('xmlns:') ? [[name.slice(6), uri] as const] : [])));
  if (!foreign.size) return root;
  const ignorable = new Set((root.attributes['mc:Ignorable'] ?? '').split(' ')), prefixes = new Map<string, string | undefined>();
  const prefixOf = (name: string): string | undefined => {
    let prefix = prefixes.get(name);
    if (prefix === undefined && !prefixes.has(name)) {
      const before = name.slice(0, Math.max(0, name.indexOf(':')));
      prefixes.set(name, (prefix = before && !(Object.hasOwn(namespaces, before)) && foreign.has(before) ? before : undefined));
    }
    return prefix;
  };
  // Most elements have nothing to do with it, and stay the same objects.
  const visit = (element: XmlElement, top: boolean): XmlElement => {
    const names = Object.keys(element.attributes), own = prefixOf(element.name);
    let children: XmlNode[] | undefined; // if they are not what they were
    for (const [i, node] of element.children.entries()) {
      const prefix = isElement(node) ? prefixOf(node.name) : undefined, kept = prefix && ignorable.has(prefix) ? undefined : isElement(node) ? visit(node, false) : node;
      if (kept !== node) children ??= element.children.slice(0, i);
      if (kept !== undefined) children?.push(kept);
    }
    if (!top && !own && element.name !== 'mc:Choice' && !names.some(prefixOf)) return children ? { ...element, children } : element;
    const attributes: Record<string, string> = {}, declared = new Set(own && [own]);
    for (const name of names) {
      const prefix = prefixOf(name);
      if (prefix ? ignorable.has(prefix) : top && name.startsWith('xmlns:')) continue;
      if (prefix) declared.add(prefix);
      setEntry(attributes, name, entryOf(element.attributes, name)!);
    }
    if (element.name === 'mc:Choice') for (const prefix of (element.attributes['Requires'] ?? '').split(' ')) if (foreign.has(prefix)) declared.add(prefix);
    for (const prefix of declared) attributes[`xmlns:${prefix}`] ??= foreign.get(prefix)!;
    return { name: element.name, attributes, children: children ?? element.children };
  };
  return visit(root, true);
}

// ---- writing ----

// A part as Word has it: with everything declared that came after the standard, for a reader that does not know it.
export function setPart(file: Package, name: string, type: string, root: XmlElement): void {
  file.set(name, type, writeXml({ ...root, attributes: { ...root.attributes, 'mc:Ignorable': LATER.join(' ') } }, { declare: ['w', 'r', 'mc', ...LATER] }));
}

export function addPart(file: Package, { name, type, relationship, uri }: PartKind, root: XmlElement): void {
  setPart(file, name, type, root);
  file.relate(MAIN, relationship, name, { ...(uri && { uri }) });
}
