// Reads a page: a file, what the clipboard has, or an MHT archive. walk.ts makes text of it that says everything about
// itself; settle.ts leaves out what its styles say anyway.
import type { DocumentProperties, ReadOptions } from '../../core/document/document.ts';
import { openPage } from '../../core/html/page.ts';
import { child, elements, textContent, type XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import type { RichText } from '../../core/text/text.ts';
import { createDocument, LETTER } from '../create.ts';
import type { WordDocument } from '../model.ts';
import { characterOf, languageOf, paragraphOf, shadingOf } from './look.ts';
import { Settler } from './settle.ts';
import { around, PageWalker } from './walk.ts';

export type ReadHtmlOptions = ReadOptions;

const SERIF = 'Times New Roman';
const DEFAULTS: CharacterProps = { font: { latin: SERIF, other: SERIF, eastAsian: SERIF, complex: SERIF }, size: 12, sizeComplex: 12 };

export function read(source: string | Uint8Array, _options: ReadHtmlOptions = {}): WordDocument {
  const page = openPage(source, ['supportFields']), { root } = page, walker = new PageWalker(page, isFromWord(root)), { styles, named, sections } = walker;
  const html = styles.of(root), body = styles.of(child(root, 'body') ?? root, html), language = languageOf(root.attributes.lang ?? root.attributes['xml:lang'] ?? body.element.attributes.lang);

  // What the page says of itself as a whole is its usual style.
  const { shading: _, highlight: _1, ...character } = { ...characterOf(html.own, html.size, {}), ...characterOf(body.own, body.size, {}) }, { pageBreakBefore: _2, ...paragraph }: ParagraphProps = { ...paragraphOf(html.own), ...paragraphOf(body.own) };
  named.setNormal(character, paragraph);
  if (walker.isWords) named.word(styles.of(NORMAL, body));

  const start = around(character, sections.width), content = walker.body(body, { ...start, around: { ...start.around, props: { ...start.around.props, ...paragraph } } });
  const last = walker.lastPage ?? (sections.has('') ? '' : undefined), section = last === undefined ? LETTER : { ...walker.section(last), ...(walker.start === 'continuous' && { start: walker.start }) };
  const background = shadingOf(body.own)?.fill ?? shadingOf(html.own)?.fill, { definitions: listDefinitions, lists } = walker.lists, { headers, comments, pictures } = walker;
  const bare = createDocument('', {
    section, styles: named.styles, defaults: { character: { ...DEFAULTS, ...language }, paragraph: {} }, listDefinitions, lists, media: pictures.media, properties: propertiesOf(root), ...(background && { background }),
  });

  const settler = new Settler(bare), settle = (text: RichText): RichText => settler.text(text);
  return {
    ...bare, body: settle(content), headers: Object.fromEntries(Object.entries(headers).map(([id, text]) => [id, settle(text)])),
    comments: Object.fromEntries(Object.entries(comments).map(([id, comment]) => [id, { ...comment, content: settle(comment.content) }])),
  };
}
const NORMAL: XmlElement = { name: 'p', attributes: { class: 'MsoNormal' }, children: [] };

// Word says so, and else its own names tell.
function isFromWord(root: XmlElement): boolean {
  if (Object.values(root.attributes).includes('urn:schemas-microsoft-com:office:word')) return true;
  for (const { attributes: { name = '', content = '' } } of elements(child(root, 'head'), 'meta')) if (/^(?:generator|progid)$/i.test(name) && /microsoft word|word\.document/i.test(content)) return true;
  return false;
}

const PROPERTIES: Readonly<Record<string, keyof DocumentProperties>> = {
  author: 'author', keywords: 'keywords', description: 'description', subject: 'subject', generator: 'application', classification: 'category', changedby: 'lastAuthor', created: 'created', changed: 'modified', 'dcterms.created': 'created', 'dcterms.modified': 'modified',
};
function propertiesOf(root: XmlElement): DocumentProperties {
  const head = child(root, 'head'), title = textContent(child(head, 'title')).replace(/\s+/g, ' ').trim(), found: Record<string, string> = {};
  for (const { attributes: { name = '', content = '' } } of elements(head, 'meta')) {
    const key = PROPERTIES[name.toLowerCase()], value = content.trim();
    if (key && value && !(/^(?:created|modified)$/.test(key) && !/^\d{4}-\d\d-\d\d/.test(value))) found[key] ??= value;
  }
  return { ...(title && { title }), ...found };
}
