// The pictures of a page: from what came with it, or only their address if they are elsewhere.
import type { Media } from '../../core/document/document.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { HtmlPage, Resource } from '../../core/html/page.ts';
import type { Styled } from '../../core/html/style.ts';
import { cssLength } from '../../core/html/values.ts';
import { naturalSize, sniff } from '../../core/image/sniff.ts';
import { writeXml, type XmlElement } from '../../core/package/xml.ts';
import type { Anchor, InlineDrawing } from '../model.ts';
import { lineOf } from './look.ts';

const UNKNOWN = 72, SMALLEST = 0.75, LARGEST = 1584;

export class Pictures {
  readonly media: Record<string, Media> = {};
  readonly #resource: HtmlPage['resource'];
  readonly #base: string | undefined;
  readonly #known = new Map<string, string | undefined>(); // by address
  #count = 0;

  constructor(resource: HtmlPage['resource'], base: string | undefined) {
    [this.#resource, this.#base] = [resource, base];
  }

  // An address as it is from here.
  url(address: string): string {
    if (!this.#base) return address;
    try { return new URL(address, this.#base).href; } catch { return address; }
  }

  #add({ type, data }: Resource): string | undefined {
    const found = sniff(data), kind = found?.type ?? (/^image\//.test(type) ? type : undefined);
    if (!kind) return undefined;
    const known = Object.keys(this.media).find((id) => equal(entryOf(this.media, id)!.data, data));
    if (known) return known;
    const id = `image${Object.keys(this.media).length + 1}`;
    setEntry(this.media, id, { type: kind, data: data as Uint8Array<ArrayBuffer> });
    return id;
  }

  #find(address: string): string | undefined {
    if (!this.#known.has(address)) {
      const found = this.#resource(address) ?? this.#resource(this.url(address));
      this.#known.set(address, found && this.#add(found));
    }
    return this.#known.get(address);
  }

  // `width` is that of the column.
  image(styled: Styled, width: number): InlineDrawing | undefined {
    const { element: { attributes } } = styled, address = attributes.src ?? attributes['data-src'] ?? firstOf(attributes.srcset);
    if (!address) return undefined;
    const media = this.#find(address), isData = /^(?:data|cid|file|blob):/i.test(address);
    if (media === undefined && isData && !attributes.alt) return undefined;
    const info = media === undefined ? undefined : sniff(entryOf(this.media, media)!.data);
    return this.#drawing(styled, { ...(media === undefined ? { url: isData ? undefined : this.url(address) } : { media }) }, info?.width ? naturalSize(info) : undefined, width);
  }

  // A drawing in the page itself.
  svg(styled: Styled, width: number): InlineDrawing | undefined {
    const { element } = styled, [, , wide, high] = (element.attributes.viewbox ?? element.attributes.viewBox ?? '').trim().split(/[\s,]+/).map(Number);
    const own = { width: cssLength(element.attributes.width) ?? (wide || 300) * 0.75, height: cssLength(element.attributes.height) ?? (high || 150) * 0.75 };
    const root: XmlElement = { ...element, attributes: { xmlns: 'http://www.w3.org/2000/svg', ...(JSON.stringify(element.children).includes('xlink:') && { 'xmlns:xlink': 'http://www.w3.org/1999/xlink' }), ...element.attributes } };
    const media = this.#add({ type: 'image/svg+xml', data: new TextEncoder().encode(writeXml(root)) });
    return media === undefined ? undefined : this.#drawing(styled, { media }, own, width);
  }

  #drawing({ element: { attributes }, own, size }: Styled, { media, url }: { readonly media?: string; readonly url?: string | undefined }, natural: { readonly width: number; readonly height: number } | undefined, column: number): InlineDrawing {
    const side = (name: string, whole?: number): number | undefined => cssLength(entryOf(own, name) === 'auto' ? undefined : entryOf(own, name), { em: size, ...(whole && { whole }) });
    let width = side('width', column), height = side('height');
    const shape = natural && natural.width > 0 && natural.height > 0 ? natural.height / natural.width : 1, most = side('max-width', column);
    if (width === undefined) width = height === undefined ? natural?.width ?? UNKNOWN : height / shape;
    height ??= width * shape;
    if (most !== undefined && width > most) [width, height] = [most, height * (most / width)];
    const limit = Math.min(1, LARGEST / Math.max(width, height)), id = String(++this.#count), { alt, title } = attributes;
    const line = lineOf(own, 'top') ?? (Number(attributes.border) > 0 ? { style: 'single', width: Number(attributes.border) * 0.75 } : undefined), anchor = anchorOf(own.float);
    const gaps = ['top', 'right', 'bottom', 'left'].map((name) => Math.max(0, side(`margin-${name}`) ?? 0)), margin = { top: gaps[0]!, right: gaps[1]!, bottom: gaps[2]!, left: gaps[3]! };
    return {
      type: 'drawing',
      drawing: {
        type: 'picture', id, name: `Picture ${id}`, ...(alt && { description: alt }), ...(alt === '' && { decorative: true }), ...(title && { title }),
        frame: { x: 0, y: 0, width: Math.max(SMALLEST, width * limit), height: Math.max(SMALLEST, height * limit) },
        image: { type: 'image', ...(media !== undefined && { media }), ...(url && { url }) },
        ...(line && line.style !== 'none' && { line: { fill: { type: 'solid', color: line.color && !('auto' in line.color) ? line.color : { rgb: '000000' } }, width: line.width } }),
      },
      ...(anchor && { anchor }), ...(anchor && gaps.some(Boolean) && { margin }),
    };
  }
}

const anchorOf = (float: string | undefined): Anchor | undefined => (float !== 'left' && float !== 'right' ? undefined
  : { x: { relativeTo: 'column', align: float }, y: { relativeTo: 'paragraph', offset: 0 }, wrap: 'square', wrapSide: 'both', overlap: false });
const firstOf = (srcset: string | undefined): string | undefined => srcset?.trim().split(/\s+/)[0]?.replace(/,$/, '');

