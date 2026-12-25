// Reads an OpenDocument presentation. Its slides are pages on master pages; the layouts between them, which are only a list
// of placeholders there, are made of that and the master (arrangements.ts).
import { DocumentError, type ReadOptions } from '../../core/document/document.ts';
import { readOdfProperties } from '../../core/document/odf-properties.ts';
import type { Drawing, ListStyle, Placeholder } from '../../core/drawing/model.ts';
import { entryOf } from '../../core/entries.ts';
import type { OdfInput } from '../../core/odf/context.ts';
import { readFonts } from '../../core/odf/fonts.ts';
import { keepElement } from '../../core/odf/kept.ts';
import { OdfMediaReader } from '../../core/odf/media.ts';
import { OdfFile } from '../../core/odf/package.ts';
import { keepParts, readConfiguration } from '../../core/odf/settings.ts';
import { OdfStyles } from '../../core/odf/styles.ts';
import { readTableStyles } from '../../core/odf/tables.ts';
import { length, type Mutable } from '../../core/odf/values.ts';
import { child, elements, serialize, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { Layout, Notes, NotesMaster, Presentation, Slide } from '../model.ts';
import { isEdge, KINDS } from './arrangements.ts';
import { CommentReader } from './comments.ts';
import { drawingsOf, PageReader, type Behind, type Book } from './drawings.ts';
import { pageLook, readDeclarations, readFooters, type Declarations, type Patterns } from './footers.ts';
import { Masters, type MasterPage } from './masters.ts';
import { inkOn } from './ink.ts';
import { readShow } from './show.ts';
import { isBlank, relative, SlideTexts } from './texts.ts';
import { readTiming } from './timing.ts';
import { readTransition } from './transitions.ts';

// In these a paragraph that says the same as the room of its list means it on top of that. In the files of others,
// OpenOffice's before 3 and PowerPoint's, it says it once more.
const ADDING = /LibreOffice|Collabora|Tenoffice/;
// OpenOffice 2, by the number of its source.
const ASKING = /project\/6[48]\dm/;
// What shapes look like in LibreOffice in files that have no styles.
const USUAL_STYLES = xml('office:styles', null, xml('style:style', { 'style:name': 'standard', 'style:family': 'graphic' },
  xml('style:graphic-properties', {
    'draw:stroke': 'solid', 'svg:stroke-width': '3pt', 'svg:stroke-color': '#127a02', 'draw:fill': 'solid', 'draw:fill-color': '#18a303', 'draw:textarea-horizontal-align': 'justify',
    'fo:padding-top': '0.125cm', 'fo:padding-bottom': '0.125cm', 'fo:padding-left': '0.25cm', 'fo:padding-right': '0.25cm', 'fo:wrap-option': 'wrap',
  }),
  xml('style:text-properties', { 'style:use-window-font-color': 'true', 'fo:font-family': 'Liberation Sans', 'fo:font-size': '18pt' })));
const templatesOf = (drawings: readonly Drawing[]): string[] => drawings.flatMap((drawing) => (drawing.type === 'group' ? templatesOf(drawing.children) : (drawing.type === 'table' && drawing.table.style) || []));
const FIRST_SLIDE = 256, PAGE = 'style:drawing-page-properties';
const [WIDTH, HEIGHT] = [793.7008, 446.4567]; // 28 by 15.75 cm, LibreOffice's own

export async function read(data: Uint8Array, options: ReadOptions = {}): Promise<Presentation> {
  const warn = options.onWarning ?? (() => {}), file = await OdfFile.open(data, options), content = file.section('content.xml', 'office:body');
  const body = child(content, 'office:presentation') ?? child(content, 'office:drawing') ?? (/^(presentation|graphics)/.test(file.kind) ? xml('office:presentation') : undefined);
  if (!body) throw new DocumentError('unsupported', 'There are no slides in the file');
  return new PresentationReader(file, body, warn).read();
}

interface NotesGround { readonly master: NotesMaster; readonly patterns: Patterns }

class PresentationReader {
  readonly #file: OdfFile;
  readonly #body: XmlElement;
  readonly #styles: OdfStyles;
  readonly #master: OdfStyles;
  readonly #book: Book;
  readonly #masters: Masters;
  readonly #ids: ReadonlyMap<string, string>;  // of slides, by their names
  readonly #declarations: Declarations;
  readonly #comments = new CommentReader();
  readonly #input: OdfInput;                    // the styles with names

  constructor(file: OdfFile, body: XmlElement, warn: Book['warn']) {
    const { content, master } = OdfStyles.read(file, USUAL_STYLES), pages = [...elements(body, 'draw:page')], media = new OdfMediaReader();
    this.#file = file;
    this.#body = body;
    this.#styles = content;
    this.#master = master;
    this.#ids = new Map(pages.map(({ attributes }, i) => [attributes['draw:name'] || `page${i + 1}`, String(FIRST_SLIDE + i)]).reverse() as [string, string][]);
    const generator = textContent(child(file.section('meta.xml', 'office:meta'), 'meta:generator'));
    const input = this.#input = { file, styles: master, media, warn, id: () => '', text: () => ({ text: { blocks: [] }, body: {} }) } satisfies OdfInput;
    const defaultText: ListStyle = relative(new SlideTexts(input).full(master.find('graphic', 'standard')), []) ?? { levels: [] };
    this.#book = { file, media, warn, anchor: (name) => this.#ids.get(name) ?? name, count: pages.length, defaultText, repeatsRoom: !ADDING.test(generator), asksForNumbers: ASKING.test(generator) };
    this.#masters = new Masters([...elements(file.section('styles.xml', 'office:master-styles'), 'style:master-page')], this.#book, master);
    this.#declarations = readDeclarations(body, content);
  }

  read(): Presentation {
    const file = this.#file, masters = this.#masters, pages = [...elements(this.#body, 'draw:page')], { media } = this.#book, first = masters.of(pages[0]?.attributes['draw:master-page-name']) ?? this.#newMaster();
    const notesPage = child(first.element, 'presentation:notes'), notes = notesPage && this.#notesGround(first, notesPage, 'notes');
    const handoutPage = child(file.section('styles.xml', 'office:master-styles'), 'style:handout-master'), handout = handoutPage && this.#notesGround(first, handoutPage, 'handout').master;
    const slides = (pages.length ? pages : [xml('draw:page')]).map((page, i) => this.#slide(page, String(FIRST_SLIDE + i), first, notes)), size = this.#size(first.element), notesSize = notesPage && this.#size(notesPage);
    const { authors } = this.#comments, fonts = readFonts(this.#styles.fonts, file, media), shows = readShow(child(this.#body, 'presentation:settings'), this.#ids, slides.map(({ id }) => id));
    const kept = keepParts(file, new Set(Object.values(media.media).map(({ name }) => name ?? '')));
    return {
      kind: 'slides', width: size?.width ?? WIDTH, height: size?.height ?? HEIGHT, ...(notesSize && { notesWidth: notesSize.width, notesHeight: notesSize.height }),
      slides, layouts: masters.layouts, masters: Object.fromEntries(masters.pages.map(({ id, master }) => [id, master])), masterOrder: masters.pages.map(({ id }) => id),
      ...(notes && { notesMaster: notes.master }), ...(handout && { handoutMaster: handout }), themes: masters.themes, defaultText: this.#book.defaultText, tableStyles: readTableStyles(new Set([...slides, ...masters.pages.map(({ master }) => master)].flatMap(({ shapes }) => templatesOf(shapes))), this.#input), ...(readConfiguration(file).get('ParagraphSummation') !== true && { paragraphSpace: 'larger' }),
      ...(Object.keys(authors).length && { commentAuthors: authors }), ...shows, ...(fonts && { fonts }), media: media.media, properties: readOdfProperties(file.section('meta.xml', 'office:meta')),
      ...(size?.margins && { extra: serialize(size.margins) }), ...(kept && { kept }),
    };
  }

  // Of a file without masters.
  #newMaster(): MasterPage {
    return this.#masters.add(xml('style:master-page', { 'style:name': 'Default' }));
  }

  #notesGround(page: MasterPage, element: XmlElement, what: 'notes' | 'handout'): NotesGround {
    const { patterns, ...master } = this.#masters.notesMaster(page, element, what);
    return { master, patterns };
  }

  // How large the page is, and its margins if there are any: they are only lines to align with.
  #size({ attributes }: XmlElement): { readonly width: number; readonly height: number; readonly margins?: XmlElement } | undefined {
    const look = child(this.#master.named('style:page-layout', attributes['style:page-layout-name']), 'style:page-layout-properties')?.attributes ?? {};
    const [width, height] = [length(look['fo:page-width']), length(look['fo:page-height'])], margins = Object.entries(look).filter(([name, value]) => name.startsWith('fo:margin') && length(value));
    return width && height ? { width, height, ...(margins.length && { margins: xml('style:page-layout-properties', Object.fromEntries(margins)) }) } : undefined;
  }

  #slide(page: XmlElement, id: string, usual: MasterPage, notes: NotesGround | undefined): Slide {
    const { attributes } = page, master = this.#masters.of(attributes['draw:master-page-name']) ?? usual, { style, look } = pageLook(page, this.#styles), number = Number(id) - FIRST_SLIDE + 1, name = attributes['draw:name'], isNamed = name && !/^page\d+$/.test(name);
    const reader = new PageReader(this.#book, this.#styles, isNamed ? name : `Slide ${number}`), all = drawingsOf(page);
    if (look['presentation:background-visible'] !== 'false') reader.ink = inkOn(look, this.#styles) ?? master.ink;
    const classes = all.map((element) => element.attributes['presentation:class'] ?? '').filter(Boolean), layout = this.#masters.layoutOf(master, attributes['presentation:presentation-page-layout-name'], classes);
    const own = readShapes(all, reader, new Places(entryOf(this.#masters.layouts, layout)!, master)), hidesMaster = look['presentation:background-objects-visible'] === 'false';
    const shapes = reader.joined([...(hidesMaster ? [] : readFooters(page, look, this.#declarations, master.patterns, () => reader.newId())), ...own]);
    const { timing, transition: filter } = readTiming(page, shapes, reader), transition = readTransition(look, this.#styles.merged(style, PAGE), filter?.attributes, reader.input);
    const background = this.#masters.background(page, undefined, this.#styles, reader) ?? (look['presentation:background-visible'] === 'false' ? { fill: { type: 'solid', color: { rgb: 'FFFFFF' } } } as const : undefined);
    const notesPage = child(page, 'presentation:notes'), notesHere = notesPage && this.#notes(notesPage, notes), comments = this.#comments.read(page);
    const forms = [...elements(page, 'office:forms')].filter((element) => [...elements(element)].length);
    return {
      id, layout, ...(isNamed && { name }), ...(background && { background }), shapes, ...(transition && { transition }), ...(timing && { timing }),
      ...(look['presentation:visibility'] === 'hidden' && { hidden: true }), ...(hidesMaster && { showMasterShapes: false }), ...(notesHere && { notes: notesHere }), ...(comments.length && { comments }),
      ...(forms.length && { extra: forms.map((element) => keepElement(element, this.#styles)).join('') }),
    };
  }

  // A page for notes without any is none: every slide has one there.
  #notes(page: XmlElement, ground: NotesGround | undefined): Notes | undefined {
    const reader = new PageReader(this.#book, this.#styles), { look } = pageLook(page, this.#styles), behind = ground?.master.shapes ?? [], textStyle = ground?.master.textStyle;
    const own = readShapes(drawingsOf(page), reader, { next: (kind) => {
      const placeholder: Placeholder = { ...kind, index: behind.find((shape) => shape.placeholder?.type === kind.type)?.placeholder?.index ?? (kind.type === 'slideImage' ? 2 : 1) }, above = behind.find((shape) => shape.placeholder?.type === kind.type);
      return { placeholder, behind: { drawings: above ? [above] : [], styles: [...(isEdge(kind.type) ? [this.#book.defaultText] : [textStyle]), above?.type === 'shape' ? above.listStyle : undefined] } };
    } });
    const isEmpty = own.every((shape) => shape.placeholder?.type === 'slideImage' || (shape.placeholder?.type === 'body' && shape.type === 'shape' && (!shape.text || isBlank(shape.text))));
    if (isEmpty) return undefined;
    const footers = ground ? readFooters(page, look, this.#declarations, ground.patterns, () => reader.newId(), false) : [];
    const background = this.#masters.background(page, undefined, this.#styles, reader);
    return { shapes: reader.joined([...footers, ...own]), ...(background && { background }) };
  }
}

// ---- placeholders on slides ----

interface Placed { readonly placeholder: Placeholder; readonly behind: Behind }

function readShapes(all: readonly XmlElement[], reader: PageReader, places: { readonly next: (kind: Placeholder) => Placed }): readonly Drawing[] {
  return all.flatMap((element) => {
    const kind = entryOf(KINDS, element.attributes['presentation:class'] ?? (element.name === 'draw:page-thumbnail' ? 'page' : ''));
    if (!kind) return reader.read(element) ?? [];
    const { placeholder, behind } = places.next(kind);
    return reader.placeholder(element, placeholder, behind) ?? [];
  });
}

// Which placeholder of the layout each on the slide fills: the next one of its type, else the next that is left.
class Places {
  readonly #layout: Layout;
  readonly #page: MasterPage;
  readonly #left: Drawing[];
  #more = 100;                             // the indexes of those that the layout has none for

  constructor(layout: Layout, page: MasterPage) {
    this.#layout = layout;
    this.#page = page;
    this.#left = layout.shapes.filter(({ placeholder }) => placeholder && placeholder.type !== 'title' && !isEdge(placeholder.type));
  }

  next(kind: Placeholder): Placed {
    const { master } = this.#page, { type } = kind, isTitle = type === 'title', isContent = !isTitle && !isEdge(type);
    const found = isContent ? this.#left.find(({ placeholder }) => placeholder!.type === type) ?? this.#left[0] : this.#layout.shapes.find(({ placeholder }) => placeholder?.type === type);
    if (found && isContent) this.#left.splice(this.#left.indexOf(found), 1);
    const above = master.shapes.find(({ placeholder }) => placeholder?.type === (isContent ? 'body' : type)), drawings = [found, above].filter((one) => one !== undefined);
    const index = found?.placeholder?.index ?? (isContent ? this.#more++ : undefined);
    const base = isTitle ? master.titleStyle : isContent ? master.bodyStyle : undefined;
    return {
      placeholder: { ...kind, ...(index !== undefined && { index }) },
      behind: { drawings, styles: [base, ...[above, found].map((one) => (one?.type === 'shape' ? one.listStyle : undefined))] },
    };
  }
}
