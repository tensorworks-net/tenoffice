// Pages as a PDF file: with text that can be selected and searched, links, an outline and tags for reading aloud.
// What it needs of a document is its pages and their pictures, so any part of one can be exported.
import type { DocumentProperties, Warning } from '../document/document.ts';
import { DocumentError } from '../error.ts';
import type { Fonts } from '../fonts/fonts.ts';
import { type NewCanvas, offscreen } from './canvas/layer.ts';
import type { Images, LoadedImage } from './images.ts';
import { listed, makeRegular, undescribed } from './pdf/accessible.ts';
import { type ArchiveLevel, outputIntent } from './pdf/archive.ts';
import { addAttachment, type Attachment } from './pdf/attachments.ts';
import { Content, type Link, lookOf, type Shared, spoken } from './pdf/content.ts';
import { newCipher, type Permissions } from './pdf/encrypt.ts';
import { name, type PdfDictionary, PdfFile, type PdfValue, raw, type Ref } from './pdf/file.ts';
import { Forms } from './pdf/forms.ts';
import { type Decoding, Pictures, type PictureSize } from './pdf/images.ts';
import { metadata } from './pdf/metadata.ts';
import { lookOf as lookOfNote, noteAnnotation } from './pdf/notes.ts';
import { addOutline, outlineOf, type OutlineEntry } from './pdf/outline.ts';
import { rectangle } from './pdf/paint.ts';
import { Structure, textOf } from './pdf/structure.ts';
import { PdfFonts } from './pdf/text.ts';
import { type PdfView, viewEntries } from './pdf/view.ts';
import { pagesInRange } from './range.ts';
import type { Page, Scene } from './scene.ts';

export interface PdfOptions {
  // what it is made of
  readonly images?: Images;
  readonly fonts?: Fonts;                  // from files: they go into the PDF. Absent: the fonts that every reader has
  readonly createCanvas?: NewCanvas;       // draws shadows and what else PDF cannot. Needed where there is no OffscreenCanvas, as in Node: without one that is left out
  readonly onWarning?: (warning: Warning) => void; // says so, and what else there is to know

  // what is in it
  readonly range?: string;                 // of the pages: '1-3, 5, 8-'. Default all
  readonly outline?: readonly OutlineEntry[] | false; // the bookmarks. Default: the headings that the scenes have tags for
  readonly forms?: boolean;                // places to fill in (`Field`) can be filled in. Default: they are as printed
  readonly pictures?: PictureSize;         // make them smaller. Default: they are as they are
  readonly attachments?: readonly Attachment[]; // files inside of it, such as the document it was made of

  // what it says of itself
  readonly properties?: DocumentProperties; // the title, who wrote it and when, the language
  readonly archive?: ArchiveLevel;         // PDF/A-2, or PDF/A-3 with attachments (ISO 19005): it has all in it that it takes to show it.
                                           // b: looks the same; u: its text can be found and copied, too; a: and it is tagged. It needs `fonts` from files
  readonly accessible?: boolean;           // PDF/UA-1 (ISO 14289): can be read aloud. Says so only if nothing is missing, and else what is, to onWarning. It needs `fonts` from files

  // how it is opened
  readonly password?: string;              // that it takes to open it
  readonly permissions?: Permissions;      // what may be done without another password
  readonly view?: PdfView;                 // what the reader shows first
}

export function toPdf(pages: Iterable<Page>, options: PdfOptions = {}): Uint8Array<ArrayBuffer> {
  const steps = writing(pages, options);
  let step = steps.next();
  while (!step.done) step = steps.next(); // it does without
  return step.value;
}

// The same with pictures that were loaded without their pixels: `decoded` gets those that it cannot do without.
export async function toPdfDecoding(pages: Iterable<Page>, options: PdfOptions, decoded: (image: LoadedImage) => Promise<LoadedImage['source']>): Promise<Uint8Array<ArrayBuffer>> {
  const steps = writing(pages, options);
  let step = steps.next();
  while (!step.done) step = steps.next(await decoded(step.value));
  return step.value;
}

function* writing(pages: Iterable<Page>, options: PdfOptions): Decoding<Uint8Array<ArrayBuffer>> {
  const {
    images = new Map(), fonts, createCanvas = offscreen(), onWarning, range, outline, forms: hasForms, pictures, attachments = [], archive, accessible = false,
    password, permissions, view = {},
  } = options;
  const isLocked = password !== undefined || permissions !== undefined;
  if (isLocked && archive) throw new DocumentError('unsupported', 'PDF/A can have no password');
  const file = new PdfFile(isLocked ? newCipher(password ?? '', permissions) : undefined), structure = new Structure(), forms = new Forms();
  const shared: Shared = {
    file, images, createCanvas, structure, fonts: new PdfFonts(file, fonts, archive !== undefined || accessible), pictures: new Pictures(file, pictures), hasForms,
    made: new Map(), archive, language: spoken(options.properties?.language),
  };
  const catalog = file.reserve(), root = file.reserve();
  const kids: Ref[] = [], heights: number[] = [];
  const destinations: [string, PdfValue][] = [];

  for (const page of pagesInRange(pages, range)) {
    const { width, height, scene, anchors = {}, access, notes = [] } = page, ref = file.reserve();
    const isTagged = access || archive === 'a' || accessible || notes.length > 0 || saysAnything(scene), content = new Content(shared, isTagged ? { ref, number: kids.length, height } : undefined);
    structure.startPage(access);
    content.page(page);
    const add = (write: (own: Ref, number: number | undefined) => Ref, element = structure.root): Ref => { const own = file.reserve(); return write(own, structure.addAnnotation({ page: ref, annotation: own }, element)); };
    const annotations = [
      ...content.links.map((link) => {
        const element = link.element ?? (accessible ? structure.part('Link') : undefined); // also those in a header, which is not read otherwise
        return element ? add((own, number) => file.add(linkAnnotation(link, number), own), element) : file.add(linkAnnotation(link));
      }),
      ...content.fields.map((field) => add((own, number) => forms.add(field, own, ref, number), field.element)),
      ...notes.map((note) => add((own, number) => {
        const look = lookOfNote(note);
        return file.add(noteAnnotation(note, look, lookOf(shared, look.scene, look.bounds, UPRIGHT), height, archive !== undefined, number), own);
      }, structure.part('Annot'))),
    ];
    file.add({
      Type: name('Page'), Parent: root, MediaBox: [0, 0, width, height], Resources: content.resources, Contents: file.stream({}, content.data),
      Annots: annotations.length ? annotations : undefined,
      StructParents: content.marks.length ? structure.addPage(content.marks) : undefined,
      Tabs: content.marks.length || (accessible && annotations.length) ? name('S') : undefined,
    }, ref);
    for (const [anchor, [x, y]] of Object.entries(anchors)) destinations.push([anchor, [ref, name('XYZ'), x, height - y, raw('null')]]);
    kids.push(ref);
    heights.push(height);
  }

  if (!kids.length) {                      // which readers take for a damaged file
    onWarning?.({ message: 'There is nothing to print: the page is empty' });
    kids.push(file.add({ Type: name('Page'), Parent: root, MediaBox: [0, 0, ...PAPER], Resources: {} }));
    heights.push(PAPER[1]);
  }

  yield* shared.pictures.finish(shared);
  shared.fonts.finish();
  file.add({ Type: name('Pages'), Kids: kids, Count: kids.length }, root);

  const headings = [...structure.headings()], { openLevels = 1 } = view, entries = outline === false ? [] : outline ?? outlineOf(headings, openLevels);
  const properties = { ...options.properties, ...(accessible && { title: options.properties?.title || headings[0]?.title }) };
  const missing: Warning[] = [];
  if (accessible) {
    makeRegular(structure.root);
    const silent = undescribed(structure.root, kids);
    if (silent.length) missing.push({ message: 'Pictures without a description', where: listed(silent) });
    if (!shared.language) missing.push({ message: 'The document does not say its language' });
    if (!properties.title) missing.push({ message: 'The document has no title' });
    missing.forEach((warning) => onWarning?.(warning));
  }
  if (shared.isShort) onWarning?.({ message: 'Shadows and other effects, letters in color or pictures are left out or as large as they were, for there is no canvas to draw them on: give createCanvas' });

  const tree = structure.finish(file, archive === 'a' || accessible), files = attachments.map((one): [string, Ref] => [one.name, addAttachment(file, one)]);
  const { information, xmp } = metadata(properties, { archive: archive && { part: files.length ? 3 : 2, level: archive }, accessible: accessible && !missing.length });
  const names = {
    ...(destinations.length > 0 && { Dests: { Names: destinations.sort(byBytes).flat() } }),
    ...(files.length > 0 && { EmbeddedFiles: { Names: files.sort(byBytes).flat() } }),
  };
  file.add({
    Type: name('Catalog'), Pages: root,
    Names: Object.keys(names).length ? names : undefined, AF: files.length ? files.map(([, ref]) => ref) : undefined,
    Outlines: entries.length ? addOutline(file, entries, (entry) => [kids[entry.page] ?? raw('null'), name('XYZ'), raw('null'), heights[entry.page]! - (entry.y ?? 0), raw('null')]) : undefined,
    ...viewEntries(view, kids, entries.length > 0, Boolean(properties.title)),
    AcroForm: forms.finish(file, shared.fonts),
    StructTreeRoot: tree, MarkInfo: tree && { Marked: true },
    Lang: shared.language,
    OutputIntents: archive && [outputIntent(file)],
    Metadata: file.stream({ Type: name('Metadata'), Subtype: name('XML') }, xmp),
    Extensions: isLocked ? { ADBE: { BaseVersion: name('1.7'), ExtensionLevel: 8 } } : undefined,
  }, catalog);
  return file.finish({ Root: catalog, Info: file.add(information) });
}

const UPRIGHT = [1, 0, 0, -1, 0, 0] as const; // pages count from the top
const PAPER = [595.28, 841.89] as const;   // A4

// Names are looked up by halving, in the order of their bytes: what is not ASCII is written with a mark in front.
const byBytes = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number => {
  const [left, right] = [a, b].map((text) => (/^[ -~]*$/.test(text) ? text : `\ufeff${text}`));
  return left! < right! ? -1 : 1;
};

const saysAnything = (scene: Scene): boolean => scene.some((item) => item.type === 'text' || (item.type === 'group' && ((item.tag ?? item.link ?? item.field) !== undefined || saysAnything(item.items))));

const PRINTED = 4;                         // flag: without it an annotation is only for the screen

const linkAnnotation = ({ bounds, url, anchor, element }: Link, number?: number): PdfDictionary => ({
  Type: name('Annot'), Subtype: name('Link'), Rect: rectangle(bounds), Border: [0, 0, 0], F: PRINTED, StructParent: number, Contents: url ?? ((element && textOf(element)) || undefined),
  ...url === undefined ? { Dest: anchor } : { A: { S: name('URI'), URI: url } },
});
