// A document that takes in the text of many others: what they bring along is added to the same objects, for there may be
// thousands, and of the text that is here only the bookmarks matter to them: of two with one name the first stays.
import type { SetOp } from '../../../core/document/op.ts';
import { embedded, embeds, paragraph, type Embed, type RichText } from '../../../core/text/text.ts';
import { textsIn } from '../../../core/text/edit/index.ts';
import type { WordDocument } from '../../model.ts';
import { adapt } from './adapt.ts';

export class Host {
  readonly document: WordDocument;         // with its text as it was
  readonly #headers = new Map<RichText, string>();
  readonly #marks: Embed[];

  constructor(document: WordDocument) {
    const { body, headers, comments, styles, lists, listDefinitions, media } = document;
    this.document = { ...document, headers: { ...headers }, comments: { ...comments }, styles: { ...styles }, lists: { ...lists }, listDefinitions: { ...listDefinitions }, media: { ...media } };
    this.#marks = bookmarksOf({ body, headers, comments });
    for (const [id, text] of Object.entries(headers)) this.#headers.set(text, id);
  }

  // The text of a document, fit to be put in here. The lists `anew` do not count on from the same ones here.
  take(from: WordDocument, keepLook: boolean, anew?: ReadonlySet<string>): RichText {
    const { body, ops } = adapt({ ...this.document, body: { blocks: [paragraph(this.#marks.map((mark) => embedded(mark)))] } }, from, keepLook, { headers: this.#headers, anew });
    for (const { path: [part, id], set } of ops as readonly SetOp[]) (this.document[part as keyof WordDocument] as Record<string, unknown>)[id!] = set;
    this.#marks.push(...bookmarksOf(body));
    return body;
  }
}

const bookmarksOf = (texts: unknown): Embed[] => [...textsIn(texts)].flatMap(({ text }) => [...embeds(text)].flatMap(({ embed }) => (embed.type === 'bookmarkStart' ? [embed] : [])));
