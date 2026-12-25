// The styles that a page's paragraphs get: Word's names for what the elements of HTML mean, looking the way browsers show
// them, and in pages from Word its own styles, whose looks are in their style sheet.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { Style as Css, Styled, Styles } from '../../core/html/style.ts';
import type { XmlElement } from '../../core/package/xml.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { BUILT_IN_STYLES, TEMPLATE_STYLES } from '../built-in.ts';
import type { Style } from '../model.ts';
import { CODE_STYLES } from '../text/styles.ts';
import { characterOf, marginOf, nameOf, paragraphOf } from './look.ts';
import { cssLength } from '../../core/html/values.ts';

// What browsers do without being told. Of this only what is not in the styles below remains.
export const DEFAULTS = `
b, strong, th, h1, h2, h3, h4, h5, h6 { font-weight: bold } i, em, cite, dfn, var, address { font-style: italic }
u, ins { text-decoration: underline } s, strike, del { text-decoration: line-through } sup { vertical-align: super } sub { vertical-align: sub }
big { font-size: larger } small { font-size: smaller } mark { background-color: #ff0 } center, th, caption { text-align: center }
h1 { font-size: 24pt } h2 { font-size: 18pt } h3 { font-size: 14pt } h4 { font-size: 12pt } h5 { font-size: 10pt } h6 { font-size: 8pt }
pre, listing, xmp, plaintext { white-space: pre } pre, listing, xmp, plaintext, code, kbd, samp, tt { font-family: "Courier New"; font-size: 83.34% } pre *, code * { font-size: inherit }
textarea { white-space: pre-wrap } dd { margin-left: 30pt }`;

const spaced = { spaceBefore: 'auto', spaceAfter: 'auto' } as const;
const heading = (level: number, size: number): Style => ({
  type: 'paragraph', name: `heading ${level}`, basedOn: 'Normal', next: 'Normal', quick: true, priority: 9,
  paragraph: { ...spaced, keepWithNext: true, outlineLevel: level - 1 }, character: { bold: true, boldComplex: true, size, sizeComplex: size },
});
const { Normal, DefaultParagraphFont, TableNormal, NoList } = TEMPLATE_STYLES as Readonly<Record<string, Style>>;

const HTML_STYLES: Readonly<Record<string, Style>> = {
  NormalWeb: { type: 'paragraph', name: 'Normal (Web)', basedOn: 'Normal', priority: 99, unhideWhenUsed: true, paragraph: spaced },
  ...Object.fromEntries([24, 18, 14, 12, 10, 8].map((size, i) => [`Heading${i + 1}`, heading(i + 1, size)])),
  BlockText: { type: 'paragraph', name: 'Block Text', basedOn: 'Normal', priority: 99, unhideWhenUsed: true, paragraph: { ...spaced, indentStart: 30, indentEnd: 30 } },
  Caption: { type: 'paragraph', name: 'caption', basedOn: 'Normal', next: 'Normal', priority: 35, unhideWhenUsed: true, quick: true, paragraph: { align: 'center' } },
  ...CODE_STYLES,
  Hyperlink: { type: 'character', name: 'Hyperlink', basedOn: 'DefaultParagraphFont', priority: 99, unhideWhenUsed: true, character: { color: { rgb: '0000FF' }, underline: 'single' } },
};

// The classes that Word has for its own styles, where the words of the class are not those of the name.
const CLASSES: Readonly<Record<string, string>> = {
  MsoNormal: 'Normal', MsoHeader: 'header', MsoFooter: 'footer', MsoCaption: 'caption', MsoFootnoteText: 'footnote text', MsoEndnoteText: 'endnote text', MsoCommentText: 'annotation text',
  MsoFootnoteReference: 'footnote reference', MsoEndnoteReference: 'endnote reference', MsoCommentReference: 'annotation reference', MsoTof: 'table of figures', MsoPageNumber: 'page number', MsoHyperlink: 'Hyperlink',
};
function nameOfClass(names: string | undefined): string | undefined {
  const name = names?.split(/\s+/).find((each) => /^Mso[A-Z]/.test(each));
  if (!name) return undefined;
  const numbered = /^Mso(Heading|Toc|Index)(\d)$/.exec(name);
  if (numbered) return `${numbered[1]!.toLowerCase()} ${numbered[2]}`;
  return entryOf(CLASSES, name) ?? name.replace(/CxSp(?:First|Middle|Last)$/, '').slice(3).replace(/(?<=[a-z])(?=[A-Z\d])/g, ' ');
}

export class NamedStyles {
  readonly styles: Record<string, Style> = { Normal: Normal!, DefaultParagraphFont: DefaultParagraphFont!, TableNormal: TableNormal!, NoList: NoList! };
  readonly #css: Styles;
  readonly #isWords: boolean;
  readonly #known = new Map<string, string | undefined>();

  constructor(css: Styles, isWords: boolean) {
    [this.#css, this.#isWords] = [css, isWords];
  }

  // What everything on the page looks like.
  setNormal(character: CharacterProps, paragraph: ParagraphProps): void {
    this.styles['Normal'] = { ...Normal!, ...(Object.keys(character).length && { character }), ...(Object.keys(paragraph).length && { paragraph }) };
  }

  // One of those that the elements of HTML stand for, or that Word has.
  use(id: string): string {
    const { linked } = setEntry(this.styles, id, entryOf(this.styles, id) ?? entryOf(HTML_STYLES, id) ?? entryOf(BUILT_IN_STYLES, id)!), other = entryOf(BUILT_IN_STYLES, linked ?? '');
    if (linked !== undefined && other && !entryOf(this.styles, linked)) setEntry(this.styles, linked, other);
    return id;
  }

  link(): string {
    return (this.#isWords ? this.word(this.#css.of({ name: 'span', attributes: { class: 'MsoHyperlink' }, children: [] })) : undefined) ?? this.use('Hyperlink');
  }

  // The style that an element of a page from Word has.
  word({ element: { name, attributes }, own }: Styled): string | undefined {
    if (!this.#isWords && own['mso-style-name'] === undefined && !/\bMso[A-Z]/.test(attributes.class ?? '')) return undefined;
    const key = `${name} ${attributes.class ?? ''}`;
    if (!this.#known.has(key)) this.#known.set(key, this.#read({ name, attributes: attributes.class ? { class: attributes.class } : {}, children: [] }));
    return this.#known.get(key);
  }

  #read(bare: XmlElement): string | undefined {
    const { own, size } = this.#css.of(bare), title = /^h([1-6])$/.exec(bare.name)?.[1];
    const name = nameOf(own['mso-style-name'])?.split(',')[0] ?? nameOfClass(bare.attributes.class) ?? (title && this.#isWords ? `heading ${title}` : undefined);
    if (name === undefined) return undefined;
    const known = Object.keys(BUILT_IN_STYLES).find((id) => entryOf(BUILT_IN_STYLES, id)!.name.toLowerCase() === name.toLowerCase()), id = known ?? idOf(name), before = entryOf(this.styles, id);
    const type = bare.name === 'table' ? 'table' : /^(?:span|a|em|strong|b|i|code)$/.test(bare.name) ? 'character' : 'paragraph', parent = nameOf(own['mso-style-parent'])?.split(',')[0];
    if (type === 'table') return known === undefined ? undefined : this.use(id);
    if (before && id !== 'Normal' && !this.#isWords) return id;
    const isSaid = Object.keys(own).some((key) => !key.startsWith('mso-style')), look = type === 'paragraph' ? { paragraph: wordParagraph(own), character: characterOf(own, size, {}) } : { character: characterOf(own, size, {}) };
    if (!isSaid && known !== undefined) return this.use(id);
    const { basedOn = id === 'Normal' ? undefined : type === 'character' ? 'DefaultParagraphFont' : parent === undefined || entryOf(this.styles, idOf(parent)) === undefined ? 'Normal' : idOf(parent), ...rest }: Partial<Style> = entryOf(BUILT_IN_STYLES, id) ?? {};
    const { character: _, paragraph: _1, linked: _2, ...own_ } = rest;
    setEntry(this.styles, id, { ...own_, type, name: known ? entryOf(BUILT_IN_STYLES, known)!.name : name, ...(basedOn !== undefined && { basedOn }), ...look });
    return id;
  }
}

const idOf = (name: string): string => name.replace(/(?:^|[^\p{L}\p{N}]+)(\p{L}?)/gu, (_, letter: string) => letter.toUpperCase()) || 'Style';

export function wordParagraph(own: Css): ParagraphProps {
  const props = paragraphOf(own), before = marginOf(own, 'top'), after = marginOf(own, 'bottom'), start = cssLength(own[props.rtl ? 'margin-right' : 'margin-left']), end = cssLength(own[props.rtl ? 'margin-left' : 'margin-right']);
  return {
    ...props, ...(before !== undefined && { spaceBefore: before }), ...(after !== undefined && { spaceAfter: after }), ...(start && { indentStart: start }), ...(end && { indentEnd: end }),
  };
}
