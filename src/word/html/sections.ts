// Pages: `@page` says how large they are. Word names one for every section, and puts what CSS has no words for into it.
import { entryOf, setEntry } from '../../core/entries.ts';
import type { Resource } from '../../core/html/page.ts';
import { parseHtml } from '../../core/html/parse.ts';
import type { AtRule } from '../../core/html/css.ts';
import type { Style } from '../../core/html/style.ts';
import { cssLength, expand, unquote } from '../../core/html/values.ts';
import { decodeFile } from '../../core/package/encoding.ts';
import { elements, type XmlElement } from '../../core/package/xml.ts';
import { LETTER } from '../create.ts';
import type { PageVariants, SectionProps } from '../model.ts';
import type { Mutable } from './look.ts';

const PAPERS: Readonly<Record<string, readonly [number, number]>> = {
  letter: [612, 792], legal: [612, 1008], ledger: [792, 1224], a3: [841.9, 1190.55], a4: [595.3, 841.9], a5: [419.55, 595.3], b4: [708.65, 1000.65], b5: [498.9, 708.65],
};

export class Sections {
  readonly #pages = new Map<string, SectionProps>();
  readonly #said = new Map<string, Style>();         // the same in the page's own words
  readonly #headers = new Map<string, XmlElement>(); // Word: by the id that `mso-header` has
  readonly #resource: (url: string) => Resource | undefined;
  readonly #files = new Map<string, XmlElement | undefined>();

  constructor(rules: readonly AtRule[], root: XmlElement, resource: (url: string) => Resource | undefined) {
    this.#resource = resource;
    this.#collect(root);
    for (const { name, prelude, declarations } of rules) {
      if (name !== 'page' || prelude.includes(':')) continue;
      const own: Record<string, string> = {}, key = prelude.trim().toLowerCase();
      for (const { name, value } of declarations) for (const [part, said] of expand(name, value)) setEntry(own, part, said);
      this.#pages.set(key, sectionOf(own, this.#pages.get(key) ?? LETTER, key !== ''));
      this.#said.set(key, { ...this.#said.get(key), ...own });
    }
  }
  has(name: string | undefined): name is string { return name !== undefined && this.#pages.has(name.toLowerCase()); }

  // How wide the text is that the page begins with.
  get width(): number { return widthOf(this.#pages.get('') ?? this.#pages.values().next().value ?? LETTER); }

  // `text` makes a header from its element and says its id.
  section(name: string, text: (element: XmlElement, width: number) => string): SectionProps {
    const key = name.toLowerCase(), section = this.#pages.get(key) ?? LETTER, own = this.#said.get(key) ?? {};
    const variants = (kind: 'header' | 'footer'): PageVariants | undefined => {
      const found: Mutable<PageVariants> = {};
      for (const [variant, property] of [['default', `mso-${kind}`], ['first', `mso-first-${kind}`], ['even', `mso-even-${kind}`]] as const) {
        const element = this.#find(own[property]);
        if (element) found[variant] = text(element, widthOf(section));
      }
      return Object.keys(found).length ? found : undefined;
    };
    const headers = variants('header'), footers = variants('footer');
    return { ...section, ...(headers && { headers }), ...(footers && { footers }) };
  }

  // 'url("files/header.htm") h1', or only the id if it is on the page itself.
  #find(said: string | undefined): XmlElement | undefined {
    const [, url, name] = /^\s*(?:url\(([^)]*)\)\s*)?(?:([\w-]+)\s*)?$/i.exec(said ?? '') ?? [];
    if (!name) return undefined;
    if (url === undefined) return this.#headers.get(name);
    if (!this.#files.has(url)) {
      const file = this.#resource(unquote(url.trim())), root = file && parseHtml(decodeFile(file.data).text);
      this.#files.set(url, root);
      if (root) this.#collect(root);
    }
    return this.#headers.get(name);
  }
  #collect(root: XmlElement): void {
    for (const element of elements(root)) {
      const { id, style } = element.attributes;
      if (id && /mso-element:\s*(?:header|footer)\b/i.test(style ?? '')) this.#headers.set(id, element);
      this.#collect(element);
    }
  }
}

const widthOf = ({ width, marginLeft, marginRight }: SectionProps): number => width - marginLeft - marginRight;

function sectionOf(own: Style, base: SectionProps, isWords: boolean): SectionProps {
  const words = (own.size ?? '').toLowerCase().split(/\s+/), lengths = words.map((word) => cssLength(word)).filter((each) => each !== undefined), paper = words.map((word) => entryOf(PAPERS, word)).find(Boolean);
  let [width = base.width, height = width] = lengths.length ? lengths : paper ?? [base.width, base.height];
  if (words.includes('landscape') && width < height) [width, height] = [height, width];
  if (width < 36 || height < 36 || width > 1584 || height > 1584) [width, height] = [base.width, base.height];
  const margin = (side: string): number | undefined => cssLength(own[`margin-${side}`]), landscape = own['mso-page-orientation'] === 'landscape' || width > height;
  const [, count, gap] = /^\s*(\d+)(?:\s+\S+?)?(?:\s+([\d.]+[a-z]+))?/.exec(own['mso-columns'] ?? own['column-count'] ?? '') ?? [], columns = Math.min(45, Number(count ?? 1));
  const sides = { marginTop: margin('top') ?? base.marginTop, marginBottom: margin('bottom') ?? base.marginBottom, marginLeft: margin('left') ?? base.marginLeft, marginRight: margin('right') ?? base.marginRight };
  const numbers = (own['mso-page-numbers'] ?? '').split(/\s+/), format = numbers.map((word) => entryOf(PAGE_NUMBERS, word)).find(Boolean), start = Number.parseInt(numbers.find((word) => /^\d+$/.test(word)) ?? '', 10), direction = own['layout-flow'] === 'vertical-ideographic' ? 'down' : undefined;
  return {
    ...base, width, height, ...(landscape && { landscape }), ...(sides.marginLeft + sides.marginRight < width - 36 ? sides : {}),
    ...(isWords && { headerDistance: cssLength(own['mso-header-margin']) ?? base.headerDistance, footerDistance: cssLength(own['mso-footer-margin']) ?? base.footerDistance }),
    ...(columns > 1 && { columns: { count: columns, gap: cssLength(gap ?? own['column-gap']) ?? 36, ...(own['mso-column-separator'] !== undefined && { separator: true }) } }),
    ...(own['mso-title-page'] === 'yes' && { firstPageDiffers: true }), ...((format || !Number.isNaN(start)) && { pageNumbers: { ...(!Number.isNaN(start) && { start }), ...(format && { format }) } }), ...(direction && { direction }),
  };
}
const PAGE_NUMBERS: Readonly<Record<string, string>> = { 'roman-lower': 'lowerRoman', 'roman-upper': 'upperRoman', 'alpha-lower': 'lowerLetter', 'alpha-upper': 'upperLetter' };
