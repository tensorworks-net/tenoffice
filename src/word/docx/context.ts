// What reading and writing the parts of a document needs beside the XML itself. It is DrawingML's context (the package, the
// part one is in, the media) with what is Word's own. `forPart` of drawing/ooxml/context.ts gives the one of another part.
import { resolveColor, toHex, type Color } from '../../core/color.ts';
import { keepXml, MediaReader, MediaWriter, type ReadContext as DrawingReader, type WriteContext as DrawingWriter } from '../../core/drawing/ooxml/context.ts';
import type { ReadOptions } from '../../core/document/document.ts';
import { namespaces } from '../../core/package/namespaces.ts';
import type { Package } from '../../core/package/opc.ts';
import { restoreElement } from '../../core/package/references.ts';
import { isElement, parseXml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { WordDocument } from '../model.ts';

export interface ReadContext extends DrawingReader {
  // Namespaces that this library does not know, declared at the top of the part: 'custom' → 'http://…'
  readonly foreign: Readonly<Record<string, string>>;
  // The same object for equal properties, so that what is worked out for them is worked out once.
  readonly shared: <P extends object>(props: P) => P;
  readonly stories: Map<string, string>;   // parts of headers and footers, and the ids they get
}

export interface WriteContext extends DrawingWriter {
  readonly rgb: (color: Color) => string;  // 'RRGGBB', whatever the color is made of
  readonly nextId: () => number;           // for markers and tracked changes
  readonly stories: Map<string, string>;   // the ids of headers and footers in use, and the parts they go to
  readonly linePitch: number;              // how high a line is, where spaces are counted in lines
}

export function readContext(file: Package, source: string, options: ReadOptions): ReadContext {
  const known = new Map<string, object>();
  return {
    package: file,
    source,
    media: new MediaReader(file),
    ...(options.onWarning && { warn: options.onWarning }),
    keep: () => {}, // whatever is not read is kept in the end: package.ts
    foreign: {},
    shared: (props) => {
      const key = JSON.stringify(props), same = known.get(key);
      if (!same) known.set(key, props);
      return (same ?? props) as typeof props;
    },
    stories: new Map(),
  };
}

export function writeContext(file: Package, source: string, document: WordDocument): WriteContext {
  const kept = new Set(Object.keys(document.kept?.parts ?? {}).map((name) => name.toLowerCase()));
  const media = new MediaWriter(file, document.media, '/word');
  const colors = { theme: document.theme.colors, ...(document.settings.colorMap && { map: document.settings.colorMap }) };
  const { type, linePitch } = document.section.grid ?? {};
  let id = 0;
  return {
    package: file,
    source,
    media,
    place: (part) => (kept.has(part.toLowerCase()) ? part : media.place(part)),
    rgb: (color) => toHex(resolveColor(color, colors)),
    nextId: () => ++id,
    stories: new Map(),
    linePitch: type && linePitch ? linePitch : 12,
  };
}

// ---- XML that is kept ----

export const foreignNamespaces = (root: XmlElement): Record<string, string> =>
  Object.fromEntries(Object.entries(root.attributes).flatMap(([name, uri]) => (name.startsWith('xmlns:') ? [[name.slice(6), uri]] : [])));

export function keepRaw(element: XmlElement, context: ReadContext): string {
  const declarations: Record<string, string> = {};
  if (Object.keys(context.foreign).length) declareForeign(element, context.foreign, declarations);
  return keepXml(Object.keys(declarations).length ? { ...element, attributes: { ...declarations, ...element.attributes } } : element, context);
}

function declareForeign(element: XmlElement, foreign: Readonly<Record<string, string>>, into: Record<string, string>): void {
  for (const name of [element.name, ...Object.keys(element.attributes)]) {
    const prefix = name.slice(0, Math.max(0, name.indexOf(':')));
    if (prefix && !(prefix in namespaces) && foreign[prefix]) into[`xmlns:${prefix}`] = foreign[prefix];
  }
  for (const node of element.children) if (isElement(node)) declareForeign(node, foreign, into);
}

export const restoreRaw = (kept: string, context: WriteContext): readonly XmlNode[] =>
  restoreElement(parseXml(`<kept>${kept}</kept>`), context.package, context.source, context.place).children;

// ---- headers and footers ----

// The id of the header or footer a relationship leads to: the name of its part, 'header1'.
export function storyOf(relationship: string | undefined, context: ReadContext): string | undefined {
  const part = context.package.relationship(context.source, relationship)?.target;
  if (!part || !context.package.has(part)) return undefined;
  let id = context.stories.get(part);
  if (id === undefined) {
    const name = part.slice(part.lastIndexOf('/') + 1).replace(/\.xml$/i, ''), used = new Set(context.stories.values());
    id = name;
    for (let i = 2; used.has(id); i++) id = `${name}-${i}`;
    context.stories.set(part, id);
  }
  return id;
}

// The relationship to one, whose part is written later: write.ts goes through all that are in `stories`.
export function relateStory(type: 'header' | 'footer', id: string | undefined, context: WriteContext): string | undefined {
  if (id === undefined) return undefined;
  // One text may be a header in one place and a footer in another, which has to be two parts.
  const key = `${type}:${id}`;
  let part = context.stories.get(key);
  if (part === undefined) {
    const used = new Set(context.stories.values());
    part = /^[\w-]+$/.test(id) ? `/word/${id}.xml` : `/word/${type}1.xml`;
    for (let i = 1; used.has(part) || context.package.has(part); i++) part = `/word/${type}${i}.xml`;
    context.stories.set(key, part);
  }
  return context.package.relate(context.source, type, part);
}
