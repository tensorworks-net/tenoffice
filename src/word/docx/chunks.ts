// Files within the file (w:altChunk, §17.17.2.1): HTML, RTF, plain text or whole Word documents, which report generators put
// where their text belongs. Word brings that text in when it opens the file, and writes it like any other from then on. What
// it makes of each kind was seen in files that Word 365 saved.
import { DocumentError, type ReadOptions } from '../../core/document/document.ts';
import { entryOf } from '../../core/entries.ts';
import { parseReference } from '../../core/package/references.ts';
import { sniff } from '../../core/package/sniff.ts';
import { child, parseXml } from '../../core/package/xml.ts';
import { omit, textsIn } from '../../core/text/edit/index.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { embedded, embeds, isParagraph, paragraph, type Block, type Embed, type Paragraph, type RichText } from '../../core/text/text.ts';
import { onlyNeeded, rewrite } from '../edit/clipboard/content.ts';
import { Host } from '../edit/clipboard/host.ts';
import { allowedAt } from '../edit/clipboard/paste.ts';
import type { RawEmbed, Style, WordDocument } from '../model.ts';
import { resolveParagraph, resolveRun, styleSheet } from '../resolve/index.ts';
import { characterDifference, completeResolved, completeRun, paragraphDifference } from '../rtf/absolute.ts';
import { isOn } from './codec.ts';
import { NONE } from './flow.ts';

// How deep a file lies within files, and how many paragraphs more may be brought in again that have been before: ten files in
// one another that each have the next one ten times would have billions.
export interface Within { readonly depth: number; readonly left: { count: number } }
const DEEPEST = 10, MOST = 100_000;

// The document with the text of these files in its place. What cannot be read stays as it is.
export async function withChunks(document: WordDocument, options: ReadOptions, within: Within = { depth: 0, left: { count: MOST } }): Promise<WordDocument> {
  const { body, headers, comments, kept } = document, texts = { body, headers, comments }, parts = kept?.parts ?? {};
  const sources = new Map<string, Source | undefined>(), brought = new Set<Source>(), staying = new Set<string>(), found = new Map<Block, readonly Block[]>(), host = new Host(document);
  for (const { path, text } of textsIn(texts)) {
    for (const block of text.blocks) {
      if (!isChunk(block)) continue;
      const { name, keepLook } = anchorOf(block), part = entryOf(parts, name);
      if (part && !sources.has(name)) sources.set(name, await readSource(part, name, options, within));
      const source = sources.get(name);
      if (source && brought.has(source)) within.left.count -= source.size;
      if (!source || within.left.count < 0) {
        staying.add(name);
        continue;
      }
      brought.add(source);
      found.set(block, allowedAt(path, host.take(keepLook ? source.document : withLook(source, document), keepLook)).blocks);
    }
  }
  const put = <T>(value: T): T => rewrite(value, (value) => {
    const { blocks } = value as Partial<RichText>;
    return Array.isArray(blocks) && blocks.some((block) => found.has(block)) ? { ...value, blocks: blocks.flatMap((block: Block) => found.get(block) ?? [block]) } : value;
  }) as T;
  const { kept: _, ...rest } = host.document, left = Object.entries(parts).filter(([name]) => !sources.has(name) || staying.has(name));
  return { ...rest, body: put(body), headers: put(rest.headers), comments: put(rest.comments), ...(kept && left.length && { kept: { ...kept, parts: Object.fromEntries(left) } }) };
}

const isChunk = (block: Block): block is Block & RawEmbed => block.type === 'raw' && (block as RawEmbed).xml.startsWith('<w:altChunk');

// The part it leads to, and whether styles that are called the same here and there both stay.
function anchorOf({ xml }: RawEmbed): { readonly name: string; readonly keepLook: boolean } {
  const element = child(parseXml(`<kept>${xml}</kept>`), 'w:altChunk')!, matchSrc = child(child(element, 'w:altChunkPr'), 'w:matchSrc');
  return { name: parseReference(element.attributes['r:id'] ?? '')?.target ?? '', keepLook: matchSrc !== undefined && isOn(matchSrc.attributes['w:val']) };
}

// ---- reading them ----

interface Kind {
  readonly read: (data: Uint8Array, options: ReadOptions, within: Within) => Promise<WordDocument>;
  readonly look?: 'word' | 'plain' | 'typewriter'; // what Word says of the text itself, because the styles here say something else
}
interface Source { readonly document: WordDocument; readonly look: Kind['look']; readonly size: number } // in paragraphs and tables

const WORD: Kind = { read: async (data, options, within) => (await import('./read.ts')).read(data, options, within), look: 'word' };
const XML_2003: Kind = { read: async (data, options) => (await import('../wordml/read.ts')).read(data, options), look: 'word' };
const HTML: Kind = { read: async (data, options) => (await import('../html/read.ts')).read(data, options), look: 'plain' };
const RTF: Kind = { read: async (data, options) => (await import('../rtf/read.ts')).read(data, options), look: 'plain' };
// Word takes CR and LF for a paragraph each, and has an empty one after the last (its PDF of word-imported-text.docx).
const TEXT: Kind = {
  async read(data, options) {
    const [{ read }, { decodeFile }] = await Promise.all([import('../text/read.ts'), import('../../core/package/encoding.ts')]);
    return read(new TextEncoder().encode(`\ufeff${decodeFile(data).text.replace(/\r\n/g, '\n\n').replace(/\n$/, '\n\n')}`), options);
  },
  look: 'typewriter',
};

const BY_TYPE: Readonly<Record<string, Kind>> = { 'text/html': HTML, 'application/xhtml+xml': HTML, 'message/rfc822': HTML, 'text/plain': TEXT, 'application/rtf': RTF, 'text/rtf': RTF };
const BY_CONTENT: Readonly<Record<string, Kind>> = { docx: WORD, docm: WORD, dotx: WORD, dotm: WORD, 'flat-docx': WORD, 'xml-word2003': XML_2003, html: HTML, mht: HTML, rtf: RTF, txt: TEXT };

// Text may look like anything, so there the type counts that the file gives. That a file is a Word document is certain.
function kindOf(type: string, data: Uint8Array): Kind | undefined {
  const byContent = entryOf(BY_CONTENT, sniff(data)?.format ?? '');
  return byContent === WORD ? WORD : entryOf(BY_TYPE, type.toLowerCase().split(';')[0]!.trim()) ?? byContent;
}

async function readSource({ type, data }: { readonly type: string; readonly data: Uint8Array }, where: string, { onWarning }: ReadOptions, { depth, left }: Within): Promise<Source | undefined> {
  const kind = kindOf(type, data);
  try {
    if (!kind) throw new DocumentError('unsupported', `${type || 'its type'} is not known here`);
    if (depth >= DEEPEST) throw new DocumentError('damaged', 'files lie too deep within files');
    const document = onlyNeeded(await kind.read(data, onWarning ? { onWarning } : {}, { depth: depth + 1, left }));
    return { look: kind.look, document, size: [...textsIn(document.body)].reduce((sum, { text }) => sum + text.blocks.length, 1) };
  } catch (error) {
    if (!(error instanceof DocumentError)) throw error;
    onWarning?.({ message: `What is to be put into the text could not be read: ${error.message}`, where });
    return undefined;
  }
}

// ---- how they look ----

// Pages and RTF do not know of the usual style here, and in a Word document those that are called the same may look otherwise. What
// theirs says otherwise, Word says of each paragraph that has it, and in the styles that come along and are based on it. Seen in its
// PDFs of word-imported-styles.docx and word-stops-imported.docx: it leaves out text that has a style of its own and the last mark,
// and a document of several sections, which takes on the look of the one that it comes into.
function withLook({ document: source, look }: Source, document: WordDocument): WordDocument {
  if (!look || (look === 'word' && source.body.blocks.some((block) => isParagraph(block) && block.props.section))) return source;
  const { chain } = styleSheet(source), last = look === 'word' ? source.body.blocks.at(-1) : undefined, looks = new Map<string | undefined, Look | undefined>();
  const over = (character: CharacterProps, own: CharacterProps = NONE, styled: readonly Style[] = []): CharacterProps => {
    const below = omit(character, ...styled.flatMap(({ character = NONE }) => Object.keys(character) as (keyof CharacterProps)[])), font = { ...below.font, ...own.font };
    return { ...below, ...own, ...(Object.keys(font).length && { font }) };
  };
  // Of a style that is not taken along, because there is one here for it.
  const lookOf = (style: string | undefined): Look | undefined => {
    if (looks.has(style)) return looks.get(style);
    const there = style === undefined ? undefined : entryOf(source.styles, style), isUsual = style === undefined || there?.default === true;
    const here = look === 'word' && there && !isUsual ? Object.entries(document.styles).find(([, style]) => isCalled(style, there))?.[0] : undefined;
    const result = look === 'typewriter' ? { character: { font: TYPEWRITER }, paragraph: NONE } : isUsual || here !== undefined ? differenceOf([source, style], [document, here]) : undefined;
    looks.set(style, result);
    return result;
  };
  const known = new WeakMap<Look, WeakMap<CharacterProps, CharacterProps>>(), run = (at: Look, own: CharacterProps): CharacterProps => {
    if (look === 'word' && own.style !== undefined) return own;
    if (!known.has(at)) known.set(at, new WeakMap());
    const runs = known.get(at)!, result = runs.get(own) ?? over(at.character, own, chain(own.style));
    runs.set(own, result);
    return result;
  };
  const body = rewrite(source.body, (value) => {
    const { type, props, content, mark } = value as unknown as Paragraph, at = type === 'paragraph' && content ? lookOf(props.style) : undefined;
    if (!at) return value;
    return { ...value, props: value === last as unknown ? props : { ...at.paragraph, ...props }, content: content.map((inline) => ({ ...inline, props: run(at, inline.props) })), mark: run(at, mark ?? NONE) };
  }) as RichText;
  if (look === 'typewriter') return { ...source, body };
  const styles = Object.fromEntries(Object.entries(source.styles).map(([id, style]) => {
    const at = style.type === 'paragraph' && !style.default && !lookOf(id) ? lookOf(style.basedOn) : undefined;
    return [id, at ? { ...style, paragraph: { ...at.paragraph, ...style.paragraph }, character: over(at.character, style.character) } : style];
  }));
  return { ...source, body, styles };
}
interface Look { readonly character: CharacterProps; readonly paragraph: ParagraphProps }
const isCalled = ({ type, name }: Style, other: Style): boolean => type === other.type && name.toLowerCase() === other.name.toLowerCase();
const TYPEWRITER = { latin: 'Courier New', other: 'Courier New', complex: 'Courier New' };

// What a style of one document says that another's does not. Languages and the fonts of other scripts are not said.
function differenceOf(...styles: readonly [there: readonly [WordDocument, string | undefined], here: readonly [WordDocument, string | undefined]]): Look {
  const [wanted, below] = styles.map(([document, style]) => {
    const props = style === undefined ? NONE : { style }, paragraph = resolveParagraph(document, props);
    return { paragraph: completeResolved(paragraph.props), character: completeRun(resolveRun(document, NONE, paragraph).props) };
  }) as [Look, Look];
  const { font, language: _, languageEastAsian: _1, languageComplex: _2, ...rest } = characterDifference(wanted.character, below.character), { latin, other } = font ?? {};
  return {
    character: { ...rest, ...((latin ?? other) !== undefined && { font: { ...(latin !== undefined && { latin }), ...(other !== undefined && { other }) } }) },
    paragraph: paragraphDifference(wanted.paragraph, below.paragraph),
  };
}
