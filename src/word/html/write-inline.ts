// The text of a paragraph as HTML. Pieces that share a link, a tracked change or a formatting that HTML has an element for
// stand in one element together, the one that goes on for longest outside.
import { entryOf } from '../../core/entries.ts';
import { html } from '../../core/html/write.ts';
import { symbolText } from '../../core/fonts/symbols.ts';
import { safeLink } from '../../core/links.ts';
import { toLatex } from '../../core/math/latex/index.ts';
import { toLinear } from '../../core/math/linear/write.ts';
import { toMathML } from '../../core/math/mathml/index.ts';
import { equationIn } from '../../core/math/omml.ts';
import { isElement, parseXml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import type { CharacterProps, Hyperlink, Revision } from '../../core/text/properties.ts';
import { isParagraph, type Inline, type RichText } from '../../core/text/text.ts';
import { linkOf } from '../fields/instruction.ts';
import type { BookmarkStart, FieldStart, InlineDrawing, MathEmbed, Note, Ruby, WordEmbed } from '../model.ts';
import { resolveRun, type ResolvedParagraph, type ResolvedRun } from '../resolve/index.ts';
import { hrefOf } from './links.ts';
import type { Page } from './write.ts';
import { behindCss, characterCss, different, fontOfCode, underlineCss, USUAL_TEXT, written, type Css } from './write-look.ts';

interface Wrapper {
  readonly tag: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly key: string;
}
interface Piece {
  readonly nodes: readonly XmlNode[];
  readonly wrappers: readonly Wrapper[];
}

const wrapper = (tag: string, attributes: Readonly<Record<string, string>> = {}): Wrapper => ({ tag, attributes, key: `${tag} ${JSON.stringify(attributes)}` });
const styled = (css: Css): Readonly<Record<string, string>> => (Object.keys(css).length ? { style: written(css) } : {});
export const CODE_RUN = /^(?:html ?(?:code|keyboard|sample|typewriter)|(?:inline|source|verbatim)[ _-]?(?:code|char)?|code(?:[ _-]?char)?)$/i;

export interface InlineOptions {
  readonly around: Css;                    // what the text takes over from its paragraph
  readonly isCode?: boolean;               // it stands in a `pre`
}

export class InlineWriter {
  readonly #page: Page;
  #links: (Hyperlink | undefined)[] = [];  // of the fields that are open: a link may go on in the next paragraph
  #codes = 0;                              // how many of them are in the instruction of another

  constructor(page: Page) {
    this.#page = page;
  }

  write(content: readonly Inline[], paragraph: ResolvedParagraph, options: InlineOptions): XmlNode[] {
    return nest(content.flatMap((inline) => this.#piece(inline, paragraph, options)));
  }

  #piece({ text, embed, props }: Inline, paragraph: ResolvedParagraph, options: InlineOptions): Piece[] {
    const run = resolveRun(this.#page.document, props, paragraph);
    if (embed) this.#field(embed as WordEmbed);
    if (run.props.hidden || this.#codes) return [];
    const nodes = text === undefined ? this.#embed(embed as WordEmbed, run, paragraph, options) : this.#text(run.props.font?.symbol ? symbolText(run.props.font.symbol, text) : text);
    if (!nodes.length) return [];
    return [{ nodes, wrappers: text === undefined && embed!.type === 'bookmarkStart' ? [] : this.#wrappers(run, props, options, text) }];
  }

  #field(embed: WordEmbed): void {
    if (embed.type === 'fieldStart') this.#links.push(linkOf((embed as FieldStart).instruction));
    else if (embed.type === 'fieldEnd') this.#links.pop();
  }

  // Tabs and breaks. Spaces that a browser would not show are why a paragraph is `pre-wrap`, see blocks.ts.
  #text(text: string): XmlNode[] {
    return text.split(/([\v\f\x0e])/).flatMap((part): XmlNode[] => {
      if (part === '\v') return [html('br')];
      if (part === '\f' || part === '\x0e') return [html('br', this.#page.isPlain ? null : { style: part === '\f' ? 'page-break-before:always' : 'break-before:column;mso-column-break-before:always' })];
      return part ? [part] : [];
    });
  }

  #wrappers({ props, style }: ResolvedRun, own: CharacterProps, { around, isCode }: InlineOptions, text: string | undefined): Wrapper[] {
    const { document, colors, isPlain } = this.#page, result: Wrapper[] = [], link = own.link ?? props.link ?? this.#links.findLast(Boolean), isDrawing = text === undefined;
    const css: Css = characterCss({ props, style }, colors, text), { color, ...rest } = css, isUnderlined = style.underline !== undefined, isStruck = style.strike !== undefined;
    const isBold = css['font-weight'] === 'bold', isItalic = css['font-style'] === 'italic', isBoldAround = around['font-weight'] === 'bold', isItalicAround = around['font-style'] === 'italic';
    const name = props.style === undefined ? undefined : entryOf(document.styles, props.style)?.name, code = !isCode && name !== undefined && CODE_RUN.test(name);

    // One that may not be followed looks as it did, and is text.
    const leads = link && hrefOf(link), href = leads ? safeLink(leads) : undefined;
    if (link && href !== undefined) {
      // Browsers have a color of their own for links, and a line below.
      const look: Css = isPlain || isDrawing ? {} : { ...(color !== undefined && color !== '#0000ff' ? { color } : color === undefined ? { color: around['color'] ?? '#000000' } : {}), ...(!isUnderlined && { 'text-decoration': 'none' }) };
      result.push(wrapper('a', { href, ...(link.tooltip && { title: link.tooltip }), ...(link.target && { target: link.target, ...(link.target === '_blank' && { rel: 'noopener' }) }), ...styled(look) }));
    }
    for (const [tag, change] of [['ins', own.inserted ?? own.movedTo], ['del', own.deleted ?? own.movedFrom]] as const) if (change) result.push(wrapper(tag, revisionOf(change)));
    if (isDrawing) return result;

    // Bold and slanted have elements, but that something is not bold where all else is has none.
    const look: Css = isPlain ? {} : different({
      ...(href === undefined ? css : rest), 'font-weight': isBoldAround && !isBold ? 'normal' : around['font-weight'] ?? 'normal', 'font-style': isItalicAround && !isItalic ? 'normal' : around['font-style'] ?? 'normal',
      ...(href !== undefined && around['color'] !== undefined && { color: around['color'] }),
    }, around, USUAL_TEXT);
    const lines: Css = isPlain ? {} : underlineCss(props, colors), behind: Css = isPlain ? {} : behindCss(props, colors), language: Css = props.language !== undefined && own.language !== undefined && own.language !== this.#page.language ? { lang: own.language } : {};
    const all = { ...this.#page.named(isPlain ? undefined : props.style), ...language, ...(style.rtl && around['direction'] !== 'rtl' && { dir: 'rtl' }), ...styled({ ...look, ...(code && !isPlain && fontOfCode(css)), ...behind }) };
    if (code || Object.keys(all).some((name) => name !== 'class')) result.push(wrapper(code ? 'code' : 'span', all));
    if (isBold && !isBoldAround) result.push(wrapper('strong'));
    if (isItalic && !isItalicAround) result.push(wrapper('em'));
    if (isUnderlined && href === undefined) result.push(wrapper('u', styled(lines)));
    if (isStruck) result.push(wrapper('s', props.strike === 'double' && !isPlain ? { style: 'text-decoration-style:double' } : {}));
    if (props.script === 'super') result.push(wrapper('sup'));
    if (props.script === 'sub') result.push(wrapper('sub'));
    return result;
  }

  // ---- what is not text ----

  #embed(embed: WordEmbed, run: ResolvedRun, paragraph: ResolvedParagraph, options: InlineOptions): XmlNode[] {
    const page = this.#page;
    switch (embed.type) {
      case 'drawing': return page.pictures.inline(embed as InlineDrawing);
      case 'footnote': case 'endnote': return [page.note(embed as Note)];
      case 'math': return FORMULAS[page.formulas](embed as MathEmbed);
      case 'ruby': {
        const { base, text } = embed as Ruby, inner = ({ blocks }: RichText): XmlNode[] => blocks.flatMap((block) => (isParagraph(block) ? this.write(block.content.map(({ props, ...piece }) => ({ ...piece, props: unsized(props) })), paragraph, options) : []));
        return [html('ruby', null, inner(base), html('rp', null, '('), html('rt', null, inner(text)), html('rp', null, ')'))];
      }
      case 'bookmarkStart': { const { name } = embed as BookmarkStart; return page.isLinked(name) ? [html('a', { id: name })] : []; }
      case 'positionedTab': return ['\t'];
      case 'clearingBreak': return [html('br', page.isPlain ? null : { style: `clear:${embed.side === 'all' ? 'both' : String(embed.side)}` })];
      default: return [];
    }
  }
}
// How large the letters above others are is up to the browser.
const unsized = ({ size: _, sizeComplex: _1, ...props }: CharacterProps): CharacterProps => props;

const revisionOf = ({ author, date, utc }: Revision): Readonly<Record<string, string>> => ({ ...(author && { cite: `mailto:${encodeURIComponent(author)}`, title: author }), ...((utc ?? date) && { datetime: (utc ?? date)! }) });

// HTML knows the elements of formulas by their bare names.
const withoutPrefix = (element: XmlElement): XmlElement =>
  ({ ...element, name: element.name.replace(/^math:/, ''), children: element.children.map((child) => (isElement(child) ? withoutPrefix(child) : child)) });

function mathOf({ omml, display }: MathEmbed): XmlNode[] {
  try {
    const math = withoutPrefix(toMathML(parseXml(omml)));
    return [{ ...math, attributes: { ...math.attributes, ...(display && { display: 'block' }) } }];
  } catch {
    return [];
  }
}

// As Pandoc writes them, for scripts such as MathJax.
function latexOf({ omml, display }: MathEmbed): XmlNode[] {
  const latex = toLatex(equationIn({ omml })).trim();
  return latex ? [html('span', { class: `math ${display ? 'display' : 'inline'}` }, display ? `\\[${latex}\\]` : `\\(${latex}\\)`)] : [];
}

const FORMULAS = { mathml: mathOf, latex: latexOf, text: (embed: MathEmbed): XmlNode[] => [toLinear(equationIn(embed))].filter(Boolean) };

// ---- elements around several pieces ----

interface Open { readonly wrapper: Wrapper; readonly children: XmlNode[] }

function nest(pieces: readonly Piece[]): XmlNode[] {
  const result: XmlNode[] = [], open: Open[] = [];
  const close = (to: number): void => {
    while (open.length > to) {
      const { wrapper: { tag, attributes }, children } = open.pop()!;
      (open.at(-1)?.children ?? result).push(html(tag, attributes, children));
    }
  };
  // How many pieces from here on have it.
  const lasts = (from: number, { key }: Wrapper): number => { let to = from; while (pieces[to]?.wrappers.some((other) => other.key === key)) to++; return to; };
  pieces.forEach(({ nodes, wrappers }, i) => {
    const wanted = new Map(wrappers.map((each) => [each.key, each]));
    let kept = 0;
    while (open[kept] && wanted.has(open[kept]!.wrapper.key)) wanted.delete(open[kept++]!.wrapper.key);
    close(kept);
    for (const wrapper of [...wanted.values()].map((each, place) => ({ each, place, to: lasts(i, each) })).sort((a, b) => b.to - a.to || a.place - b.place)) open.push({ wrapper: wrapper.each, children: [] });
    (open.at(-1)?.children ?? result).push(...nodes);
  });
  close(0);
  return result;
}
