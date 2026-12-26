// Writes a presentation as an OpenDocument one: the master pages first, for slides name them and show what is on them, then
// the slides with their notes, and in the end what is about all of them.
import type { WriteOptions } from '../../core/document/document.ts';
import { writeOdfProperties } from '../../core/document/odf-properties.ts';
import type { Drawing, Shape } from '../../core/drawing/model.ts';
import { describeFonts } from '../../core/odf/fonts.ts';
import { parseKept, restoreElements } from '../../core/odf/kept.ts';
import { OdfOutput } from '../../core/odf/output.ts';
import { keptPart, keptParts, writeSettings } from '../../core/odf/settings.ts';
import { writeTableStyle } from '../../core/odf/table-styles.ts';
import { toLength } from '../../core/odf/values.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import { findDiagrams } from '../pptx/diagrams.ts';
import type { Presentation, Slide, Transition } from '../model.ts';
import { sheetAt, sheetOf, sheetOfMaster, sheetOfNotes } from '../resolve/index.ts';
import { writeComments } from './comments.ts';
import { writeGuides } from './guides.ts';
import { tellLosses } from './losses.ts';
import { writeShow } from './show.ts';
import { writeTransition } from './transitions.ts';
import { edgesOf, Footers } from './write-footers.ts';
import { MasterWriter, OWN_BACKGROUND, pageStyle } from './write-masters.ts';
import { BODY, fillOfBackground, idsFor, NO_LINE, NONE, PageWriter, useColors, type Shared } from './write-pages.ts';
import { plainStyle, TextWriter } from './write-texts.ts';
import { playersIn, targetsOf, withClicks, writeTiming } from './write-timing.ts';

export interface OdpKind { readonly kind: string; readonly flat: boolean } // 'presentation', 'presentation-template'

export async function write(presentation: Presentation, { kind, flat }: OdpKind, { password, onWarning }: WriteOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const { media, slides, masterOrder, defaultText } = presentation, fromOdf = presentation.kept?.format === 'odf', out = new OdfOutput({ media, flat, onWarning }), texts = new TextWriter(fromOdf);
  const first = sheetOfMaster(presentation, masterOrder[0] ?? ''), names = namesFor(slides), common: XmlElement[] = [], diagrams = await findDiagrams(presentation);
  let count = 0;
  useColors(out, first);
  describeFonts(presentation.fonts, out);
  const standard = plainStyle({ name: 'standard', display: 'standard' }, [defaultText], { fill: NONE, line: NO_LINE, body: BODY }, texts, out, 'graphic');
  const shared: Shared = { presentation, out, texts, standard: standard.style, tableStyles: new Map(), nameOf: (id) => names.get(id) ?? id, newId: () => `id${++count}`, common };
  const masters = new MasterWriter(shared, { sizes: pageLayouts(presentation, out), diagrams, fromOdf }), writer = new SlideWriter(shared, masters, diagrams, fromOdf);
  const pages = slides.map((slide, i) => writer.write(slide, i + 1)), handout = masters.handout();
  tellLosses(presentation, (message) => { out.warn(message); });

  const tableStyles = [...shared.tableStyles].flatMap(([name, { id, sheet }]) => writeTableStyle(id, name, new PageWriter(shared, sheet, [], { book: out.master, styles: masters.styles }).target));
  return out.write({
    kind, meta: writeOdfProperties(presentation.properties), ...scriptsOf(presentation), settings: writeSettings({ ParagraphSummation: presentation.paragraphSpace !== 'larger' }, keptPart(presentation, 'office:settings'), writeGuides(presentation)),
    styles: [xml('style:default-style', { 'style:family': 'graphic' }), ...(slides.some(({ background }) => background) ? [OWN_BACKGROUND] : []), ...standard.elements, ...[...Map.groupBy([...common, ...tableStyles], ({ name }) => name).values()].flat()], master: [layers(), handout, ...masters.pages].filter((element) => element !== undefined),
    body: xml('office:presentation', null, writer.footers.declarations, pages, writeShow(presentation, shared.nameOf)),
  }, keptParts(presentation, (message) => { out.warn(message); }), password);
}

const scriptsOf = (presentation: Presentation): { readonly scripts?: XmlElement } => {
  const scripts = keptPart(presentation, 'office:scripts');
  return scripts ? { scripts } : {};
};
const layers = (): XmlElement => xml('draw:layer-set', null, ['layout', 'background', 'backgroundobjects', 'controls', 'measurelines'].map((name) => xml('draw:layer', { 'draw:name': name })));

// Links and shows go by the names of slides, which are therefore all different.
function namesFor(slides: readonly Slide[]): ReadonlyMap<string, string> {
  const wanted = slides.map(({ name }, i) => name || `page${i + 1}`), taken = new Set<string>();
  return new Map(slides.map(({ id }, i) => {
    let name = wanted[i]!;
    for (let n = 2; taken.has(name); n++) name = `${wanted[i]} ${n}`;
    taken.add(name);
    return [id, name];
  }));
}

function pageLayouts({ width, height, notesWidth = 540, notesHeight = 720, extra }: Presentation, out: OdfOutput): { readonly slides: string; readonly notes: string } {
  const margins = { 'fo:margin-top': '0pt', 'fo:margin-bottom': '0pt', 'fo:margin-left': '0pt', 'fo:margin-right': '0pt' }, own = parseKept(extra ?? '').find(({ name }) => name === 'style:page-layout-properties')?.attributes;
  const layout = (across: number, down: number, more?: Readonly<Record<string, string>>): string => out.master.add('PM', (name) => xml('style:page-layout', { 'style:name': name }, xml('style:page-layout-properties', {
    ...margins, ...more, 'fo:page-width': toLength(across), 'fo:page-height': toLength(down), 'style:print-orientation': across > down ? 'landscape' : 'portrait',
  })));
  return { slides: layout(width, height, own), notes: layout(notesWidth, notesHeight) };
}

// ---- slides ----

class SlideWriter {
  readonly footers: Footers;
  readonly #shared: Shared;
  readonly #masters: MasterWriter;
  readonly #diagrams: Awaited<ReturnType<typeof findDiagrams>>;
  readonly #fromOdf: boolean;

  constructor(shared: Shared, masters: MasterWriter, diagrams: Awaited<ReturnType<typeof findDiagrams>>, fromOdf: boolean) {
    this.footers = new Footers(shared.out);
    this.#shared = shared;
    this.#masters = masters;
    this.#diagrams = diagrams;
    this.#fromOdf = fromOdf;
  }

  write(slide: Slide, number: number): XmlElement {
    const { presentation, out, nameOf, newId } = this.#shared, { page: master, arrangement } = this.#masters.of(slide.layout), sheet = sheetOf(presentation, slide), { transition, hidden, showMasterShapes } = slide;
    const footers = this.footers.page(slide.shapes, sheet, showMasterShapes === false ? new Map() : master.edges, master.sheet, this.#fromOdf), timing = withClicks(slide.timing, footers.own), ids = idsFor(footers.own, newId, timing ? targetsOf(timing, footers.own) : []);
    const writer = new PageWriter(this.#shared, sheet, footers.own, { book: out.content, styles: master.styles, ids, diagram: this.#diagrams?.(slide), playedAs: playersIn(timing) }), shapes = footers.own.map((drawing) => writer.write(drawing));
    const page = newId(), sound = this.#sound(transition), animations = writeTiming(timing, transition, { out, page, drawings: footers.own, ids, newId, ...(sound !== undefined && { sound }) });
    const background = fillOfBackground(slide.background, sheet.theme), style = pageStyle(background, {
      'presentation:background-visible': background ? undefined : 'true', 'presentation:background-objects-visible': showMasterShapes === false ? 'false' : 'true', ...footers.look, 'presentation:visibility': hidden ? 'hidden' : undefined, ...(transition && writeTransition(transition, (message) => out.warn(message))),
    }, [sound === undefined ? undefined : xml('presentation:sound', { 'xlink:href': sound, 'xlink:type': 'simple', 'xlink:show': 'new', 'xlink:actuate': 'onRequest' })], out.content, this.#shared, presentation, background && OWN_BACKGROUND.attributes['style:name']);
    return xml('draw:page', {
      'draw:name': nameOf(slide.id), 'draw:style-name': style, 'draw:master-page-name': master.name, 'presentation:presentation-page-layout-name': arrangement, ...(animations && { 'draw:id': page, 'xml:id': page }), ...footers.attributes,
    }, restoreElements(slide.extra, out.content, (name) => name === 'office:forms'), shapes, animations, this.#notes(slide, number, master.styles), writeComments(slide.comments, presentation.commentAuthors));
  }

  #sound(transition: Transition | undefined): string | undefined {
    const sound = transition?.sound;
    return typeof sound === 'object' && !this.#shared.out.flat ? this.#shared.out.media.path(sound.media, 'Media') : undefined;
  }

  // Where there is a master for notes, every slide has a page for them.
  #notes(slide: Slide, number: number, styles: MasterWriter['styles']): XmlElement | undefined {
    const { presentation, out, newId } = this.#shared, { notes } = slide, { notesMaster } = presentation;
    if (!notes && !notesMaster) return undefined;
    const sheet = sheetOfNotes(presentation, slide), under = notesMaster && sheetAt(presentation, ['notesMaster']), shapes = notes?.shapes ?? emptyNotes(notesMaster!.shapes);
    const footers = this.footers.page(shapes, sheet, notesMaster ? edgesOf(notesMaster.shapes) : new Map(), under ?? sheet, this.#fromOdf);
    const writer = new PageWriter(this.#shared, sheet, footers.own, { book: out.content, styles, ids: idsFor(footers.own, newId), number, diagram: notes && this.#diagrams?.(notes) });
    return xml('presentation:notes', { 'draw:style-name': pageStyle(fillOfBackground(notes?.background, sheet.theme), footers.look, [], out.content, this.#shared), ...footers.attributes }, footers.own.map((drawing) => writer.write(drawing)));
  }
}

const emptyNotes = (shapes: readonly Drawing[]): readonly Shape[] => shapes.flatMap(({ id, placeholder }): Shape[] => (placeholder?.type === 'slideImage' || placeholder?.type === 'body' ? [{ type: 'shape', id, placeholder, body: {} }] : []));
