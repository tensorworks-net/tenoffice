// What was copied, for other programs: as pictures of it, and as a page with its texts, tables and pictures, which can be
// edited where they are pasted.
import { toBase64 } from '../../../core/base64.ts';
import { resolveColor, toHex, type Color } from '../../../core/color.ts';
import type { Drawing, DrawingTableCell, Fill, TableFrame } from '../../../core/drawing/model.ts';
import type { Path } from '../../../core/document/op.ts';
import { entryOf } from '../../../core/entries.ts';
import { cssString, html, writeHtml } from '../../../core/html/write.ts';
import { encodePng } from '../../../core/image/png.ts';
import { safeLink } from '../../../core/links.ts';
import type { XmlElement, XmlNode } from '../../../core/package/xml.ts';
import { sceneBounds } from '../../../core/paint/bounds.ts';
import { paintScene, type Context, type PaintOptions } from '../../../core/paint/canvas.ts';
import type { Page } from '../../../core/paint/scene.ts';
import { toSvg, type SvgOptions } from '../../../core/paint/svg.ts';
import type { CharacterProps, ParagraphProps } from '../../../core/text/properties.ts';
import { isParagraph, type Paragraph, type RichText } from '../../../core/text/text.ts';
import { isEmptyPlaceholder, paintShapes, paintSlide, type SlideEnvironment } from '../../layout/index.ts';
import { resolveDrawing, sheetOf, type Sheet } from '../../resolve/index.ts';
import type { Presentation, Slide } from '../../model.ts';
import type { Clip } from '../clip.ts';
import { sheetAt, TEXT } from '../context.ts';
import { isEdge, isTitle } from '../placeholders.ts';

// ---- pictures ----

// The slides, or the shapes with no more around them than they need.
export function clipPages({ kind, content }: Clip, environment: SlideEnvironment): Page[] {
  return content.slides.map((slide) => (kind === 'slides' ? { width: content.width, height: content.height, scene: paintSlide(content, slide, environment) } : shapesPage(content, slide, slide.shapes, environment)));
}

function shapesPage(presentation: Presentation, slide: Slide, shapes: readonly Drawing[], environment: SlideEnvironment): Page {
  const scene = paintShapes(presentation, slide, shapes.map(({ id }) => id), environment), { x, y, width, height } = sceneBounds(scene);
  const left = Math.floor(x), top = Math.floor(y);
  return scene.length ? { width: Math.max(1, Math.ceil(x + width) - left), height: Math.max(1, Math.ceil(y + height) - top), scene: [{ type: 'group', items: scene, transform: [1, 0, 0, 1, -left, -top] }] } : { width: 1, height: 1, scene };
}

export const clipSvg = (clip: Clip, environment: SlideEnvironment, options: SvgOptions = {}): string[] =>
  clipPages(clip, environment).map((page, i) => toSvg(page, { href: hrefOf(clip.content), fonts: environment.fonts, idPrefix: `p${i}-`, ...options }));

const hrefOf = ({ media }: Presentation) => (id: string): string | undefined => { const found = entryOf(media, id); return found && `data:${found.type};base64,${toBase64(found.data)}`; };

// A page as PNG, transparent where there is nothing. Load the pictures on it before, with `loadImages(content.media, imagesIn(scene))`.
export function pagePng({ width, height, scene }: Page, { scale = 2, createCanvas = (wide, high) => new OffscreenCanvas(wide, high), ...options }: PaintOptions & { readonly scale?: number } = {}): Uint8Array<ArrayBuffer> {
  const canvas = createCanvas(Math.max(1, Math.ceil(width * scale)), Math.max(1, Math.ceil(height * scale))), context = canvas.getContext('2d') as Context;
  context.scale(scale, scale);
  paintScene(context, scene, { createCanvas, ...options });
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return encodePng({ width: canvas.width, height: canvas.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
}

// ---- a page ----

// What cannot be text or a table there is a picture, if there is an `environment` to paint it in.
export function clipHtml(clip: Clip, environment?: SlideEnvironment): string {
  const { content } = clip, parts = content.slides.map((slide, index) => {
    const sheet = sheetOf(content, slide), rank = ({ placeholder }: Drawing): number => (placeholder && isTitle(placeholder) ? 0 : 1);
    const nodes = slide.shapes.map((shape, i) => ({ shape, path: ['slides', index, 'shapes', i] })).sort((a, b) => rank(a.shape) - rank(b.shape)).flatMap(({ shape, path }) => drawingNodes(shape, path, { sheet, slide, environment }));
    return clip.kind === 'slides' ? [html('div', { class: 'slide' }, nodes)] : nodes;
  });
  return page(parts.flat());
}

const page = (nodes: readonly XmlNode[]): string => `<!DOCTYPE html>${writeHtml(html('html', null, html('head', null, html('meta', { charset: 'utf-8' })), html('body', null, nodes)))}`;

// A piece of the text at a path, as `copyText` gives it.
export function textHtml(document: Presentation, path: Path, text: RichText): string {
  const sheet = sheetAt(document, path);
  return page(sheet ? textNodes(text, path, sheet, 'p') : []);
}

interface Place {
  readonly sheet: Sheet;
  readonly slide: Slide;
  readonly environment: SlideEnvironment | undefined;
}

function drawingNodes(drawing: Drawing, path: readonly (string | number)[], place: Place): XmlNode[] {
  const { sheet, slide, environment } = place, { presentation } = sheet;
  if (drawing.hidden || isEmptyPlaceholder(drawing) || (drawing.placeholder && isEdge(drawing.placeholder.type))) return [];
  if (drawing.type === 'shape' && drawing.text && hasText(drawing.text)) {
    const tag = drawing.placeholder && isTitle(drawing.placeholder) ? 'h1' : 'p';
    return textNodes(drawing.text, [...path, 'text'], sheet, tag);
  }
  if (drawing.type === 'table') return [tableNode(drawing, path, sheet)];
  if (drawing.type === 'group' && drawing.children.some(saysSomething)) return drawing.children.flatMap((child, i) => drawingNodes(child, [...path, 'children', i], place));
  const frame = resolveDrawing(drawing, sheet).frame, size = frame && { width: Math.round(frame.width / 0.75), height: Math.round(frame.height / 0.75) }, alt = drawing.description ?? '';
  const medium = drawing.type === 'picture' && !drawing.image.crop && drawing.image.media !== undefined ? entryOf(presentation.media, drawing.image.media) : undefined;
  if (medium && /^image\/(?:png|jpeg|gif|webp|svg\+xml)$/.test(medium.type)) return [html('p', null, html('img', { src: hrefOf(presentation)(drawing.type === 'picture' ? drawing.image.media! : ''), alt, ...size }))];
  if (!environment || path.length > 4) return [];
  const page = shapesPage(presentation, slide, [drawing], environment), svg = toSvg(page, { href: hrefOf(presentation), fonts: environment.fonts });
  return page.scene.length ? [html('p', null, html('img', { src: `data:image/svg+xml;base64,${toBase64(new TextEncoder().encode(svg))}`, alt, width: Math.round(page.width / 0.75), height: Math.round(page.height / 0.75) }))] : [];
}

const hasText = ({ blocks }: RichText): boolean => blocks.some((block) => isParagraph(block) && block.content.length > 0);
const saysSomething = (drawing: Drawing): boolean => drawing.type === 'table' || (drawing.type === 'shape' && drawing.text !== undefined && hasText(drawing.text)) || (drawing.type === 'group' && drawing.children.some(saysSomething));

const css = (color: Color, { theme, colorMap }: Sheet): string => { const rgba = resolveColor(color, { theme: theme.colors, map: colorMap }); return rgba[3] < 1 ? `rgba(${rgba.map((value, i) => (i < 3 ? Math.round(value) : Math.round(value * 1000) / 1000)).join(',')})` : `#${toHex(rgba)}`; };
const solid = (fill: Fill | undefined, sheet: Sheet): string[] => (fill?.type === 'solid' ? [`background-color:${css(fill.color, sheet)}`] : []);

// ---- texts ----

interface Line {
  readonly paragraph: Paragraph;
  readonly look: ParagraphProps;
  readonly node: (tag: string) => XmlElement;
}

function textNodes(text: RichText, path: readonly (string | number)[], sheet: Sheet, tag: string): XmlNode[] {
  const { presentation } = sheet, lines = text.blocks.filter(isParagraph).map((paragraph): Line => {
    const look = TEXT.paragraph(presentation, path, paragraph), style = [`margin:0`, ...(look.align && /^(?:center|right|justify)$/.test(look.align) ? [`text-align:${look.align}`] : [])].join(';');
    const spans = paragraph.content.map(({ text = '', embed, props }): XmlNode => spanOf(embed ? String((embed as { text?: unknown }).text ?? '') : text, TEXT.character(presentation, path, paragraph, props), sheet));
    return { paragraph, look, node: (name) => html(name, { style, ...(look.rtl && { dir: 'rtl' }) }, spans.length ? spans : [html('br')]) };
  });
  const nodes: XmlNode[] = [];
  for (let i = 0; i < lines.length;) {
    if (!isListed(lines[i]!)) { nodes.push(lines[i++]!.node(tag)); continue; }
    let end = i;
    while (end < lines.length && isListed(lines[end]!)) end++;
    nodes.push(...listNodes(lines.slice(i, end), 0));
    i = end;
  }
  return nodes;
}

const isListed = ({ look, paragraph }: Line): boolean => paragraph.content.length > 0 && look.bullet?.type !== undefined && look.bullet.type !== 'none';
const levelOf = ({ paragraph }: Line): number => paragraph.props.level ?? 0;
const TYPES: readonly (readonly [RegExp, string])[] = [[/^alphaLc/, 'lower-alpha'], [/^alphaUc/, 'upper-alpha'], [/^romanLc/, 'lower-roman'], [/^romanUc/, 'upper-roman']];

// Lists of lists: what is deeper stands in the item before it.
function listNodes(lines: readonly Line[], level: number): XmlElement[] {
  const nodes: XmlElement[] = [];
  let items: XmlElement[] = [], tag = '', type = '', start = 1;
  const close = (): void => { if (items.length) nodes.push(html(tag, { ...(type && { style: `list-style-type:${type}` }), ...(start > 1 && { start }) }, items)); items = []; };
  for (let i = 0; i < lines.length;) {
    let end = i + 1;
    const line = lines[i]!, isDeeper = levelOf(line) > level;
    while (end < lines.length && levelOf(lines[end]!) > level) end++;
    if (isDeeper) { const inner = listNodes(lines.slice(i, end), level + 1); if (items.length) items.push(html('li', { style: 'list-style-type:none' }, inner)); else nodes.push(...inner); i = end; continue; }
    const bullet = line.look.bullet!, isNumber = bullet.type === 'number', now = isNumber ? 'ol' : 'ul', kind = isNumber ? TYPES.find(([scheme]) => scheme.test(bullet.scheme ?? ''))?.[1] ?? '' : '';
    if (now !== tag || kind !== type) { close(); tag = now; type = kind; start = bullet.start ?? 1; }
    const item = line.node('li');
    items.push(end > i + 1 ? { ...item, children: [...item.children, ...listNodes(lines.slice(i + 1, end), level + 1)] } : item);
    i = end;
  }
  close();
  return nodes;
}

function spanOf(text: string, look: CharacterProps, sheet: Sheet): XmlNode {
  const { theme } = sheet, latin = look.font?.latin, family = latin?.startsWith('+mj') ? theme.major.latin : latin?.startsWith('+mn') ? theme.minor.latin : latin;
  const lines = [...(look.underline && look.underline !== 'none' ? ['underline'] : []), ...(look.strike && look.strike !== 'none' ? ['line-through'] : [])];
  const style = [
    ...(family ? [`font-family:${cssString(family)}`] : []), ...(look.size ? [`font-size:${look.size}pt`] : []), ...(look.bold ? ['font-weight:bold'] : []), ...(look.italic ? ['font-style:italic'] : []),
    ...(look.color ? [`color:${css(look.color, sheet)}`] : []), ...(look.highlight ? [`background-color:${css(look.highlight, sheet)}`] : []), ...(lines.length ? [`text-decoration:${lines.join(' ')}`] : []),
    ...(look.script === 'super' || look.script === 'sub' ? [`vertical-align:${look.script}`] : []),
  ].join(';');
  const pieces = text.split('\v').flatMap((piece, i): XmlNode[] => [...(i ? [html('br')] : []), ...(piece ? [piece] : [])]), span = html('span', style ? { style } : null, pieces), url = look.link?.url;
  return url && safeLink(url) ? html('a', { href: url }, span) : span;
}

// ---- tables ----

function tableNode({ table }: TableFrame, path: readonly (string | number)[], sheet: Sheet): XmlElement {
  const rows = table.rows.map((row, r) => html('tr', null, row.cells.flatMap((cell, c) => (cell.merged ? [] : [cellNode(cell, table.columns[c]?.width, [...path, 'table', 'rows', r, 'cells', c, 'text'], sheet)]))));
  return html('table', { style: 'border-collapse:collapse', border: 1 }, html('tbody', null, rows));
}

const cellNode = (cell: DrawingTableCell, width: number | undefined, path: readonly (string | number)[], sheet: Sheet): XmlElement => html('td', {
  ...(cell.columnSpan && { colspan: cell.columnSpan }), ...(cell.rowSpan && { rowspan: cell.rowSpan }),
  style: [...(width && !cell.columnSpan ? [`width:${Math.round(width * 10) / 10}pt`] : []), ...solid(cell.fill, sheet), 'padding:3.6pt 7.2pt', `vertical-align:${{ top: 'top', center: 'middle', bottom: 'bottom' }[cell.body?.anchor as 'top'] ?? 'top'}`].join(';'),
}, hasText(cell.text) ? textNodes(cell.text, path, sheet, 'p') : []);

