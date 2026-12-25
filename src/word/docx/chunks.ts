// Files within the file (w:altChunk, §17.17.2.1): HTML, RTF, plain text or whole Word documents, which report generators put
// where their text belongs. Word brings that text in when it opens the file, and writes it like any other from then on. What
// it makes of each kind was seen in files that Word 365 saved.
import { DocumentError, type ReadOptions } from '../../core/document/document.ts';
import { applyAll } from '../../core/document/op.ts';
import { parseReference } from '../../core/package/references.ts';
import { sniff } from '../../core/package/sniff.ts';
import { child, parseXml } from '../../core/package/xml.ts';
import { omit, textsIn } from '../../core/text/edit/index.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { embedded, embeds, isParagraph, paragraph, type Block, type Paragraph, type RichText } from '../../core/text/text.ts';
import { adapt } from '../edit/clipboard/adapt.ts';
import { needsOf, pick, rewrite } from '../edit/clipboard/content.ts';
import { allowedAt } from '../edit/clipboard/paste.ts';
import type { BookmarkStart, RawEmbed, WordDocument } from '../model.ts';
import { resolveParagraph, resolveRun, styleSheet } from '../resolve/index.ts';
import { characterDifference, completeResolved, completeRun, paragraphDifference } from '../rtf/absolute.ts';
import { NONE } from './flow.ts';
import { isOn } from './values.ts';

// How deep files may lie within files, and how many there may be in all: a file can hold itself.
export interface Within { readonly depth: number; readonly left: { count: number } }
const DEEPEST = 10, MOST = 10_000;

interface Kind {
  readonly read: (data: Uint8Array, options: ReadOptions, within: Within) => Promise<WordDocument>;
  readonly look?: (source: WordDocument, document: WordDocument) => Look; // of its own, that Word says beside that of the styles here
}
interface Look { readonly character: CharacterProps; readonly paragraph: ParagraphProps; readonly everywhere?: boolean }

const WORD: Kind = { read: async (data, options, within) => (await import('./read.ts')).read(data, options, within) };
const HTML: Kind = { read: async (data, options) => (await import('../html/index.ts')).html.read(data, options), look: plainLook };
const RTF: Kind = { read: async (data, options) => (await import('../rtf/index.ts')).rtf.read!(data, options), look: plainLook };
const TEXT: Kind = {
  read: async (data, options) => (await import('../text/index.ts')).text.read(data, options),
  look: () => ({ character: { font: { latin: 'Courier New', other: 'Courier New', complex: 'Courier New' } }, paragraph: NONE, everywhere: true }),
};
const KINDS: Readonly<Record<string, Kind>> = {
  'text/html': HTML, 'application/xhtml+xml': HTML, 'message/rfc822': HTML, 'text/plain': TEXT, 'application/rtf': RTF, 'text/rtf': RTF,
  // What is found by looking inside, where the type says no more than that it is XML or a package.
  html: HTML, mht: HTML, txt: TEXT, rtf: RTF, docx: WORD, docm: WORD, dotx: WORD, dotm: WORD, 'flat-docx': WORD,
  'xml-word2003': { read: async (data, options) => (await import('../wordml/index.ts')).wordml.read!(data, options) },
};
const kindOf = (type: string, data: Uint8Array): Kind | undefined => {
  const key = [type.toLowerCase().split(';')[0]!.trim(), sniff(data)?.format ?? ''].find((key) => Object.hasOwn(KINDS, key));
  return key === undefined ? undefined : KINDS[key];
};

const isChunk = (block: Block): block is Block & RawEmbed => block.type === 'raw' && (block as RawEmbed).xml.startsWith('<w:altChunk');

// The document with the text of these files in their place. What cannot be read stays as it is.
export async function withChunks(document: WordDocument, options: ReadOptions, within: Within = { depth: 0, left: { count: MOST } }): Promise<WordDocument> {
  const { body, headers, comments, kept } = document, texts = { body, headers, comments }, parts = { ...kept?.parts };
  const read = new Map<string, WordDocument | undefined>(), blocks = new Map<string, readonly Block[]>(), used = new Set<string>(), staying = new Set<string>();
  // Of the text, only the bookmarks matter for bringing others in: of two with one name the first stays.
  const marks = bookmarksOf(texts);
  let host: WordDocument = document;

  const bring = async (xml: string): Promise<{ readonly part?: string; readonly source?: WordDocument; readonly look?: Look; readonly keepLook: boolean }> => {
    const element = parseXml(`<kept>${xml}</kept>`).children[0] as ReturnType<typeof parseXml>, keepLook = isOn(child(child(element, 'w:altChunkPr'), 'w:matchSrc'));
    const { target: part = '', external } = parseReference(element.attributes['r:id'] ?? '') ?? {}, file = external ? undefined : parts[part];
    if (!file) return { keepLook };
    const kind = kindOf(file.type, file.data);
    if (!read.has(part)) read.set(part, await attempt(kind, file.data, part));
    const source = read.get(part);
    return { part, keepLook, ...(source && { source, ...(kind?.look && { look: kind.look(source, document) }) }) };
  };
  const attempt = async (kind: Kind | undefined, data: Uint8Array, where: string): Promise<WordDocument | undefined> => {
    const warn = (message: string): undefined => void options.onWarning?.({ message, where });
    if (within.depth >= DEEPEST) return warn('Files lie too deep within files');
    if (!kind) return warn('What is to be put into the text is of a kind that is not known here');
    try {
      const { onWarning } = options;
      return onlyNeeded(await kind.read(data, onWarning ? { onWarning } : {}, { ...within, depth: within.depth + 1 }));
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      return warn(`What is to be put into the text could not be read: ${error.message}`);
    }
  };

  const places: { readonly block: Block & RawEmbed; readonly blocks: readonly Block[] }[] = [];
  for (const { path, text } of textsIn(texts)) {
    for (const block of text.blocks) {
      if (!isChunk(block)) continue;
      const { part, source, look, keepLook } = await bring(block.xml);
      if (!source || --within.left.count < 0) {
        if (part !== undefined) staying.add(part);
        continue;
      }
      const { body, ops } = adapt({ ...host, body: { blocks: [paragraph(marks.map((mark) => embedded(mark)))] } }, look && !keepLook ? withLook(source, look) : source, keepLook);
      host = applyAll(host, ops);
      marks.push(...bookmarksOf(body));
      places.push({ block, blocks: allowedAt(path, body).blocks });
      used.add(part!);
    }
  }
  const inPlace = new Map<string, (readonly Block[])[]>();
  for (const { block, blocks } of places) inPlace.set(block.xml, [...(inPlace.get(block.xml) ?? []), blocks]);
  return host;
}
