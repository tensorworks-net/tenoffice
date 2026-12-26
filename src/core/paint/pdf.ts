// Pages as a PDF file: with text that can be selected and searched, links, an outline and tags for reading aloud.
// What it needs of a document is its pages and their pictures, so any part of one can be exported.
import type { DocumentProperties, Warning } from '../document/document.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { type NewCanvas, offscreen } from './canvas/layer.ts';
import type { Images } from './images.ts';
import { type ArchiveLevel, outputIntent } from './pdf/archive.ts';
import { Content, type Link, type Shared, spoken } from './pdf/content.ts';
import { name, type PdfDictionary, PdfFile, type PdfValue, raw, type Ref } from './pdf/file.ts';
import { metadata } from './pdf/metadata.ts';
import { rectangle } from './pdf/paint.ts';
import { type Heading, Structure, textOf } from './pdf/structure.ts';
import { PdfFonts } from './pdf/text.ts';
import type { Page, Scene } from './scene.ts';

export interface PdfOptions {
  readonly images?: Images;
  readonly fonts?: Fonts;
  readonly properties?: DocumentProperties;
  readonly outline?: readonly OutlineEntry[]; // absent: the headings that the scenes have tags for
  readonly createCanvas?: NewCanvas;       // draws shadows and what else PDF cannot. Needed where there is no OffscreenCanvas, as in Node: without one that is left out
  readonly onWarning?: (warning: Warning) => void; // says so
  // PDF/A-2 (ISO 19005-2), which has all in it that it takes to show it. b: looks the same; u: its text can be found and
  // copied, too; a: and it is tagged. It needs `fonts` from files.
  readonly archive?: ArchiveLevel;
}

// A line of the reader's table of contents.
export interface OutlineEntry {
  readonly title: string;
  readonly page: number;                   // from 0
  readonly y?: number;                     // from the page's top
  readonly children?: readonly OutlineEntry[];
  readonly closed?: boolean;
}

export function toPdf(pages: Iterable<Page>, { images = new Map(), fonts, properties = {}, outline, createCanvas = offscreen(), archive, onWarning }: PdfOptions = {}): Uint8Array<ArrayBuffer> {
  const file = new PdfFile(), structure = new Structure();
  const shared: Shared = {
    file, images, createCanvas, structure, fonts: new PdfFonts(file, fonts, archive !== undefined), made: new Map(), archive, language: spoken(properties.language),
  };
  const catalog = file.reserve(), root = file.reserve();
  const kids: Ref[] = [], heights: number[] = [];
  const destinations: [string, PdfValue][] = [];

  for (const page of pages) {
    const { width, height, scene, anchors = {}, access } = page, ref = file.reserve();
    const content = new Content(shared, access || archive === 'a' || saysAnything(scene) ? { ref, number: kids.length, height } : undefined);
    structure.startPage(access);
    content.page(page);
    const annotations = content.links.map((link) => {
      const own = file.reserve();
      return file.add(annotation(link, link.element && structure.addAnnotation({ page: ref, annotation: own }, link.element)), own);
    });
    file.add({
      Type: name('Page'), Parent: root, MediaBox: [0, 0, width, height], Resources: content.resources, Contents: file.stream({}, content.data),
      Annots: annotations.length ? annotations : undefined,
      StructParents: content.marks.length ? structure.addPage(content.marks) : undefined,
      Tabs: content.marks.length ? name('S') : undefined,
    }, ref);
    for (const [anchor, [x, y]] of Object.entries(anchors)) destinations.push([anchor, [ref, name('XYZ'), x, height - y, raw('null')]]);
    kids.push(ref);
    heights.push(height);
  }

  if (shared.isShort) onWarning?.({ message: 'Shadows and other effects, letters in color or pictures are left out, for there is no canvas to draw them on: give createCanvas' });
  shared.fonts.finish();
  file.add({ Type: name('Pages'), Kids: kids, Count: kids.length }, root);
  const tree = structure.finish(file, archive === 'a'), entries = outline ?? nested([...structure.headings()]);
  const { information, xmp } = metadata(properties, archive);
  file.add({
    Type: name('Catalog'), Pages: root,
    Names: destinations.length ? { Dests: { Names: destinations.sort(byBytes).flat() } } : undefined,
    Outlines: entries.length ? addOutline(file, entries, (entry) => [kids[entry.page] ?? raw('null'), name('XYZ'), raw('null'), heights[entry.page]! - (entry.y ?? 0), raw('null')]) : undefined,
    PageMode: entries.length ? name('UseOutlines') : undefined,
    StructTreeRoot: tree, MarkInfo: tree && { Marked: true },
    Lang: shared.language,
    OutputIntents: archive && [outputIntent(file)],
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

const saysAnything = (scene: Scene): boolean => scene.some((item) => item.type === 'text' || (item.type === 'group' && ((item.tag ?? item.link) !== undefined || saysAnything(item.items))));

const PRINTED = 4;                         // flag: without it an annotation is only for the screen

const annotation = ({ bounds, url, anchor, element }: Link, number: number | undefined): PdfDictionary => ({
  Type: name('Annot'), Subtype: name('Link'), Rect: rectangle(bounds), Border: [0, 0, 0], F: PRINTED, StructParent: number, Contents: url ?? ((element && textOf(element)) || undefined),
  ...url === undefined ? { Dest: anchor } : { A: { S: name('URI'), URI: url } },
});

// Headings as a tree. One of a deeper level than the one before is a part of it, however many levels are left out.
function nested(headings: readonly Heading[]): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  for (let i = 0; i < headings.length; ) {
    const { level, title, page, y } = headings[i]!, from = ++i;
    while (i < headings.length && headings[i]!.level > level) i++;
    entries.push({ title, page, y, closed: true, children: nested(headings.slice(from, i)) });
  }
  return entries;
}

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
