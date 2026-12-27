// What reading and writing the parts of a document needs beside the XML itself. It is DrawingML's context (the package, the
// part one is in, the media) with what is Word's own. `forPart` of drawing/ooxml/context.ts gives the one of another part.
import { resolveColor, toHex, type Color } from '../../core/color.ts';
import { keepXml, MediaReader, MediaWriter, type ReadContext as DrawingReader, type WriteContext as DrawingWriter } from '../../core/drawing/ooxml/context.ts';
import { ShapeNumbers } from '../../core/drawing/ooxml/ids.ts';
import type { DocumentProperties, ReadOptions } from '../../core/document/document.ts';
import { documentKeeper, type Keeper, MAIN_TARGET, restore } from '../../core/document/kept.ts';
import { maxOf } from '../../core/lists.ts';
import { isOffice } from '../../core/package/namespaces.ts';
import type { Package } from '../../core/package/opc.ts';
import { isElement, parseXml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import type { WordDocument } from '../model.ts';
import { styleSheet } from '../resolve/styles.ts';
import { Stores } from './bindings.ts';
import { controlNumbers } from './control-ids.ts';
import { NONE } from './flow.ts';
import { isFixedPart } from './parts.ts';
import { spacesBelow, StyleSpaces, type Spaces, type SpacesBelow } from './spacing.ts';
import { integer } from './values.ts';

export type DrawingReaders = Partial<typeof import('./read-drawings.ts') & typeof import('./read-vml.ts')> & Pick<DrawingReader, 'charts'>;

export interface ReadContext extends DrawingReader {
  readonly drawings?: DrawingReaders;       // if there are any, for the kinds that there are
  // The same object for equal properties, so that what is worked out for them is worked out once.
  readonly shared: <P extends object>(props: P) => P;
  // What an element of properties says, read once however many say the same: in most files these are few.
  readonly known: <P extends object>(element: XmlElement, kind: string, read: () => P) => P;
  readonly stories: Map<string, string>;   // parts of headers and footers, and the ids they get
  readonly keeper: Keeper;                 // of the parts that the model has no place for
  readonly stores: Stores;
  readonly spaces: StyleSpaces;
  readonly below?: Spaces;                 // while a style is read: what it is based on
}

export interface WriteContext extends DrawingWriter {
  readonly rgb: (color: Color) => string;  // 'RRGGBB', whatever the color is made of
  readonly nextId: () => number;           // for markers and tracked changes
  readonly controlNumber: (id: string) => number;
  readonly stories: Map<string, string>;   // the ids of headers and footers in use, and the parts they go to
  readonly listNumber: (id: string) => number; // the w:numId of a list
  readonly isRtl: (props: ParagraphProps) => boolean;
  readonly linePitch: number;              // how high a line is, where spaces are counted in lines
  readonly spacesBelow: SpacesBelow;
  readonly basedOn?: string | undefined;   // while a style is written: what it is based on
  readonly place: (part: string) => string | undefined;
  readonly stores: Stores;
}

// `read` holds the parts, in small letters, that the model has a place for.
export function readContext(file: Package, source: string, read: ReadonlySet<string>, properties: DocumentProperties, options: ReadOptions, styles?: XmlElement, drawings?: DrawingReaders): ReadContext {
  const byProps = new Map<string, object>([['{}', NONE]]), byElement = new Map<string, Map<string, object>>();
  const shared = <P extends object>(props: P): P => {
    const key = JSON.stringify(props), same = byProps.get(key);
    if (!same) byProps.set(key, props);
    return (same ?? props) as P;
  };
  const media = new MediaReader(file), keeper = documentKeeper(file, source,
    (part) => read.has(part.toLowerCase()) || Object.values(media.media).some(({ name }) => name === part));
  return {
    package: file,
    source,
    media,
    ...(options.onWarning && { warn: options.onWarning }),
    ...(drawings && { drawings, ...(drawings.charts && { charts: drawings.charts }) }),
    // Pictures that kept XML leads to go with the others.
    keep: (part) => {
      if (/^image\//.test(file.type(part))) media.add(part);
      else keeper.part(part);
    },
    keeper,
    shared,
    known(element, kind, read) {
      let all = byElement.get(kind);
      if (!all) byElement.set(kind, (all = new Map()));
      const key = JSON.stringify(element), same = all.get(key);
      if (same) return same as ReturnType<typeof read>;
      const props = shared(read());
      all.set(key, props);
      return props;
    },
    stories: new Map(),
    stores: new Stores(file, source, properties),
    spaces: new StyleSpaces(styles),
  };
}

export function writeContext(file: Package, source: string, document: WordDocument, keptAt: WriteContext['place'], drawings: Pick<DrawingWriter, 'charts' | 'diagram'>): WriteContext {
  const media = new MediaWriter(file, document.media, '/word');
  const colors = { theme: document.theme.colors, ...(document.settings.colorMap && { map: document.settings.colorMap }) };
  const { type, linePitch } = document.section.grid ?? {};
  const lists = new Map(Object.entries(numbersFor(Object.keys(document.lists), 1)));
  let id = 0;
  return {
    package: file,
    source,
    media,
    ...drawings,
    place: (part) => keptAt(part) ?? (part === source || part === MAIN_TARGET ? source : media.place(part)),
    rgb: (color) => toHex(resolveColor(color, colors)),
    nextId: () => ++id,
    controlNumber: controlNumbers(document),
    stories: new Map(),
    flows: new ShapeNumbers([]),           // in small numbers: Word does not open a document with another id
    listNumber: (list) => lists.get(list) ?? integer(list) ?? 0, // even if there is no such list
    linePitch: type && linePitch ? linePitch : 12,
    spacesBelow: spacesBelow(document),
    isRtl({ rtl, style }) {
      const { chain, paragraphStyle } = styleSheet(document);
      return rtl ?? chain(style ?? paragraphStyle).findLast(({ paragraph }) => paragraph?.rtl !== undefined)?.paragraph?.rtl ?? document.defaults.paragraph?.rtl ?? false;
    },
    stores: new Stores(file, source, document.properties),
  };
}

// Numbers for ids that may be any text, from `first` on: those that are such numbers already stay.
export function numbersFor(ids: readonly string[], first: number): Record<string, number> {
  const isNumber = (id: string): boolean => /^(0|[1-9]\d{0,9})$/.test(id) && Number(id) >= first && Number(id) < 0x7fff0000;
  let next = maxOf(ids.filter(isNumber).map(Number), first - 1);
  return Object.fromEntries(ids.map((id) => [id, isNumber(id) ? Number(id) : ++next]));
}

// ---- XML that is kept ----

export const keepRaw = (element: XmlElement, context: ReadContext): string => keepXml(element, context);

// The elements again, or none if a part they need is gone. What a document has kept from a file of another kind stays out.
export function restoreRaw(kept: string, context: WriteContext): readonly XmlNode[] {
  const restored = restore(kept, context.package, context.source, context.place);
  return restored ? parseXml(`<kept>${restored}</kept>`).children.filter((node) => !isElement(node) || isOffice(node.name)) : [];
}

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
    // A part from a subfolder can have the same name as the document or a part still to be written.
    const used = new Set([...context.stories.values()].map((name) => name.toLowerCase()));
    part = /^[\w-]+$/.test(id) ? `/word/${id}.xml` : `/word/${type}1.xml`;
    for (let i = 1; isFixedPart(part) || used.has(part.toLowerCase()) || context.package.has(part); i++) part = `/word/${type}${i}.xml`;
    context.stories.set(key, part);
  }
  return context.package.relate(context.source, type, part);
}
