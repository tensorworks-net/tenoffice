// Writes a PresentationML file. Parts are named and numbered as PowerPoint does; numbers that shapes, slides and layouts had
// in the file they came from stay where they can.
import { entryOf } from '../../core/entries.ts';
import type { Background, Layout, Master, Notes, NotesMaster, Presentation, SlideBase, SlideComment } from '../model.ts';
import type { Warning } from '../../core/document/document.ts';
import { customXmlParts } from '../../core/document/custom-xml.ts';
import { MAIN_TARGET, separateKeptParts, writeKeptParts } from '../../core/document/kept.ts';
import { writeProperties } from '../../core/document/ooxml-properties.ts';
import { everyDrawing } from '../../core/drawing/edit/ids.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { OFFICE_THEME } from '../../core/drawing/office-theme.ts';
import { writeColor } from '../../core/drawing/ooxml/color.ts';
import { forPart, MediaWriter, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import { isControl, writeControls } from '../../core/drawing/ooxml/controls.ts';
import * as charts from '../../core/chart/chartml/part.ts';
import { writeDrawings } from '../../core/drawing/ooxml/drawing.ts';
import { writeEffects } from '../../core/drawing/ooxml/effects.ts';
import { writeFill } from '../../core/drawing/ooxml/fill.ts';
import { ShapeNumbers } from '../../core/drawing/ooxml/ids.ts';
import { writeTableStyles } from '../../core/drawing/ooxml/table.ts';
import { writeListStyle } from '../../core/drawing/ooxml/text.ts';
import { writeColorMap, writeTheme, writeThemeOverride } from '../../core/drawing/ooxml/theme.ts';
import type { ColorMap, Theme } from '../../core/drawing/theme.ts';
import { append } from '../../core/lists.ts';
import { Package } from '../../core/package/opc.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import { writeAttributes } from './attributes.ts';
import { creationId, forComments, isNumbered, writeAuthors, writeComments, writeNumberedAuthors, writeNumberedComments } from './comments.ts';
import { withBoxIds } from './diagrams.ts';
import { merge, writeExtensions } from './extra.ts';
import { writeEmbeddedFonts } from './fonts.ts';
import { distinctNumbers } from './ids.ts';
import { defaultNotesMaster } from '../blank.ts';
import { slideLinks } from '../resolve/links.ts';
import { pageValue, slideName } from '../resolve/fields.ts';
import { livingTiming } from '../timing.ts';
import { allowed, allowedDrawings, type DrawingPage } from './allowed.ts';
import { COMMENTS, HEADER_FOOTER, LAYOUT, LAYOUT_GUIDES, MASTER_GUIDES, NOTES, PRESENTATION_PART, SIZE, SLIDE, TEXT_STYLES } from './names.ts';
import { NOTES_GUIDES, numberedShows, PRESENTATION, SECTIONS, SLIDE_GUIDES, writeCustomShows, writeGuides, writePrint, writeSections, writeShow, writeView } from './settings.ts';
import { forEverybody, writeTiming } from './timing.ts';
import { writeTransition } from './transition.ts';

const TYPE = 'application/vnd.openxmlformats-officedocument.';
const typeOf = (name: string): string => `${TYPE}presentationml.${name}+xml`;
const MICROSOFT = 'http://schemas.microsoft.com/office/2018/10/relationships/';
const MACROS = 'application/vnd.ms-office.vbaProject';
const GENERATED = /^\/ppt\/(presentation|presProps|viewProps|tableStyles|authors|commentAuthors|theme\/theme(?:Override)?\d+|comments\/(?:comment\d+|modernComment_[\da-f]+_[\da-f]+))\.xml$/i;
const PAGES = /^\/ppt\/(slide|slideMaster|slideLayout|notesSlide|notesMaster|handoutMaster)s\/\1\d+\.xml$/i;

export interface WriteOptions {
  readonly type: string;                   // the content type of the presentation: a template's, a show's
  readonly macros: boolean;                // may hold them; without, they are left out
  readonly onWarning?: ((warning: Warning) => void) | undefined;
  readonly diagrams?: ((base: SlideBase) => WriteContext['diagram']) | undefined; // see `findDiagrams`
}

export function write(given: Presentation, { type, macros, onWarning, diagrams }: WriteOptions): Promise<Uint8Array<ArrayBuffer>> {
  const warned = new Set<string>(), warn = (message: string) => {
    if (!warned.has(message)) onWarning?.({ message });
    warned.add(message);
  };
  const file = new Package(), presentation = allowed(given, warn);
  const { slides, layouts, masters, themes } = presentation;
  const notesMaster = presentation.notesMaster ?? (slides.some(({ notes }) => notes) ? defaultNotesMaster(presentation) : undefined);

  // The names of all parts, for links may lead anywhere
  file.set(PRESENTATION_PART, type, '');
  const slideParts = new Map(slides.map(({ id }, i) => [id, `/ppt/slides/slide${i + 1}.xml`]));
  const masterParts = new Map(presentation.masterOrder.filter((id) => entryOf(masters, id)).map((id, i) => [id, `/ppt/slideMasters/slideMaster${i + 1}.xml`]));
  // A layout belongs to exactly one master. If more than one claims it, prefer the one named on the layout.
  const owner = new Map<string, string>();
  for (const id of masterParts.keys()) for (const key of entryOf(masters, id)!.layouts) {
    const layout = entryOf(layouts, key);
    if (!layout) continue;
    if (owner.has(key)) warn('Repeated references to a slide layout are left out');
    if (!owner.has(key) || layout.master === id) owner.set(key, id);
  }
  const layoutParts = new Map([...owner.keys()].map((id, i) => [id, `/ppt/slideLayouts/slideLayout${i + 1}.xml`]));
  const slideNumbers = numbers(slideParts.keys(), 256, 2 ** 31), number = distinctNumbers([...masterParts.keys(), ...layoutParts.keys()], 2 ** 31, 2 ** 32);
  const masterNumbers = new Map([...masterParts.keys()].map((id) => [id, number(id)]));

  // Binary PowerPoint also carries custom XML and macros.
  const isOurs = presentation.kept?.format === 'pptx', parts = Object.entries(presentation.kept?.parts ?? {}).filter(([, { type }]) => (type === MACROS ? macros : isOurs));
  const store = presentation.kept?.format === 'ppt' ? customXmlParts(presentation.kept.parts) : {};
  const kept = separateKeptParts({ ...store, ...Object.fromEntries(parts) }, (name) => GENERATED.test(name) || PAGES.test(name));
  const main = (part: string): string | undefined => part === PRESENTATION_PART || part === MAIN_TARGET ? PRESENTATION_PART : undefined;
  const place = (part: string): string | undefined => kept.place(part) ?? main(part);
  const part = (anchor: string): string | undefined => slideParts.get(anchor);
  const { shows, settings, action } = numberedShows(presentation, warn);
  const context: WriteContext = { package: file, source: PRESENTATION_PART, charts, ...(presentation.fonts && { fonts: presentation.fonts }), media: new MediaWriter(file, presentation.media, '/ppt', part), place, part: slideLinks(slides, part), action, warn: ({ message }) => warn(message) };
  writeKeptParts(kept.parts, file, place, (source) => main(source) ?? kept.place(source)); // first, so that their relationships keep their ids

  // ---- pieces that several parts have ----

  const written = new Set<string>();
  const relateTheme = (owner: string, id: string): void => {
    let name = /^theme\d+$/.test(id) ? id : 'theme1';
    for (let i = 1; written.has(name); i++) name = `theme${i}`; // two masters may not share one
    written.add(name);
    const part = `/ppt/theme/${name}.xml`, theme = entryOf(themes, id) ?? Object.values(themes)[0];
    if (!theme) warn('Missing master themes are replaced with the Office theme');
    file.set(part, `${TYPE}theme+xml`, writeTheme(theme ?? OFFICE_THEME, forPart(context, part)));
    file.relate(owner, 'theme', part);
  };
  let overrides = 0;
  const relateOverride = (owner: string, theme: Partial<Theme> | undefined): void => {
    if (!theme) return;
    const part = `/ppt/theme/themeOverride${++overrides}.xml`;
    file.set(part, `${TYPE}themeOverride+xml`, writeThemeOverride(theme, forPart(context, part)));
    file.relate(owner, 'themeOverride', part);
  };
  // The part's own numbers for its shapes
  const numbered = (part: string, base: SlideBase, name?: string): WriteContext => {
    const diagram = diagrams?.(base);
    return { ...forPart(context, part), ids: new ShapeNumbers(allIds(base.shapes)), fieldText: (field) => pageValue(field, slides.length, name), ...(diagram && { diagram }) };
  };

  // ---- masters, layouts ----

  for (const [id, part] of masterParts) {
    const master = entryOf(masters, id)!, own = numbered(part, master);
    const list = [...new Set(master.layouts)].filter((layout) => owner.get(layout) === id).map((layout) => {
      const target = layoutParts.get(layout)!;
      return xml('p:sldLayoutId', { id: number(layout), 'r:id': file.relate(part, 'slideLayout', target) });
    });
    relateTheme(part, master.theme);
    file.set(part, typeOf('slideMaster'), merge(xml('p:sldMaster', null,
      writeContent(master, own, 'slideMaster'),
      writeColorMap(master.colorMap, 'p:clrMap'),
      list.length > 0 && xml('p:sldLayoutIdLst', null, list),
      writeMotion(master, own, warn),
      writeHeaderFooter(master),
      xml('p:txStyles', null, Object.entries(TEXT_STYLES).map(([key, name]) => writeListStyle(master[key as keyof typeof TEXT_STYLES], name, own))),
      writeExtensions({ [MASTER_GUIDES]: writeGuides(master.guides, warn, 'p15:sldGuideLst', true) })), master.extra, own));
  }
  for (const [id, part] of layoutParts) {
    const layout = entryOf(layouts, id)!, own = numbered(part, layout);
    file.relate(part, 'slideMaster', masterParts.get(owner.get(id)!)!);
    relateOverride(part, layout.theme);
    file.set(part, typeOf('slideLayout'), writeLayoutElement(layout, own, warn));
  }
  const addNotesMaster = (master: NotesMaster | undefined, kind: 'notesMaster' | 'handoutMaster'): XmlElement | undefined => {
    if (!master) return undefined;
    const part = `/ppt/${kind}s/${kind}1.xml`, own = numbered(part, master);
    relateTheme(part, master.theme);
    file.set(part, typeOf(kind), merge(xml(`p:${kind}`, null,
      writeContent(master, own, kind === 'handoutMaster' ? 'handoutMaster' : 'notes'),
      writeColorMap(master.colorMap, 'p:clrMap'),
      writeHeaderFooter(master),
      kind === 'notesMaster' && master.textStyle && writeListStyle(master.textStyle, 'p:notesStyle', own)), master.extra, own));
    return xml(`p:${kind}IdLst`, null, xml(`p:${kind}Id`, { 'r:id': file.relate(PRESENTATION_PART, kind, part) }));
  };

  // ---- slides ----

  const { authors, onSlide } = forComments(presentation, warn), comments: SlideComment[] = [];
  let notesCount = 0, commentParts = 0;
  const addNotes = (notes: Notes, slide: string, name: string): void => {
    const part = `/ppt/notesSlides/notesSlide${++notesCount}.xml`, own = numbered(part, notes, name);
    file.relate(part, 'notesMaster', '/ppt/notesMasters/notesMaster1.xml');
    file.relate(part, 'slide', slide);
    file.relate(slide, 'notesSlide', part);
    relateOverride(part, notes.theme);
    file.set(part, typeOf('notesSlide'), merge(xml('p:notes', writeAttributes(notes, NOTES), writeContent(notes, own, 'notes'), writeColorMapOverride(notes.colorMap)), notes.extra, own));
  };
  const slideList = xml('p:sldIdLst', null, [...slideParts].map(([id, part]) => xml('p:sldId', { id: slideNumbers.get(id), 'r:id': file.relate(PRESENTATION_PART, 'slide', part) })));
  for (const [index, slide] of slides.entries()) {
    const name = slideName(slide, index), part = slideParts.get(slide.id)!, own = numbered(part, slide, name), number = slideNumbers.get(slide.id)!;
    file.relate(part, 'slideLayout', layoutParts.get(slide.layout) ?? [...layoutParts.values()][0]!);
    relateOverride(part, slide.theme);
    if (slide.notes) addNotes(slide.notes, part, name);

    const write = (extensions?: XmlElement) => merge(xml('p:sld', writeAttributes(slide, SLIDE),
      writeContent(slide, own), writeColorMapOverride(slide.colorMap), writeMotion(slide, own, warn), extensions), slide.extra, own);
    let root: XmlElement | undefined;
    const list = onSlide(slide.comments ?? []);
    const old = list.filter(({ author }) => isNumbered(author)), present = list.filter(({ author }) => !isNumbered(author));
    append(comments, old);
    if (old.length) {
      const target = `/ppt/comments/comment${++commentParts}.xml`;
      file.set(target, typeOf('comments'), writeNumberedComments(old, forPart(own, target)));
      file.relate(part, 'comments', target);
    }
    if (present.length) {
      const creation = creationId(write()), hex = (value: string | number) => Number(value).toString(16).toUpperCase();
      const target = `/ppt/comments/modernComment_${hex(number)}_${hex(creation)}.xml`;
      const shapes = new Map(Array.from(everyDrawing(slide.shapes), (drawing) => [drawing.id, drawing]));
      file.set(target, 'application/vnd.ms-powerpoint.comments+xml', writeComments(present, { number, creation, shapes }, forPart(own, target)));
      root = write(writeExtensions({ [COMMENTS]: xml('p188:commentRel', { 'r:id': file.relate(part, 'comments', target, { uri: `${MICROSOFT}comments` }) }) }));
    }
    file.set(part, typeOf('slide'), root ?? write());
  }

  // ---- the presentation ----

  const { lineBreakRules: rules } = presentation, custom = rules?.custom;
  const root = xml('p:presentation', { ...writeAttributes(presentation, PRESENTATION), strictFirstAndLastChars: rules?.strict === false || custom?.language === 'ja-JP' ? 0 : undefined },
    masterParts.size > 0 && xml('p:sldMasterIdLst', null, [...masterParts].map(([id, part]) => xml('p:sldMasterId', { id: masterNumbers.get(id), 'r:id': file.relate(PRESENTATION_PART, 'slideMaster', part) }))),
    addNotesMaster(notesMaster, 'notesMaster'),
    addNotesMaster(presentation.handoutMaster, 'handoutMaster'),
    slides.length > 0 && slideList,
    xml('p:sldSz', writeAttributes(presentation, SIZE)),
    xml('p:notesSz', writeAttributes({ width: presentation.notesWidth ?? 540, height: presentation.notesHeight ?? 720 }, SIZE)),
    writeEmbeddedFonts(context, (name) => onWarning?.({ message: `The font ${name} could not be put into the file` })),
    writeCustomShows(shows, context),
    custom && xml('p:kinsoku', { lang: custom.language, invalStChars: custom.notAtStart, invalEndChars: custom.notAtEnd }),
    presentation.defaultText && writeListStyle(presentation.defaultText, 'p:defaultTextStyle', context),
    writeExtensions({
      [SECTIONS]: writeSections(presentation.sections, (id) => slideNumbers.get(id)),
      [SLIDE_GUIDES]: writeGuides(presentation.guides, warn),
      [NOTES_GUIDES]: writeGuides(presentation.notesGuides, warn, 'p15:notesGuideLst'),
    }));
  file.set(PRESENTATION_PART, type, merge(root, presentation.extra, context));

  const addSettings = (part: string, kind: 'presProps' | 'viewProps' | 'tableStyles', make: (context: WriteContext) => XmlElement): void => {
    const element = make(forPart(context, part));
    if (kind === 'viewProps' && !element.children.length && !Object.keys(element.attributes).length) return;
    file.set(part, typeOf(kind), element);
    file.relate(PRESENTATION_PART, kind, part);
  };
  addSettings('/ppt/presProps.xml', 'presProps', (own) => merge(xml('p:presentationPr', null, presentation.print && writePrint(presentation.print, own), settings && writeShow(settings, own)), presentation.extra, own));
  addSettings('/ppt/viewProps.xml', 'viewProps', (own) => writeView(presentation.extra, own));
  if (presentation.defaultTableStyle || Object.keys(presentation.tableStyles).length) addSettings('/ppt/tableStyles.xml', 'tableStyles', (own) => writeTableStyles(presentation.tableStyles, presentation.defaultTableStyle, own));

  const addAuthors = (part: string, contentType: string, relationship: string, list: XmlElement, uri?: string): void => {
    if (!list.children.length) return;
    file.set(part, contentType, list);
    file.relate(PRESENTATION_PART, relationship, part, uri ? { uri } : {});
  };
  addAuthors('/ppt/commentAuthors.xml', typeOf('commentAuthors'), 'commentAuthors', writeNumberedAuthors(authors, comments));
  addAuthors('/ppt/authors.xml', 'application/vnd.ms-powerpoint.authors+xml', 'authors', writeAuthors(authors), `${MICROSOFT}authors`);

  file.relate('', 'officeDocument', PRESENTATION_PART);
  writeProperties(file, presentation.properties);
  return file.writeAside();
}

// Numbers for ids, from a range that the format gives them: their own, if they are such numbers, else free ones.
function numbers(ids: Iterable<string>, first: number, end: number): Map<string, number> {
  const all = [...ids], numberOf = distinctNumbers(all, first, end);
  return new Map(all.map((id) => [id, Number(numberOf(id))]));
}

const allIds = (drawings: readonly Drawing[]): string[] => Array.from(everyDrawing(drawings), ({ id }) => id);

// A p:sldLayout by itself, for .ppt files too.
export const writeLayoutElement = (layout: Layout, context: WriteContext, warn?: (message: string) => void): XmlElement => merge(xml('p:sldLayout', writeAttributes(layout, LAYOUT),
  writeContent(layout, context),
  writeColorMapOverride(layout.colorMap),
  writeMotion(layout, context, warn),
  writeHeaderFooter(layout),
  writeExtensions({ [LAYOUT_GUIDES]: writeGuides(layout.guides, warn, 'p15:sldGuideLst', true) })), layout.extra, context);

// ---- what slides, layouts and masters have in common ----

function writeContent(base: SlideBase, context: WriteContext, page: DrawingPage = 'slide'): XmlElement {
  const shapes = allowedDrawings(base.shapes, page, context.warn);
  const nothing = { x: 0, y: 0 }, none = { cx: 0, cy: 0 }, controls = shapes.filter(isControl);
  return xml('p:cSld', { name: base.name },
    base.background && writeBackground(base.background, context),
    xml('p:spTree', null,
      xml('p:nvGrpSpPr', null, xml('p:cNvPr', { id: context.ids?.write('tree') ?? 1, name: '' }), xml('p:cNvGrpSpPr'), xml('p:nvPr')),
      xml('p:grpSpPr', null, xml('a:xfrm', null, xml('a:off', nothing), xml('a:ext', none), xml('a:chOff', nothing), xml('a:chExt', none))),
      writeDrawings(shapes.filter((drawing) => !isControl(drawing)), 'p', context)),
    controls.length > 0 && writeControls(controls, context));
}

export function writeBackground(background: Background, context: WriteContext): XmlElement {
  if ('style' in background) {
    const { index, color } = background.style;
    return xml('p:bg', { bwMode: background.blackWhite }, xml('p:bgRef', { idx: index }, color && writeColor(color)));
  }
  return xml('p:bg', { bwMode: background.blackWhite }, xml('p:bgPr', { shadeToTitle: background.followsTitle },
    writeFill(background.fill, context), background.effects && writeEffects(background.effects, context)));
}

function writeMotion({ transition, timing, shapes }: SlideBase, context: WriteContext, warn?: (message: string) => void): (XmlElement | undefined)[] {
  const living = timing && livingTiming(timing, new Set(allIds(shapes)));
  return [transition && writeTransition(transition, context, warn), living && forEverybody(writeTiming(withBoxIds(living, shapes, context.diagram), context))];
}

const writeColorMapOverride = (map: ColorMap | undefined): XmlElement =>
  xml('p:clrMapOvr', null, map ? writeColorMap(map, 'a:overrideClrMapping') : xml('a:masterClrMapping'));

const writeHeaderFooter = ({ headerFooter }: Layout | Master | NotesMaster): XmlElement | undefined =>
  headerFooter && xml('p:hf', writeAttributes(headerFooter, HEADER_FOOTER));
