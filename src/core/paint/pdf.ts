// Pages as a PDF file: with text that can be selected and searched, links, an outline and tags for reading aloud.
// What it needs of a document is its pages and their pictures, so any part of one can be exported.
import type { DocumentProperties } from '../document/document.ts';
import type { Fonts } from '../fonts/fonts.ts';
import type { NewCanvas } from './canvas/layer.ts';
import type { Images } from './images.ts';
import { Content, type Link, type Shared } from './pdf/content.ts';
import { name, type PdfDictionary, PdfFile, type PdfValue, raw, type Ref } from './pdf/file.ts';
import { metadata } from './pdf/metadata.ts';
import { rectangle } from './pdf/paint.ts';
import { Structure } from './pdf/structure.ts';
import { PdfFonts } from './pdf/text.ts';
import type { Page, Scene } from './scene.ts';

export interface PdfOptions {
  readonly images?: Images;
  readonly fonts?: Fonts;
  readonly properties?: DocumentProperties;
  readonly outline?: readonly OutlineEntry[];
  readonly createCanvas?: NewCanvas;       // draws shadows and other effects; without one they are left out
}

// A line of the reader's table of contents.
export interface OutlineEntry {
  readonly title: string;
  readonly page: number;                   // from 0
  readonly y?: number;                     // from the page's top
  readonly children?: readonly OutlineEntry[];
  readonly closed?: boolean;
}

export function toPdf(pages: Iterable<Page>, { images = new Map(), fonts, properties = {}, outline = [], createCanvas }: PdfOptions = {}): Uint8Array<ArrayBuffer> {
  const file = new PdfFile();
  const shared: Shared = { file, images, createCanvas, fonts: new PdfFonts(file, fonts), structure: new Structure(), made: new Map() };
  const catalog = file.reserve(), tree = file.reserve();
  const kids: Ref[] = [], heights: number[] = [];
  const destinations: [string, PdfValue][] = [];

  for (const page of pages) {
    const { width, height, scene, anchors = {} } = page, ref = file.reserve();
    const content = new Content(shared, hasTags(scene));
    content.page(page);
    const annotations = content.links.map((link) => file.add(annotation(link)));
    file.add({
      Type: name('Page'), Parent: tree, MediaBox: [0, 0, width, height], Resources: content.resources, Contents: file.stream({}, content.data),
      Annots: annotations.length ? annotations : undefined,
      StructParents: content.marks.length ? shared.structure.addPage(ref, content.marks) : undefined,
      Tabs: content.marks.length ? name('S') : undefined,
    }, ref);
    for (const [anchor, [x, y]] of Object.entries(anchors)) destinations.push([anchor, [ref, name('XYZ'), x, height - y, raw('null')]]);
    kids.push(ref);
    heights.push(height);
  }

  shared.fonts.finish();
  file.add({ Type: name('Pages'), Kids: kids, Count: kids.length }, tree);
  const structure = shared.structure.finish(file);
  const { information, xmp } = metadata(properties);
  file.add({
    Type: name('Catalog'), Pages: tree,
    Names: destinations.length ? { Dests: { Names: destinations.sort(byBytes).flat() } } : undefined,
    Outlines: outline.length ? addOutline(file, outline, (entry) => [kids[entry.page] ?? raw('null'), name('XYZ'), raw('null'), heights[entry.page]! - (entry.y ?? 0), raw('null')]) : undefined,
    PageMode: outline.length ? name('UseOutlines') : undefined,
    StructTreeRoot: structure, MarkInfo: structure && { Marked: true },
    Lang: properties.language,
    ViewerPreferences: properties.title ? { DisplayDocTitle: true } : undefined,
    Metadata: file.stream({ Type: name('Metadata'), Subtype: name('XML') }, xmp),
  }, catalog);
  return file.finish({ Root: catalog, Info: file.add(information) });
}

// Names are looked up by halving, in the order of their bytes: what is not ASCII is written with a mark in front.
const byBytes = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number => {
  const [left, right] = [a, b].map((text) => (/^[ -~]*$/.test(text) ? text : `\ufeff${text}`));
  return left! < right! ? -1 : 1;
};

const hasTags = (scene: Scene): boolean => scene.some((item) => item.type === 'group' && (item.tag !== undefined || hasTags(item.items)));

const annotation = ({ bounds, url, anchor }: Link): PdfDictionary => ({
  Type: name('Annot'), Subtype: name('Link'), Rect: rectangle(bounds), Border: [0, 0, 0],
  ...url === undefined ? { Dest: anchor } : { A: { S: name('URI'), URI: url } },
});

function addOutline(file: PdfFile, entries: readonly OutlineEntry[], destination: (entry: OutlineEntry) => PdfValue): Ref {
  const root = file.reserve();
  // Gives how many lines there are to see below the parent when it is open; of a closed one that is written as less than 0.
  const add = (entries: readonly OutlineEntry[], parent: Ref, more: PdfDictionary, closed = false): number => {
    const refs = entries.map(() => file.reserve());
    let shown = entries.length;
    for (const [i, entry] of entries.entries()) {
      const { title, children = [] } = entry;
      const own = { Title: title, Parent: parent, Prev: refs[i - 1], Next: refs[i + 1], Dest: destination(entry) };
      if (!children.length) file.add(own, refs[i]);
      else {
        const below = add(children, refs[i]!, own, entry.closed);
        if (!entry.closed) shown += below;
      }
    }
    file.add({ ...more, First: refs[0], Last: refs.at(-1), Count: closed ? -shown : shown }, parent);
    return shown;
  };
  add(entries, root, { Type: name('Outlines') });
  return root;
}
