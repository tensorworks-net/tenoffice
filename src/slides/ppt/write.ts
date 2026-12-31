// Writes a .ppt (MS-PPT) the way PowerPoint 2007 and later do: for older versions everything is there as they know it, and
// beside it, in DrawingML, what only newer ones can say.
import type { WriteOptions } from '../../core/document/document.ts';
import { writeCustomXml } from '../../core/document/write-custom-xml.ts';
import type { ListStyle } from '../../core/drawing/model.ts';
import { loadDiagrams, settleDiagrams } from '../../core/drawing/ooxml/diagrams.ts';
import { loadPainters } from '../../core/drawing/paint/load.ts';
import { cascadeCharacter } from '../../core/drawing/paint/paragraphs.ts';
import { entryOf } from '../../core/entries.ts';
import { ArtNumbers, ArtPictureStore, drawnMedia, writeGroupContainer, writtenFonts } from '../../core/ole/art/index.ts';
import { bytes, concat, recordAt, utf16, writeContainer, writeRecord } from '../../core/ole/records.ts';
import { languageId } from '../../core/text/languages.ts';
import type { Background, NotesMaster, Presentation, Slide } from '../model.ts';
import { defaultNotesMaster } from '../blank.ts';
import { firstNumber } from '../limits.ts';
import { livingTiming } from '../timing.ts';
import { withBoxIds } from '../pptx/diagrams.ts';
import { backgroundOf, sheetOf, sheetOfMaster, sheetOfNotes, type Sheet } from '../resolve/index.ts';
import { slideLinks } from '../resolve/links.ts';
import { withOfficeLines } from '../office-lines.ts';
import { lossesOf } from './losses.ts';
import { isPlayed, type OldRecord } from './animation-hash.ts';
import { isBeyondTree, writeAnimations } from './write-animation.ts';
import { writeFile, Parts } from './write-file.ts';
import { alikeOnAllLevels, baseOf, lookOn, writeMasterStyle, writeMasters, writeMasterText, writeScheme } from './write-masters.ts';
import { ObjectWriter } from './write-objects.ts';
import { writeOldAnimations } from './write-old-animation.ts';
import { writeRoundTripMap, writeRoundTripOverride, writeRoundTripOwnMap, writeRoundTripStyles, writeRoundTripTableStyles, writeRoundTripTheme, writeRoundTripTiming } from './write-roundtrip.ts';
import { colorsOn, writePageShapes, writeTags, type WriteDeck } from './write-shapes.ts';
import { Fonts } from './write-style.ts';
import { writeComments } from './comments.ts';
import { T, TEXT, units } from './names.ts';
import { GUIDES_OF, namedShows, writeCustomShows, writeGuides, writeLineBreakRules, writeShow } from './settings.ts';
import { writeShowInfo } from './transition.ts';

const FIRST_SLIDE = 256, LAST_SLIDE = 0x7fffffff;

// Slides are numbered from 256 on: they keep the numbers that they have.
function numberSlides(slides: readonly Slide[]): Map<string, number> {
  const numbers = new Map<string, number>(), used = new Set<number>();
  for (const { id } of slides) {
    const wanted = /^\d{3,10}$/.test(id) ? Number(id) : 0;
    if (wanted < FIRST_SLIDE || wanted >= LAST_SLIDE || used.has(wanted)) continue;
    numbers.set(id, wanted);
    used.add(wanted);
  }
  let next = FIRST_SLIDE;
  for (const { id } of slides) {
    if (numbers.has(id)) continue;
    while (used.has(next)) next++;
    numbers.set(id, next);
    used.add(next);
  }
  return numbers;
}

// The pictures of bullets have a store of their own, as the entries of the other one without their heads.
class Bullets {
  readonly #store: ArtPictureStore;
  readonly #numbers = new Map<string, number>();

  constructor(media: Presentation['media'], lost: (type: string) => void) { this.#store = new ArtPictureStore(media, lost); }

  number(media: string): number | undefined {
    const known = this.#numbers.get(media), number = known ?? this.#store.add(media);
    if (known === undefined && number !== undefined) this.#numbers.set(media, number);
    return number === undefined ? undefined : number - 1;
  }
  records(): Uint8Array[] {
    const HEAD = 36, entities = this.#store.entries().map((entry, instance) => {
      const { data } = recordAt(entry, 0)!;
      return writeRecord(T.BlipEntity, [bytes('u1', data[0]!, 0), data.subarray(HEAD)], { instance });
    });
    return entities.length ? [writeContainer(T.BlipCollection, entities)] : [];
  }
}

export async function write(given: Presentation, options: WriteOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const { password, onWarning: warn = () => {} } = options, settled = withOfficeLines(await settleDiagrams(given, options), writtenFonts), presentation = { ...settled, media: await drawnMedia(settled.media, writtenFonts) };
  for (const message of lossesOf(presentation)) warn({ message });
  const { media, slides, guides = [], notesGuides = [] } = presentation, parts = new Parts(), numbers = numberSlides(slides), positions = new Map(slides.map(({ id }, i) => [id, i + 1]));
  const customShows = namedShows(presentation.customShows ?? [], presentation.show?.slides);
  if (customShows.some(({ name }, i) => name !== presentation.customShows![i]!.name)) warn({ message: 'Custom shows are renamed to keep them distinct and the selected name within 31 characters' });
  const missed = new Set<string>(), lost = (type: string): void => {
    if (!missed.has(type)) warn({ message: `Pictures of the type ${type} are left out for programs older than PowerPoint 2007` });
    missed.add(type);
  };
  const target = (id: string) => (numbers.has(id) ? { number: numbers.get(id)!, position: positions.get(id)! } : undefined);
  const objects = new ObjectWriter({ parts, media, shows: customShows, slide: slideLinks(slides, target), warn }), bullets = new Bullets(media, lost);
  const environment = { fonts: writtenFonts, ...await loadPainters(presentation) }; // charts and diagrams are written as they are drawn
  const first = sheetOfMaster(presentation, presentation.masterOrder[0] ?? '');
  const deck: WriteDeck = {
    environment, layOut: await loadDiagrams(presentation), objects, pictures: new ArtPictureStore(media, lost), numbers: new ArtNumbers(), fonts: new Fonts(presentation.fonts, media, warn),
    bullet: (id) => bullets.number(id), plainFont: first.theme.minor.latin, warn,
    mistakenFont: latinOf(first.master?.otherStyle) === '+mn-lt' && latinOf(presentation.defaultText) === first.theme.minor.latin ? first.theme.minor.latin : undefined,
  };

  const general = alikeOnAllLevels(baseOf([first.master?.otherStyle, presentation.defaultText], lookOn(first, deck)));
  const masters = writeMasters({ presentation, media, parts, objects, deck, general });
  const notesText = writeMasterText(first.master ?? {}, sheetOfNotes(presentation, { id: '', layout: '', shapes: [] }).notesMaster?.textStyle, lookOn(first, deck), general);

  // ---- slides and notes ----

  const notes: { readonly part: number; readonly id: number }[] = [];
  const written = slides.map((slide, i) => {
    const number = numbers.get(slide.id)!, notesId = slide.notes ? FIRST_SLIDE + i : 0;
    if (slide.notes) notes.push({ part: parts.add(writeNotes(slide, number)), id: notesId });
    return { part: parts.add(writeSlide(slide, notesId)), id: number };
  });

  function writeSlide(slide: Slide, notesId: number): Uint8Array {
    const sheet = sheetOf(presentation, slide), under = masters.layouts.get(slide.layout), { comments = [], theme, colorMap, transition, hidden, name, shapes } = slide;
    const animated = { colors: colorsOn(sheet), sound: (sound: string, named?: string) => objects.sound(sound, named) }, animations = slide.timing && writeOldAnimations(slide.timing, shapes, animated);
    const page = writePageShapes(shapes, {
      kind: 'slide', sheet, base: (under?.text ?? notesText).base, ...(under && { layoutNumber: (placeholder) => under.number(placeholder) }), ...(animations && { animations }),
      masterBackground: !slide.background,
    }, deck, backgroundOf(sheet)), timing = slide.timing && livingTiming(slide.timing, page.shapes);
    const old = shapes.flatMap((shape): OldRecord[] => {
      const data = animations?.get(shape.id), number = page.shapes.get(shape.id);
      return number !== undefined && (data || isPlayed(shape)) ? [{ shape: number, data }] : [];
    });
    // In this order, or PowerPoint does not open the file.
    const added = [
      ...writeComments(comments, presentation.commentAuthors ?? {}),
      ...(timing?.root || timing?.builds?.length ? writeAnimations(timing, { ...animated, shapes: page.shapes, texts: page.texts, old, warn }) : []),
    ];
    const flags = (slide.showMasterShapes === false ? 0 : OF_MASTER.shapes) | (theme || colorMap ? 0 : OF_MASTER.scheme) | (slide.background ? 0 : OF_MASTER.background);
    return writeContainer(T.Slide, [
      writeRecord(T.SlideAtom, bytes('u4 u4 u4 u4 u4 u2 u2', ANY_LAYOUT, 0, 0, under?.master ?? masters.listed[0]!.id, notesId, flags, 0), { version: 2 }),
      writeShowInfo(transition, hidden, (sound, named) => objects.sound(sound, named)), page.drawing, writeScheme(sheet), ...(name ? [writeRecord(T.String, utf16(name), { instance: SLIDE_NAME })] : []),
      ...writeTags({ 10: added }), ...(theme ? [writeRoundTripOverride(theme, media)] : []), ...(colorMap ? [writeRoundTripOwnMap(colorMap)] : []),
      ...(timing && isBeyondTree(timing, page.texts) ? [writeRoundTripTiming(withBoxIds(timing, shapes, page.diagram), media, { write: (shape) => page.shapes.get(shape) ?? 0 })] : []), under?.reference,
    ]);
  }

  function writeNotes(slide: Slide, number: number): Uint8Array {
    const sheet = sheetOfNotes(presentation, slide), { shapes = [], background, showMasterShapes, colorMap } = slide.notes ?? {};
    const page = writePageShapes(shapes, { kind: 'notes', sheet, base: notesText.base, masterBackground: !background }, deck, backgroundOf(sheet));
    const flags = (showMasterShapes === false ? 0 : OF_MASTER.shapes) | (colorMap ? 0 : OF_MASTER.scheme) | (background ? 0 : OF_MASTER.background);
    return writeContainer(T.Notes, [writeRecord(T.NotesAtom, bytes('u4 u2 u2', number, flags, 0), { version: 1 }), page.drawing, writeScheme(sheet), ...(colorMap ? [writeRoundTripOwnMap(colorMap)] : [])]);
  }

  function writeNotesMaster(master: NotesMaster, kind: 'notesMaster' | 'handoutMaster'): number {
    const { textStyle } = master;
    const sheet: Sheet = { presentation, path: [kind], notesMaster: master, theme: entryOf(presentation.themes, master.theme) ?? first.theme, colorMap: master.colorMap };
    const page = writePageShapes(master.shapes, { kind, sheet, base: notesText.base }, deck, master.background satisfies Background | undefined);
    return parts.add(writeContainer(kind === 'notesMaster' ? T.Notes : T.Handout, [
      ...(kind === 'notesMaster' ? [writeRecord(T.NotesAtom, bytes('u4 u2 u2', 0, 0, 0), { version: 1 })] : []), page.drawing, writeScheme(sheet),
      writeRoundTripTheme(sheet.theme, media), writeRoundTripMap(sheet.colorMap),
      ...(kind === 'notesMaster' && textStyle ? [writeRoundTripStyles({ bodyStyle: textStyle }, media, T.RoundTripNotesTextStyles)] : []),
    ]));
  }

  // ---- the document, when all is known that its lists have to say ----

  const { handoutMaster } = presentation, notesMaster = presentation.notesMaster ?? (notes.length ? defaultNotesMaster(presentation) : undefined);
  const notesPart = notesMaster ? writeNotesMaster(notesMaster, 'notesMaster') : 0, handoutPart = handoutMaster ? writeNotesMaster(handoutMaster, 'handoutMaster') : 0;
  const rules = writeLineBreakRules(presentation.lineBreakRules);
  const macros = objects.macros(presentation.kept), nine = [...bullets.records(), ...rules.nine, ...objects.tips()];
  const { container, pictures } = writeGroupContainer(deck, { picturesAt: 0, menuColors: MENU_COLORS });
  const document = writeContainer(T.Document, [
    writeDocumentAtom(presentation, notesPart, handoutPart), objects.list(), writeEnvironment(deck.fonts, writeMasterStyle(TEXT.other, general), languagesOf(presentation), rules.old), objects.sounds(),
    writeContainer(T.DrawingGroup, [container]), writeList(LISTS.masters, masters.listed),
    writeContainer(T.List, [macros, ...(guides.length ? [writeGuides(guides, GUIDES_OF.slides)] : []), ...(notesGuides.length ? [writeGuides(notesGuides, GUIDES_OF.notes)] : []),
      ...writeTags({ 9: nine, 12: [writeRecord(T.RoundTripDocFlags, bytes('u1', 0))] })]),
    writeFooters(3), writeFooters(4), writeList(LISTS.slides, written), ...(notes.length ? [writeList(LISTS.notes, notes)] : []),
    ...(presentation.show ? [writeShow(presentation.show, customShows, colorsOn(first))] : []), ...(customShows.length ? [writeCustomShows(customShows, (id) => numbers.get(id))] : []),
    ...(Object.keys(presentation.tableStyles).length || presentation.defaultTableStyle ? [writeRoundTripTableStyles(presentation)] : []), writeRecord(T.EndDocument, new Uint8Array()),
  ]);
  const store = writeCustomXml(presentation.kept);
  if (store.length && password) warn({ message: 'Custom XML cannot be encrypted in this format: it can be read without the password' });
  return writeFile({ parts, document, lastSlide: written[0]?.id ?? 0, pictures, properties: presentation.properties, password, store });
}

const MENU_COLORS = [0x08000004, 0x08000001, 0x08000002, 0x100000f7]; // of fills, lines, shadows and depth: there are 8 colors here
const OF_MASTER = { shapes: 1, scheme: 2, background: 4 } as const, ANY_LAYOUT = 16, SLIDE_NAME = 3, LISTS = { slides: 0, masters: 1, notes: 2 } as const;

const writeList = (instance: number, entries: readonly { readonly part: number; readonly id: number }[]): Uint8Array =>
  writeContainer(T.SlideListWithText, entries.map(({ part, id }) => writeRecord(T.SlidePersistAtom, bytes('u4', part, NOT_IN_OUTLINE, 0, id, 0))), instance);
const NOT_IN_OUTLINE = 4;                  // its text is all with its shapes

// Which footers new slides get: none, for each slide has its own as shapes.
const writeFooters = (instance: number): Uint8Array => writeContainer(T.HeadersFooters, [writeRecord(T.HeadersFootersAtom, bytes('u2 u2', 13, 2))], instance);

function writeDocumentAtom({ width, height, notesWidth = 540, notesHeight = 720, firstSlideNumber = 1, hideTitleFooters, rtl }: Presentation, notesMaster: number, handoutMaster: number): Uint8Array {
  const ON_SCREEN = 0, CUSTOM = 6, isScreen = width === 720 && height === 540;
  return writeRecord(T.DocumentAtom, bytes(
    'u4 u4 u4 u4 u4 u4 u4 u4 u2 u2 u1 u1 u1 u1', units(width), units(height), units(notesWidth), units(notesHeight), 1, 2, notesMaster, handoutMaster,
    firstNumber(firstSlideNumber), isScreen ? ON_SCREEN : CUSTOM, 0, hideTitleFooters ? 1 : 0, rtl ? 1 : 0, 1,
  ), { version: 1 });
}

const latinOf = (style: ListStyle | undefined): string | undefined => style?.levels[0]?.character?.font?.latin;

// By number, 0 for none.
const languagesOf = ({ defaultText }: Presentation): readonly [language: number, eastAsian: number] => {
  const { language, languageEastAsian } = cascadeCharacter([defaultText], 0), numberOf = (tag: string | undefined): number => (tag === undefined ? undefined : languageId(tag)) ?? 0;
  return [numberOf(language), numberOf(languageEastAsian)];
};

// What holds for all text, as every file of PowerPoint has it, with the fonts that are used.
const writeEnvironment = (fonts: Fonts, style: Uint8Array, languages: readonly [language: number, eastAsian: number], rules: Uint8Array): Uint8Array => writeContainer(T.Environment, [
  rules, fonts.record(),
  writeRecord(T.TextCharDefaults, bytes('u4 u4', 0x400080, 0)), writeRecord(T.TextParagraphDefaults, concat([bytes('u2 u4', 0, 0x2e0800), bytes('u2 u4', 0, 2).subarray(0, 6)])),
  writeRecord(T.TextSpecialInfoDefaults, bytes('u4 u2 u2 u2', 7, 2, ...languages)), style,
]);
