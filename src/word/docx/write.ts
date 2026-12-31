// Writes a WordprocessingML file, the way Word itself would name and arrange its parts.
import * as charts from '../../core/chart/chartml/part.ts';
import type { KeptPart, WriteOptions } from '../../core/document/document.ts';
import { customXmlParts } from '../../core/document/custom-xml.ts';
import { separateKeptParts, writeKeptParts } from '../../core/document/kept.ts';
import { writeProperties } from '../../core/document/ooxml-properties.ts';
import { forPart } from '../../core/drawing/ooxml/context.ts';
import { writeTheme } from '../../core/drawing/ooxml/theme.ts';
import { entryOf } from '../../core/entries.ts';
import { Package } from '../../core/package/opc.ts';
import { decodeXml, scanXml, xml, XmlError } from '../../core/package/xml.ts';
import type { RichText } from '../../core/text/text.ts';
import type { Note, WordDocument } from '../model.ts';
import { withPlainLevels } from '../resolve/levels.ts';
import { spreadNotes } from '../sections.ts';
import { writeBackground } from './background.ts';
import { writeContext, type WriteContext } from './context.ts';
import { writeFonts } from './fonts.ts';
import { commentNumbers, commentsAt, firstNote, writeComments, writeNotes } from './notes.ts';
import { writeNumbering } from './numbering.ts';
import { addPart, isFixedPart, MAIN, PARTS, setPart, STORY_TYPES, type PartKind } from './parts.ts';
import { writeSection } from './section.ts';
import { writeSettings } from './settings.ts';
import { withStoredSources, writeSources } from './sources.ts';
import { writeStyles } from './styles.ts';
import { TextWriter } from './write-text.ts';

export interface Target {
  readonly type: string;                   // of the main part
  readonly macros: boolean;
  readonly diagram?: WriteContext['diagram'] | undefined; // see `findDiagrams`
  readonly onWarning?: WriteOptions['onWarning'];
}

export const write = (document: WordDocument, target: Target): Promise<Uint8Array<ArrayBuffer>> => writePackage(document, target).writeAside();

const MACROS = /vbaProject|vbaData|\.macroEnabled|keyMapCustomizations|attachedToolbars/i;

// These optional parts are normally copied byte for byte. Keep damaged originals in the model, but
// never put unreadable Word settings, glossary entries or controls back into a newly written document.
const OPTIONAL_XML = /\.(?:wordprocessingml\.(?:document\.glossary|settings|webSettings)|activeX)\+xml$/i;
const checked = new WeakMap<Uint8Array, string | false>();
function usable({ type, data, relationships }: KeptPart, document: WordDocument): boolean {
  if (!OPTIONAL_XML.test(type)) return true;
  let result = checked.get(data);
  if (result === undefined) {
    let root: string | undefined;
    try {
      scanXml(decodeXml(data), {
        open(name, attributes) {
          if (/["'<>]/.test(name)) throw new XmlError('Bad element name');
          root ??= attributes['r:id'] ?? '';
        },
        close() {},
      });
      result = root ?? false;
    } catch (error) {
      if (!(error instanceof XmlError)) throw error;
      result = false;
    }
    checked.set(data, result);
  }
  if (result === false) return false;
  if (!result || !/\.activeX\+xml$/i.test(type)) return true;
  const binary = relationships?.find(({ id }) => id === result);
  return !!binary && (binary.external || Object.hasOwn(document.kept!.parts, binary.target) || Object.values(document.media).some(({ name }) => name === binary.target));
}

export function writePackage(given: WordDocument, { type, macros, diagram, onWarning }: Target): Package {
  const document = spreadNotes(withPlainLevels(given)), file = new Package();
  const parts = document.kept?.format === 'docx' ? Object.fromEntries(Object.entries(document.kept.parts).filter(([name, part]) => {
    if (!macros && MACROS.test(part.type)) return false;
    if (usable(part, document)) return true;
    onWarning?.({ message: 'A damaged optional Word part was left out', where: name });
    return false;
  })) : document.kept?.format === 'doc' ? customXmlParts(withStoredSources(document)) : {};
  const kept = separateKeptParts(parts, isFixedPart);
  const context = writeContext(file, MAIN, document, kept.place, { charts, ...(diagram && { diagram }) });
  file.relate('', 'officeDocument', MAIN);
  writeKeptParts(kept.parts, file, context.place, (source) => source === MAIN ? MAIN : context.place(source));
  if (document.bibliography && document.kept?.format !== 'doc') writeSources(document.bibliography, file);

  // The text first, for that is what the other parts are about. Notes are taken in as they are met.
  const notes: Record<Note['type'], Note[]> = { footnote: [], endnote: [] }, comments = commentNumbers(document), placed = new Set<string>(), bookmarks = new Set<string>(), { noteSeparators } = document;
  const note = (found: Note): number => notes[found.type].push(found) - 1 + firstNote(noteSeparators?.[found.type]);
  const writerFor = (part: string, hasNotes = true) => (texts: readonly RichText[]): TextWriter => new TextWriter(texts, forPart(context, part), { comments, placed, bookmarks, note: hasNotes ? note : undefined });
  const { body, section } = document;
  const main = writerFor(MAIN)([body]), content = main.text(body);
  const root = xml('w:document', null,
    writeBackground(document, context),
    xml('w:body', null, content, writeSection(section, 'w:sectPr', main.context)));
  setPart(file, MAIN, type, root);

  const add = (kind: PartKind, make: (own: WriteContext) => ReturnType<typeof xml> | undefined): void => {
    const element = make(forPart(context, kind.name));
    if (element) addPart(file, kind, element);
  };
  for (const [key, part] of context.stories) {
    const [kind, id] = [key.slice(0, key.indexOf(':')) as 'header' | 'footer', key.slice(key.indexOf(':') + 1)], text = entryOf(document.headers, id);
    setPart(file, part, STORY_TYPES[kind], xml(kind === 'header' ? 'w:hdr' : 'w:ftr', null, text ? writerFor(part, false)([text]).text(text) : xml('w:p')));
  }
  const separators: Record<Note['type'], readonly number[]> = { footnote: [], endnote: [] };
  for (const type of ['footnote', 'endnote'] as const) {
    if (!notes[type].length && !noteSeparators?.[type]) continue;
    const kind = PARTS[`${type}s`], all = writeNotes(type, notes[type], noteSeparators?.[type], writerFor(kind.name, false));
    separators[type] = all.separators;
    add(kind, () => all.root);
  }
  const commented = commentsAt(document.comments, placed);
  const written = writeComments(commented, document.styles, comments, writerFor(PARTS.comments.name, false)(commented.map(([, comment]) => comment.content)));
  if (written) for (const [key, element] of Object.entries(written)) if (element.children.length) add(PARTS[key as keyof typeof written], () => element);

  add(PARTS.styles, (own) => writeStyles(document, own, onWarning));
  add(PARTS.numbering, (own) => writeNumbering(document, own));
  add(PARTS.settings, (own) => writeSettings(document, separators, own));
  add(PARTS.fontTable, (own) => document.fonts && writeFonts(document.fonts, document.media, own));
  file.set(PARTS.theme.name, PARTS.theme.type, writeTheme(document.theme, forPart(context, PARTS.theme.name)));
  file.relate(MAIN, 'theme', PARTS.theme.name);
  writeProperties(file, context.stores.properties); // the last, for controls in the text may have changed them
  return file;
}
