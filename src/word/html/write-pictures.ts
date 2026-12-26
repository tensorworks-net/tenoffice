// Pictures as HTML has them: `img` with the data in the address, so that a page is one file. What browsers cannot show has
// to be turned into something else first, which takes fonts and time: `prepare`.
import { toBase64 } from '../../core/base64.ts';
import type { Media } from '../../core/document/document.ts';
import type { Drawing, ImageFill } from '../../core/drawing/model.ts';
import { withEditedCharts } from '../../core/drawing/object-charts.ts';
import { entryOf } from '../../core/entries.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { html } from '../../core/html/write.ts';
import type { XmlNode } from '../../core/package/xml.ts';
import type { DecodeImage } from '../../core/paint/images.ts';
import type { RichText } from '../../core/text/text.ts';
import type { InlineDrawing, WordDocument } from '../model.ts';
import { styleSheet } from '../resolve/index.ts';
import { drawingsIn, embedsIn } from '../walk.ts';
import { points, written, type Css } from './write-look.ts';
import type { WriteHtmlOptions } from './write.ts';

const SHOWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml', 'image/webp', 'image/avif', 'image/bmp']);
const PIXEL = 0.75;

const dataUrl = ({ type, data }: Media): string => `data:${type};base64,${toBase64(data)}`;
const svgUrl = (svg: string): string => dataUrl({ type: 'image/svg+xml', data: new TextEncoder().encode(svg) });
// An embedded chart that was edited looks different from its picture.
const imageOf = (drawing: Drawing): ImageFill | undefined =>
  (drawing.type === 'picture' || drawing.type === 'ink' || (drawing.type === 'object' && withEditedCharts(drawing) === drawing) ? drawing.image : undefined);

export class PictureWriter {
  readonly #document: WordDocument;
  readonly #isPlain: boolean;
  readonly #urls = new Map<string, string | undefined>();      // of media
  readonly #painted = new Map<Drawing, string | undefined>();  // drawings that are no pictures
  readonly #text: (text: RichText) => XmlNode[];
  readonly #address: ((id: string, media: Media) => string) | undefined;
  readonly #isLinked: boolean;
  isInPage = false;                        // some of them, with their data
  missing = 0;                             // pictures for which there was only their description
  linked = 0;                              // and that are elsewhere

  constructor(document: WordDocument, isPlain: boolean, text: (text: RichText) => XmlNode[], { picture, linked = false }: Pick<WriteHtmlOptions, 'picture' | 'linked'> = {}) {
    [this.#document, this.#isPlain, this.#text, this.#address, this.#isLinked] = [document, isPlain, text, picture, linked];
  }

  // Converts what has to be, and paints shapes and charts.
  async prepare(texts: readonly RichText[], fonts: Fonts): Promise<void> {
    const { theme, media } = this.#document, drawings = new Set(texts.flatMap((text) => [...embedsIn(text)]).flatMap(({ embed }) => (embed.type === 'drawing' ? [(embed as InlineDrawing).drawing] : [])));
    if (!drawings.size) return;
    const [{ imagesIn, loadImages }, { toSvg }] = await Promise.all([import('../../core/paint/images.ts'), import('../../core/paint/svg.ts')]), loading = { fonts, decode: undecoded };
    const strange = new Set([...drawings].flatMap((drawing) => [...drawingsIn(drawing)]).flatMap((drawing) => { const id = imageOf(drawing)?.media; return id !== undefined && entryOf(media, id) && !SHOWN.has(entryOf(media, id)!.type) && !this.#urls.has(id) ? [id] : []; }));
    const images = await loadImages(media, strange, loading);
    for (const id of strange) {
      const image = images.get(id);
      this.#urls.set(id, !image ? undefined : image.scene ? svgUrl(toSvg({ width: image.width, height: image.height, scene: image.scene }, { fonts, images })) : SHOWN.has(image.media.type) ? dataUrl(image.media) : undefined);
    }
    const others = [...drawings].filter((drawing) => !this.#isPicture(drawing));
    if (!others.length) return;
    const [{ paintDrawing }, { loadPainters, paintingWith }, { sniff, naturalSize }] = await Promise.all([
      import('../../core/drawing/paint/drawing.ts'), import('../../core/drawing/paint/load.ts'), import('../../core/image/sniff.ts'),
    ]);
    const environment = {
      fonts, theme, colors: styleSheet(this.#document).colors, ...paintingWith(await loadPainters(this.#document), media, { transparentCharts: true }),
      images: (id: string) => { const info = entryOf(media, id) && sniff(entryOf(media, id)!.data); return info?.width ? naturalSize(info) : undefined; },
    };
    for (const drawing of others) {
      const { frame } = drawing;
      if (!frame || !(frame.width > 0 && frame.height > 0)) continue;
      const { width, height } = frame, scene = paintDrawing(drawing, environment, { ...frame, x: 0, y: 0 });
      this.#painted.set(drawing, scene.length ? svgUrl(toSvg({ width, height, scene }, { fonts, images: await loadImages(media, imagesIn(scene), loading) })) : undefined);
    }
  }

  // Uncropped, in a form that browsers show.
  #isPicture(drawing: Drawing): boolean {
    const image = imageOf(drawing);
    return image !== undefined && !Object.values(image.crop ?? {}).some(Boolean) && this.#urlOf(image) !== undefined;
  }
  #urlOf({ media, url }: ImageFill): string | undefined {
    if (media === undefined) return url;
    if (!this.#urls.has(media)) { const source = entryOf(this.#document.media, media); this.#urls.set(media, source && (this.#address ? this.#address(media, source) : SHOWN.has(source.type) ? dataUrl(source) : undefined)); }
    return this.#urls.get(media) ?? url;
  }

  inline({ drawing, anchor, margin, rule }: InlineDrawing): XmlNode[] {
    if (rule || drawing.hidden) return [];
    const { frame, description, title, decorative } = drawing, image = imageOf(drawing), url = this.#painted.get(drawing) ?? (image && this.#urlOf(image)), width = frame?.width ?? 0, height = frame?.height ?? 0;
    const texts = [...drawingsIn(drawing)].flatMap((each) => (each.type === 'shape' && each.text ? this.#text(each.text) : []));
    // Text is worth more than a picture of it. A box in a line of text can only be a span.
    if (texts.length && !(url && description)) return [html('span', this.#isPlain ? null : { style: written({ display: 'inline-block', ...(width > 0 && { width: points(width) }), ...floating(anchor, margin), 'vertical-align': 'top' }) }, texts.map(inLine)), ...(this.#isPlain ? [html('br')] : [])];
    if (url === undefined && image?.media !== undefined) this.missing++;
    if (url === undefined && !description) return [];
    const css: Css = this.#isPlain ? {} : { ...(drawing.frame?.rotation && image && !this.#painted.has(drawing) && { transform: `rotate(${Math.round(drawing.frame.rotation)}deg)` }), ...floating(anchor, margin) };
    // Whoever is asked for a picture knows who is reading what, and when. Our reader and many scripts know `data-src`.
    const isElsewhere = url !== undefined && !this.#isLinked && !this.#painted.has(drawing) && url === image?.url;
    if (isElsewhere) this.linked++;
    this.isInPage ||= url?.startsWith('data:') ?? false;
    return [html('img', {
      ...(url !== undefined && { [isElsewhere ? 'data-src' : 'src']: url }), alt: decorative ? '' : description ?? title ?? '', ...(title && title !== description && { title }),
      ...(width > 0 && height > 0 && { width: String(Math.max(1, Math.round(width / PIXEL))), height: String(Math.max(1, Math.round(height / PIXEL))) }), ...(Object.keys(css).length && { style: written(css) }),
    })];
  }
}

// Whoever shows the page decodes its pictures.
const undecoded: DecodeImage = async () => ({ width: 1, height: 1 }) as Awaited<ReturnType<DecodeImage>>;

function floating(anchor: InlineDrawing['anchor'], margin: InlineDrawing['margin']): Css {
  if (!anchor || !/^(?:square|tight|through)$/.test(anchor.wrap)) return {};
  const side = anchor.x.align === 'right' || anchor.x.align === 'outside' ? 'right' : 'left';
  return { float: side, ...(margin && { margin: [margin.top, margin.right, margin.bottom, margin.left].map(points).join(' ') }) };
}

// What is a block of its own becomes one that may stand in a paragraph.
const DISPLAY: Readonly<Record<string, string>> = { p: 'block', div: 'block', h1: 'block', h2: 'block', h3: 'block', h4: 'block', h5: 'block', h6: 'block' };
function inLine(node: XmlNode): XmlNode {
  if (typeof node === 'string' || !('name' in node) || !entryOf(DISPLAY, node.name)) return node;
  const { style, ...attributes } = node.attributes, level = /^h(\d)$/.exec(node.name)?.[1];
  return html('span', { ...attributes, ...(level && { role: 'heading', 'aria-level': level }), style: `display:block${style ? `;${style}` : ''}` }, node.children);
}
