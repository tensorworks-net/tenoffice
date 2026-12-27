// What reading and writing DrawingML needs beside the XML itself: the package it is in, the part whose relationships are
// meant, and the document's media. One context serves one part; `forPart` makes that of another part of the same file.
import type { FontInfo, Media, Warning } from '../../document/document.ts';
import { entryOf, setEntry } from '../../entries.ts';
import { equal } from '../../equal.ts';
import { DamagedError } from '../../error.ts';
import type { Package } from '../../package/opc.ts';
import { keepReferences, restoreReferences } from '../../package/references.ts';
import { serialize, type XmlElement } from '../../package/xml.ts';
import type { RichText } from '../../text/text.ts';
import type { DrawnDiagram } from '../diagram/write.ts';
import type { DiagramFrame, TextField } from '../model.ts';
import type { ShapeIds } from './ids.ts';

export interface ReadContext {
  readonly package: Package;
  readonly source: string;                                   // the part the XML is in
  readonly media: MediaReader;
  readonly ids?: ShapeIds;                                   // of the drawings in this part; not needed for fills, text and the like
  readonly charts?: ChartCodec;                              // see `chartsOf`: absent if the package has none
  readonly warn?: (warning: Warning) => void;
  readonly fonts?: Record<string, FontInfo>;                 // gets what is said about each font that is named
  readonly anchor?: (part: string) => string | undefined;    // what links call another part: a slide's id
  readonly textBox?: (content: XmlElement) => RichText;      // Word's text in a shape (w:txbxContent), or PowerPoint's in VML (pvml:textdata)
  readonly depth?: number;                                   // of groups in groups around what is read
  readonly within?: readonly string[];                       // the charts that this one is drawn on: a damaged file may lead round in a circle
  readonly keep?: (part: string) => void;                    // told of the parts that kept XML leads to; default: they become media
}

export interface WriteContext {
  readonly package: Package;
  readonly source: string;
  readonly media: MediaWriter;
  readonly warn?: (warning: Warning) => void;
  readonly charts?: ChartCodec;                              // where a drawing may be a chart
  readonly fonts?: Readonly<Record<string, FontInfo>>;       // the document's
  readonly ids?: { write(id: string): number };              // numbers for the ids of drawings, see `ShapeNumbers`
  readonly flows?: { write(id: string): number };            // numbers for texts that go on from box to box, in Word
  readonly part?: (anchor: string) => string | undefined;    // the part that an anchor means, when it is not a place in one
  readonly action?: (action: string) => string | undefined;  // PowerPoint links may name a renumbered or deleted custom show
  readonly fieldText?: (field: TextField) => string | undefined; // current text for fields the reader cannot update
  readonly textBox?: (text: RichText) => XmlElement;         // gives w:txbxContent
  readonly beside?: boolean;                                 // it goes beside the record of an old format, for newer versions
  readonly place?: (part: string) => string | undefined;     // where a part is now that kept XML leads to; default: among the media
  readonly diagram?: (diagram: DiagramFrame) => DrawnDiagram | undefined; // lays out those that were edited; without it Office does when it opens the file
}

// Charts are as much to read as all other drawings together, and most files have none. A reader waits for nothing, so this
// comes before it.
export type ChartCodec = Pick<typeof import('../../chart/chartml/part.ts'), 'isExtended' | 'readChart' | 'writeChart'>;
export const chartsOf = async (file: Package): Promise<ChartCodec | undefined> =>
  (file.names.some((name) => /chart/i.test(name) || file.type(name).includes('chart')) ? import('../../chart/chartml/part.ts') : undefined);

// The drawings of old versions, which newer ones write beside their own for controls, objects and the boxes of notes.
export const hasVml = (file: Package): boolean => file.names.some((name) => name.endsWith('.vml') || file.type(name).includes('vmlDrawing'));

export const forPart = <C extends ReadContext | WriteContext>(context: C, source: string): C => ({ ...context, source });

// ---- media ----

// Collects the parts of a file that become the document's media. A medium's id is the part's file name, 'image1.png',
// so a file that is written and read again has the same ids.
export class MediaReader {
  readonly media: Record<string, Media> = {};
  readonly #package: Package;
  readonly #anchor: (part: string) => string | undefined;
  readonly #ids = new Map<string, string>();
  readonly #damaged = new Set<string>();

  // `anchor` gives what the document calls a part that is no medium, such as a slide that a diagram has a link to.
  constructor(source: Package, anchor: (part: string) => string | undefined = () => undefined) {
    this.#package = source;
    this.#anchor = anchor;
  }

  // The id of the medium that a part becomes, or undefined if there is no such part, or a damaged one: a document can do
  // without a picture.
  add(part: string): string | undefined {
    const key = part.toLowerCase();
    const known = this.#ids.get(key);
    if (known !== undefined) return known;
    const data = this.#dataOf(part, key);
    if (!data) return undefined;
    const name = part.slice(part.lastIndexOf('/') + 1), dot = name.lastIndexOf('.');
    let id = name;
    for (let i = 2; Object.hasOwn(this.media, id); i++) id = dot < 0 ? `${name}-${i}` : `${name.slice(0, dot)}-${i}${name.slice(dot)}`;
    this.#ids.set(key, id);
    const type = this.#package.type(part) || (dot >= 0 && MEDIA_TYPES.get(name.slice(dot + 1).toLowerCase())) || 'application/octet-stream';
    const medium = setEntry(this.media, id, { type, data, name: part });
    const relationships = this.#package.relationships(part).flatMap((relationship) => {
      const anchor = relationship.external ? undefined : this.#anchor(relationship.target);
      if (anchor !== undefined) return [{ ...relationship, target: anchor, anchor: true as const }];
      const target = relationship.external ? relationship.target : this.add(relationship.target);
      return target === undefined ? [] : [{ ...relationship, target }];
    });
    if (relationships.length) setEntry(this.media, id, { ...medium, relationships });
    return id;
  }

  // Asked for once, for to find that a part is damaged may take as long as to read it.
  #dataOf(part: string, key: string): Uint8Array | undefined {
    if (this.#damaged.has(key)) return undefined;
    try {
      return this.#package.data(part);
    } catch (error) {
      if (!(error instanceof DamagedError)) throw error;
      this.#damaged.add(key);
      return undefined;
    }
  }
}

const DIRECTORIES: readonly (readonly [type: RegExp, directory: string])[] = [
  [/^application\/vnd\.(openxmlformats-officedocument\.drawingml|ms-office\.drawingml)\.diagram/, 'diagrams'],
  [/^application\/vnd\.(ms-|openxmlformats-officedocument\.(spreadsheetml|wordprocessingml|presentationml)).*(sheet|document|presentation|excel|word|powerpoint|package|main)/, 'embeddings'],
  [/oleObject|^application\/(vnd\.ms-office|octet-stream)/, 'embeddings'],
  [/^application\/inkml/, 'ink'],
  [/^application\/x-fontdata/, 'fonts'],
];
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpeg', 'image/svg+xml': 'svg', 'image/x-emf': 'emf', 'image/emf': 'emf', 'image/x-wmf': 'wmf', 'image/wmf': 'wmf', 'image/tiff': 'tiff',
  'image/vnd.ms-photo': 'wdp', 'audio/mpeg': 'mp3', 'audio/x-wav': 'wav', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'video/quicktime': 'mov',
  'video/x-ms-wmv': 'wmv', 'video/x-msvideo': 'avi', 'application/inkml+xml': 'xml', 'application/x-fontdata': 'fntdata',
};
// Some presentations name their sounds and films in the slide but omit them from [Content_Types].xml.
const MEDIA_TYPES = new Map([
  ['mp4', 'video/mp4'],
  ...Object.entries(EXTENSIONS).filter(([type]) => /^(audio|video)\//.test(type)).map(([type, extension]) => [extension, type] as const),
]);

// Puts a document's media into a package, each when something first refers to it, under `root` ('/ppt').
export class MediaWriter {
  readonly #media: Readonly<Record<string, Media>>;
  readonly #package: Package;
  readonly #root: string;
  readonly #part: (anchor: string) => string | undefined;
  readonly #parts = new Map<string, string>();
  readonly #byName: Map<string, string>;

  // `part` gives the part that an anchor means.
  constructor(target: Package, media: Readonly<Record<string, Media>>, root: string, part: (anchor: string) => string | undefined = () => undefined) {
    this.#part = part;
    this.#package = target;
    this.#media = media;
    this.#root = root;
    this.#byName = new Map(Object.entries(media).flatMap(([id, { name }]) => (name?.startsWith('/') ? [[name.toLowerCase(), id]] : [])));
  }

  get = (id: string): Media | undefined => entryOf(this.#media, id);

  // The part that holds a medium.
  add(id: string): string | undefined {
    const known = this.#parts.get(id) ?? this.#keptAs(id);
    return known ?? this.#write(id);
  }

  // Parts that are kept may have brought it along already.
  #keptAs(id: string): string | undefined {
    const { name, type, data } = entryOf(this.#media, id) ?? {};
    if (!name || !this.#package.has(name) || this.#package.type(name) !== type || !equal(this.#package.data(name), data)) return undefined;
    this.#parts.set(id, name);
    return name;
  }

  #write(id: string): string | undefined {
    const medium = entryOf(this.#media, id);
    if (!medium) return undefined;
    const { name: was = '' } = medium; // in a file of the same application it goes where it was
    const directory = was.startsWith(`${this.#root}/`) ? was.slice(0, was.lastIndexOf('/')) : `${this.#root}/${DIRECTORIES.find(([type]) => type.test(medium.type))?.[1] ?? 'media'}`;
    const extension = entryOf(EXTENSIONS, medium.type) ?? /\.(\w{1,5})$/.exec(id)?.[1] ?? /^\w+\/(?:x-)?(\w{1,5})$/.exec(medium.type)?.[1] ?? 'bin';
    const kind = /^(audio|video)\//.test(medium.type) ? 'media' : 'image';
    let name = /^[\w.() -]+\.\w{1,7}$/.test(id) ? id : `${kind}1.${extension}`;
    const [, stem = kind, ending = `.${extension}`] = /^(.*?)(?<!\d)\d*(\.\w+)$/.exec(name) ?? [];
    for (let i = 2; this.#package.has(`${directory}/${name}`); i++) name = `${stem || kind}${i}${ending}`;
    const part = `${directory}/${name}`;
    this.#parts.set(id, part);
    this.#package.set(part, medium.type, medium.data);
    for (const { target, type, id: relationship, external, anchor, uri } of medium.relationships ?? []) {
      // A slide that is gone: Office too writes links to what is no longer there as NULL.
      const to = external ? target : anchor ? this.#part(target) ?? `${this.#root}/${type}s/NULL` : this.add(target);
      if (to !== undefined) this.#package.relate(part, type, to, { id: relationship, ...(external && { external }), ...(uri && { uri }) });
    }
    return part;
  }

  // A part for whoever asks now, and for nobody who asked before.
  own(id: string): string | undefined {
    return this.#write(id);
  }

  // Where a part is now that was read under this name.
  place(part: string): string | undefined {
    const id = this.#byName.get(part.toLowerCase());
    return id === undefined ? undefined : this.add(id);
  }
}

// ---- relationships ----

// What a relationship of the part leads to: a medium, or an address outside of the file.
export function readTarget(id: string | undefined, context: ReadContext): { readonly media?: string; readonly url?: string } {
  const found = id ? context.package.relationship(context.source, id) : undefined;
  if (!found) return {};
  if (found.external) return { url: found.target };
  const media = context.media.add(found.target);
  if (media === undefined) context.warn?.({ message: context.package.has(found.target) ? `${found.target} is damaged` : `The file has no ${found.target}`, where: context.source });
  return media === undefined ? {} : { media };
}

// The id of a relationship to a medium, or to an address.
export function relateMedia(media: string | undefined, context: WriteContext, type = 'image', uri?: string): string | undefined {
  const part = media === undefined ? undefined : context.media.add(media);
  return part === undefined ? undefined : context.package.relate(context.source, type, part, uri ? { uri } : {});
}

// The same for a medium of which each has its own. Office does not open a file in which two charts share their styles.
export function relateOwn(media: string | undefined, context: WriteContext, type: string, uri?: string): string | undefined {
  const part = media === undefined ? undefined : context.media.own(media);
  return part === undefined ? undefined : context.package.relate(context.source, type, part, uri ? { uri } : {});
}

export const relateUrl = (url: string | undefined, context: WriteContext, type = 'image', uri?: string): string | undefined =>
  url === undefined ? undefined : context.package.relate(context.source, type, url, { external: true, ...(uri && { uri }) });

// ---- XML that is kept ----

export const keepXml = (element: XmlElement, context: ReadContext): string =>
  serialize(keepReferences(element, context.package, context.source, context.keep ?? ((part) => context.media.add(part))));

export const restoreXml = (text: string, context: WriteContext): string =>
  restoreReferences(text, context.package, context.source, (part) => context.place?.(part) ?? context.media.place(part));
