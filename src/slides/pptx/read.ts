// Reads a PresentationML file: the presentation, its masters with their layouts and themes, its slides with their notes and
// comments. What is on them is DrawingML, which core/drawing/ooxml reads.
import { entryOf, setEntries, setEntry } from '../../core/entries.ts';
import type { Background, CommentAuthor, HeaderFooter, Layout, Master, Notes, NotesMaster, Presentation, Slide, SlideBase, SlideComment } from '../model.ts';
import { DocumentError, type FontInfo, type ReadOptions, type Warning } from '../../core/document/document.ts';
import { documentKeeper } from '../../core/document/kept.ts';
import { PROPERTY_RELATIONSHIPS, readProperties } from '../../core/document/ooxml-properties.ts';
import { readColor } from '../../core/drawing/ooxml/color.ts';
import { chartsOf, forPart, hasVml, MediaReader, type ReadContext as DrawingReader } from '../../core/drawing/ooxml/context.ts';
import { readControls } from '../../core/drawing/ooxml/controls.ts';
import { readDrawings } from '../../core/drawing/ooxml/drawing.ts';
import { readEffects } from '../../core/drawing/ooxml/effects.ts';
import { readFill } from '../../core/drawing/ooxml/fill.ts';
import { ShapeIds } from '../../core/drawing/ooxml/ids.ts';
import { readTableStyles } from '../../core/drawing/ooxml/table.ts';
import { readListStyle } from '../../core/drawing/ooxml/text.ts';
import { readColorMap, readSchemes, readTheme } from '../../core/drawing/ooxml/theme.ts';
import type { ColorMap, Theme } from '../../core/drawing/theme.ts';
import { chooseAlternates, Package } from '../../core/package/opc.ts';
import { child, elements, XmlError, type XmlElement } from '../../core/package/xml.ts';
import { attributeNames, flag, readAttributes } from './attributes.ts';
import { readAuthors, readComments, readNumberedComments } from './comments.ts';
import { extension, keepLeftover, type Known } from './extra.ts';
import { readEmbeddedFonts } from './fonts.ts';
import { COMMENTS, HEADER_FOOTER, LAYOUT, LAYOUT_GUIDES, MASTER_GUIDES, NOTES, PRESENTATION_PART, SIZE, SLIDE, TEXT_STYLES } from './names.ts';
import { NOTES_GUIDES, PRESENTATION, readCustomShows, readGuides, readLineBreakRules, readPrint, readSections, readShow, SECTIONS, SLIDE_GUIDES } from './settings.ts';
import { readTiming } from './timing.ts';
import { readTransition } from './transition.ts';

// Relationships of the presentation that the model has a place for, and some that tell of what was done to the file before.
const MODELED: ReadonlySet<string> = new Set([
  'slideMaster', 'slide', 'notesMaster', 'handoutMaster', 'presProps', 'viewProps', 'theme', 'tableStyles', 'commentAuthors', 'authors', 'font', 'revisionInfo', 'changesInfo',
]);
const MODELED_BY_FILE: ReadonlySet<string> = new Set(['officeDocument', ...PROPERTY_RELATIONSHIPS, 'origin']); // origin: of signatures, which a change breaks
const SLIDE_PARTS = /\.presentationml\.(slide|slideLayout|slideMaster|notesSlide|notesMaster|handoutMaster|presProps|viewProps)\+xml$|\.theme\+xml$/;
const MEDIA = /^(image|audio|video)\/|^application\/x-font/;

// In mc:AlternateContent outside of drawings, which choose for themselves.
const UNDERSTOOD: ReadonlySet<string> = new Set(['p14', 'p15', 'p159', 'p188', 'a14', 'a16']);

interface ReadContext extends DrawingReader {
  readonly oldDiagrams?: typeof import('./old-diagrams.ts'); // where they can be
}

export async function read(data: Uint8Array, options: ReadOptions = {}): Promise<Presentation> {
  const file = Package.read(data, options), [charts, oldDiagrams] = await Promise.all([chartsOf(file), hasVml(file) ? import('./old-diagrams.ts') : undefined]);
  const source = file.related('', 'officeDocument') ?? PRESENTATION_PART;
  const warn = options.onWarning ?? (() => {});
  const load = loader(file, warn);
  const presentation = load(source, 'presentation');
  if (presentation?.name !== 'p:presentation') throw new DocumentError('damaged', 'There is no presentation in the file');

  const slideIds = new Map<string, string>(), anchor = (part: string): string | undefined => slideIds.get(part.toLowerCase());
  const media = new MediaReader(file, anchor), keeper = documentKeeper(file, source, (part) => SLIDE_PARTS.test(file.type(part)));
  const fonts: Record<string, FontInfo> = {};
  const context: ReadContext = {
    package: file, source, media, warn, anchor, fonts, ...(charts && { charts }), ...(oldDiagrams && { oldDiagrams }),
    keep: (part) => { if (MEDIA.test(file.type(part))) media.add(part); else keeper.part(part); },
  };
  const listed = (list: string, entry: string): { id: string | undefined; part: string }[] => [...elements(child(presentation, list), entry)].flatMap(({ attributes }) => {
    const part = file.relationship(source, attributes['r:id'])?.target;
    return part ? [{ id: attributes['id'], part }] : [];
  });

  const claimSlide = claimer(256), slideParts = listed('p:sldIdLst', 'p:sldId').map(({ id, part }) => ({ part, id: claimSlide(id) }));
  for (const { id, part } of slideParts) slideIds.set(part.toLowerCase(), id);

  // ---- themes ----

  const themes: Record<string, Theme> = {}, themeIds = new Map<string, string>();
  const addTheme = (owner: string): string => {
    const part = file.related(owner, 'theme');
    if (!part) return '';
    const key = part.toLowerCase(), known = themeIds.get(key);
    if (known !== undefined) return known;
    const root = load(part, 'theme');
    if (!root) return '';
    const base = part.slice(part.lastIndexOf('/') + 1).replace(/\.\w+$/, ''), name = entryOf(themes, base) ? part : base;
    themeIds.set(key, name);
    setEntry(themes, name, readTheme(root, forPart(context, part)));
    return name;
  };
  const override = (owner: string): { theme?: Partial<Theme> } => {
    const part = file.related(owner, 'themeOverride'), root = load(part, 'theme');
    return root ? { theme: readSchemes(root, forPart(context, part!)) } : {};
  };

  // ---- masters and layouts ----

  const masters: Record<string, Master> = {}, layouts: Record<string, Layout> = {}, layoutIds = new Map<string, string>();
  const claimMaster = claimer(2147483648);
  const readLayout = (part: string, id: string, master: string): void => {
    const root = load(part, 'layout');
    if (!root) return;
    layoutIds.set(part.toLowerCase(), id);
    setEntry(layouts, id, { master, ...readLayoutElement(root, forPart(context, part)), ...override(part) });
  };
  const masterIds = new Map<string, string>();
  for (const { id: wanted, part } of listed('p:sldMasterIdLst', 'p:sldMasterId')) {
    const root = load(part, 'master');
    if (!root || masterIds.has(part.toLowerCase())) continue;
    const id = claimMaster(wanted), own = forPart(context, part);
    masterIds.set(part.toLowerCase(), id);
    const order: string[] = [];
    for (const { attributes } of elements(child(root, 'p:sldLayoutIdLst'), 'p:sldLayoutId')) {
      const layout = file.relationship(part, attributes['r:id'])?.target;
      if (!layout || layoutIds.has(layout.toLowerCase())) continue;
      const layoutId = claimMaster(attributes['id']);
      readLayout(layout, layoutId, id);
      if (entryOf(layouts, layoutId)) order.push(layoutId);
    }
    const styles = child(root, 'p:txStyles');
    setEntry(masters, id, {
      theme: addTheme(part),
      colorMap: colorMapOf(root),
      layouts: order,
      ...readBase(root, own, { children: { 'p:clrMap': true, 'p:sldLayoutIdLst': true, 'p:hf': true, 'p:txStyles': true }, extensions: [MASTER_GUIDES] }),
      ...readTextStyles(styles, TEXT_STYLES, own),
      ...readHeaderFooter(root),
      ...readGuides(child(extension(root, MASTER_GUIDES), 'p15:sldGuideLst'), true),
    });
  }

  const readNotesMaster = (part: string | undefined): NotesMaster | undefined => {
    const root = load(part, 'notes master');
    if (!part || !root) return undefined;
    const own = forPart(context, part);
    return {
      theme: addTheme(part),
      colorMap: colorMapOf(root),
      ...readBase(root, own, { children: { 'p:clrMap': true, 'p:hf': true, 'p:notesStyle': true } }),
      ...readTextStyles(root, { textStyle: 'p:notesStyle' }, own),
      ...readHeaderFooter(root),
    };
  };

  // ---- slides ----

  let strayNotesMaster: string | undefined; // one that only notes know of
  const slides = slideParts.slice(0, options.first).flatMap(({ part, id }): Slide[] => {
    const root = load(part, 'slide');
    if (!root) return [];
    const own = forPart({ ...context, ids: new ShapeIds(root) }, part);
    const layoutPart = file.related(part, 'slideLayout');
    const comments = file.relationships(part).filter(({ type }) => type === 'comments').flatMap(({ target }): SlideComment[] => {
      const list = load(target, 'comments');
      return !list ? [] : list.name === 'p:cmLst' ? readNumberedComments(list, forPart(own, target)) : readComments(list, forPart(own, target));
    });
    const notes = readNotes(file.related(part, 'notesSlide'));
    return [{
      id,
      layout: layoutIds.get(layoutPart?.toLowerCase() ?? '') ?? Object.keys(layouts)[0] ?? '',
      ...readAttributes(root.attributes, SLIDE),
      ...readBase(root, own, { attributes: attributeNames(SLIDE), extensions: [COMMENTS] }),
      ...readColorMapOverride(root),
      ...override(part),
      ...(notes && { notes }),
      ...(comments.length > 0 && { comments }),
    }];
  });
  function readNotes(part: string | undefined): Notes | undefined {
    const root = load(part, 'notes page');
    if (root) strayNotesMaster ??= file.related(part!, 'notesMaster');
    return root && {
      ...readAttributes(root.attributes, NOTES),
      ...readBase(root, forPart(context, part!), { attributes: attributeNames(NOTES) }),
      ...readColorMapOverride(root),
      ...override(part!),
    };
  }

  // ---- the presentation ----

  const notesMaster = readNotesMaster(listed('p:notesMasterIdLst', 'p:notesMasterId')[0]?.part ?? strayNotesMaster);
  const handoutMaster = readNotesMaster(listed('p:handoutMasterIdLst', 'p:handoutMasterId')[0]?.part);
  const size = readAttributes(child(presentation, 'p:sldSz')?.attributes, SIZE), notesSize = readAttributes(child(presentation, 'p:notesSz')?.attributes, SIZE);
  const defaultText = readListStyle(child(presentation, 'p:defaultTextStyle'), context);
  const sections = readSections(presentation), customShows = readCustomShows(presentation, context);
  const { guides: notesGuides } = readGuides(child(extension(presentation, NOTES_GUIDES), 'p15:notesGuideLst'));

  const settings = (kind: string, what: string): { readonly root: XmlElement | undefined; readonly own: ReadContext } => {
    const part = file.related(source, kind);
    return { root: load(part, what), own: part ? forPart(context, part) : context };
  };
  const show = settings('presProps', 'settings of the show'), view = settings('viewProps', 'settings of the view'), styles = settings('tableStyles', 'table styles');
  const showSettings = readShow(show.root, show.own), print = readPrint(show.root, show.own), tableStyles = readTableStyles(styles.root, styles.own);
  const authors: Record<string, CommentAuthor> = {};
  for (const { type, target } of file.relationships(source)) {
    if (type === 'commentAuthors' || type === 'authors') setEntries(authors, readAuthors(load(target, 'authors of comments') ?? { name: '', attributes: {}, children: [] }));
  }

  const extra = [
    keepLeftover(presentation, {
      attributes: [...attributeNames(PRESENTATION), 'strictFirstAndLastChars', 'conformance'],
      children: {
        'p:sldMasterIdLst': true, 'p:notesMasterIdLst': true, 'p:handoutMasterIdLst': true, 'p:sldIdLst': true, 'p:sldSz': { attributes: ['cx', 'cy'] }, 'p:notesSz': true,
        'p:embeddedFontLst': true, 'p:custShowLst': true, 'p:kinsoku': true, 'p:defaultTextStyle': true, 'p:extLst': { extensions: [SECTIONS, SLIDE_GUIDES, NOTES_GUIDES] },
      },
    }, context),
    show.root && keepLeftover(show.root, { children: { 'p:showPr': true, 'p:prnPr': true } }, show.own),
    view.root && keepLeftover(view.root, { children: { 'p:outlineViewPr': { children: { 'p:sldLst': true } } } }, view.own),
  ].map((kept) => (kept ? kept.extra ?? '' : '')).join('');

  readEmbeddedFonts(presentation, fonts, context);

  // Last, for much of this is kept by now, with the XML that refers to it
  for (const { id, type, target, external, uri } of file.relationships(source)) {
    if (!external && !MODELED.has(type)) keeper.part(target, { source: PRESENTATION_PART, id, type, ...(uri && { uri }) });
  }
  for (const { id, type, target, external, uri } of file.relationships('')) {
    if (!external && !MODELED_BY_FILE.has(type)) keeper.part(target, { source: '', id, type, ...(uri && { uri }) });
  }

  return {
    kind: 'slides',
    width: size.width ?? 720,
    height: size.height ?? 540,
    ...(notesSize.width && notesSize.height && { notesWidth: notesSize.width, notesHeight: notesSize.height }),
    ...readAttributes(presentation.attributes, PRESENTATION),
    lineBreakRules: readLineBreakRules(presentation, context),
    slides, layouts, masters,
    masterOrder: [...masterIds.values()],
    ...(notesMaster && { notesMaster }),
    ...(handoutMaster && { handoutMaster }),
    themes,
    ...(defaultText && { defaultText }),
    tableStyles: tableStyles.styles,
    ...(tableStyles.default && { defaultTableStyle: tableStyles.default }),
    ...(sections.length > 0 && { sections }),
    ...(customShows.length > 0 && { customShows }),
    ...(Object.keys(authors).length > 0 && { commentAuthors: authors }),
    ...(showSettings && { show: showSettings }),
    ...(print && { print }),
    ...readGuides(child(extension(presentation, SLIDE_GUIDES), 'p15:sldGuideLst')),
    ...(notesGuides && { notesGuides }),
    ...(Object.keys(fonts).length > 0 && { fonts }),
    media: media.media,
    properties: readProperties(file, warn),
    ...(Object.keys(keeper.parts).length > 0 && { kept: { format: 'pptx', parts: keeper.parts } }),
    ...(extra && { extra }),
  };
}

// Gives the root of a part. A presentation can do without most of them, so what cannot be read is only told of.
const loader = (file: Package, warn: (warning: Warning) => void) => (part: string | undefined, what: string): XmlElement | undefined => {
  if (part === undefined) return undefined;
  try {
    const root = file.xml(part);
    if (root) return root;
    warn({ message: `The ${what} is missing`, where: part });
  } catch (error) {
    if (!(error instanceof XmlError || error instanceof DocumentError)) throw error;
    warn({ message: `The ${what} could not be read: ${error.message}`, where: part });
  }
  return undefined;
};

// Gives out ids: the one that is wanted if it is a number of its own, else the next that is free from `first` on.
function claimer(first: number): (wanted: string | undefined) => string {
  const used = new Set<string>();
  return (wanted) => {
    let id = wanted !== undefined && /^\d+$/.test(wanted) && !used.has(wanted) ? wanted : undefined;
    for (let next = first; id === undefined; next++) if (!used.has(String(next))) id = String(next);
    used.add(id);
    return id;
  };
}

// ---- what slides, layouts and masters have in common ----

interface Own {
  readonly attributes?: readonly string[];
  readonly children?: Readonly<Record<string, true>>;
  readonly extensions?: readonly string[];
}

// A p:sldLayout by itself: PowerPoint keeps them in .ppt files too. `context` is that of its part.
export const readLayoutElement = (root: XmlElement, context: ReadContext): Omit<Layout, 'master'> => ({
  ...readAttributes(root.attributes, LAYOUT),
  ...readBase(root, context, { attributes: attributeNames(LAYOUT), children: { 'p:hf': true }, extensions: [LAYOUT_GUIDES] }),
  ...readColorMapOverride(root),
  ...readHeaderFooter(root),
  ...readGuides(child(extension(root, LAYOUT_GUIDES), 'p15:sldGuideLst'), true),
});

function readBase(root: XmlElement, context: ReadContext, own: Own): SlideBase {
  const content = child(root, 'p:cSld'), ids = context.ids ?? new ShapeIds(root), inside = { ...context, ids };
  const rest = chooseAlternates({ ...root, children: root.children.filter((node) => node !== content) }, UNDERSTOOD);
  const { controls, rest: unseen } = readControls(child(content, 'p:controls'), inside);
  const others = content?.children.filter((node) => typeof node !== 'object' || !('name' in node) || (node.name !== 'p:spTree' && node.name !== 'p:controls'));
  const plain = content && chooseAlternates({ ...content, children: [...others!, ...rootGroup(content), ...(unseen ? [unseen] : [])] }, UNDERSTOOD);
  const background = readBackground(child(content, 'p:bg'), inside), name = content?.attributes['name'];
  const transition = child(rest, 'p:transition'), timing = child(rest, 'p:timing'), drawings = readDrawings(child(content, 'p:spTree'), inside);
  return {
    ...(name && { name }),
    ...(background && { background }),
    shapes: [...context.oldDiagrams?.drawLegacy(drawings, inside) ?? drawings, ...controls],
    ...(transition && { transition: readTransition(transition, inside) }),
    ...(timing && { timing: readTiming(timing, inside) }),
    ...keepLeftover(plain ? { ...rest, children: [plain, ...rest.children] } : rest, {
      ...(own.attributes && { attributes: own.attributes }),
      children: {
        'p:cSld': { attributes: ['name'], children: { 'p:bg': true, 'p:spTree': ROOT_GROUP } }, 'p:clrMapOvr': true, 'p:transition': true, 'p:timing': true, ...own.children,
        ...(own.extensions && { 'p:extLst': { extensions: own.extensions } }),
      },
    }, inside),
  };
}

// All shapes of a slide are in a group that nobody sees. It may have a name, tags and an id for working together, which are
// kept: this is that group without the shapes.
const ROOT_GROUP: Known = { children: {
  'p:nvGrpSpPr': { children: { 'p:cNvPr': { attributes: ['id'] }, 'p:cNvGrpSpPr': {}, 'p:nvPr': {} } }, 'p:grpSpPr': { children: { 'a:xfrm': true } },
} };
const rootGroup = (content: XmlElement): readonly XmlElement[] => {
  const tree = child(content, 'p:spTree');
  return tree ? [{ ...tree, children: [...elements(tree)].filter(({ name }) => ['p:nvGrpSpPr', 'p:grpSpPr', 'p:extLst'].includes(name)) }] : [];
};

export function readBackground(element: XmlElement | undefined, context: ReadContext): Background | undefined {
  const blackWhite = element?.attributes['bwMode'], own = child(element, 'p:bgPr'), reference = child(element, 'p:bgRef');
  const mode = blackWhite ? { blackWhite } : {};
  if (reference) {
    const color = readColor(reference);
    return { style: { index: Number(reference.attributes['idx'] ?? 0), ...(color && { color }) }, ...mode };
  }
  const fill = readFill(own, context), effects = readEffects(own, context);
  if (!own || !fill) return undefined;
  return { fill, ...(effects && { effects }), ...(flag.read(own.attributes['shadeToTitle'] ?? '0') && { followsTitle: true }), ...mode };
}

function colorMapOf(root: XmlElement): ColorMap {
  const element = child(root, 'p:clrMap');
  return element ? readColorMap(element) : {};
}

function readColorMapOverride(root: XmlElement): { colorMap?: ColorMap } {
  const own = child(root, 'p:clrMapOvr', 'a:overrideClrMapping');
  return own ? { colorMap: readColorMap(own) } : {};
}

function readHeaderFooter(root: XmlElement): { headerFooter?: HeaderFooter } {
  const element = child(root, 'p:hf');
  return element ? { headerFooter: readAttributes(element.attributes, HEADER_FOOTER) } : {};
}

function readTextStyles<K extends string>(parent: XmlElement | undefined, names: Readonly<Record<K, string>>, context: ReadContext) {
  const result: Partial<Record<K, NonNullable<ReturnType<typeof readListStyle>>>> = {};
  for (const key in names) {
    const style = readListStyle(child(parent, names[key]), context);
    if (style) result[key] = style;
  }
  return result;
}
