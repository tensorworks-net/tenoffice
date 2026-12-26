// What was copied, for other programs: as pictures of it, and as a page with its texts, tables and pictures, which can be
// edited where they are pasted.
import { toBase64 } from '../../../core/base64.ts';
import type { ColorContext } from '../../../core/color.ts';
import { cssColor, textNodes as nodesOf } from '../../../core/drawing/edit/text-html.ts';
import type { Drawing, DrawingTableCell, Fill, TableFrame } from '../../../core/drawing/model.ts';
import type { Path } from '../../../core/document/op.ts';
import { entryOf } from '../../../core/entries.ts';
import { html, writeHtml } from '../../../core/html/write.ts';
import { encodePng } from '../../../core/image/png.ts';
import type { XmlElement, XmlNode } from '../../../core/package/xml.ts';
import { sceneBounds } from '../../../core/paint/bounds.ts';
import { paintScene, type Context, type PaintOptions } from '../../../core/paint/canvas.ts';
import type { Page } from '../../../core/paint/scene.ts';
import { toSvg, type SvgOptions } from '../../../core/paint/svg.ts';
import { isParagraph, type RichText } from '../../../core/text/text.ts';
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

function drawingNodes(drawing: Drawing, path: Path, place: Place): XmlNode[] {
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

const colorsOf = ({ theme, colorMap }: Sheet): ColorContext => ({ theme: theme.colors, map: colorMap });
const solid = (fill: Fill | undefined, sheet: Sheet): string[] => (fill?.type === 'solid' ? [`background-color:${cssColor(fill.color, colorsOf(sheet))}`] : []);

// ---- texts ----

const textNodes = (text: RichText, path: Path, sheet: Sheet, tag: string): XmlNode[] => nodesOf(text, {
  paragraph: (paragraph) => TEXT.paragraph(sheet.presentation, path, paragraph), character: (paragraph, props) => TEXT.character(sheet.presentation, path, paragraph, props),
  theme: sheet.theme, colors: colorsOf(sheet),
}, tag);

// ---- tables ----

function tableNode({ table }: TableFrame, path: Path, sheet: Sheet): XmlElement {
  const rows = table.rows.map((row, r) => html('tr', null, row.cells.flatMap((cell, c) => (cell.merged ? [] : [cellNode(cell, table.columns[c]?.width, [...path, 'table', 'rows', r, 'cells', c, 'text'], sheet)]))));
  return html('table', { style: 'border-collapse:collapse', border: 1 }, html('tbody', null, rows));
}

const cellNode = (cell: DrawingTableCell, width: number | undefined, path: Path, sheet: Sheet): XmlElement => html('td', {
  ...(cell.columnSpan && { colspan: cell.columnSpan }), ...(cell.rowSpan && { rowspan: cell.rowSpan }),
  style: [...(width && !cell.columnSpan ? [`width:${Math.round(width * 10) / 10}pt`] : []), ...solid(cell.fill, sheet), 'padding:3.6pt 7.2pt', `vertical-align:${{ top: 'top', center: 'middle', bottom: 'bottom' }[cell.body?.anchor as 'top'] ?? 'top'}`].join(';'),
}, hasText(cell.text) ? textNodes(cell.text, path, sheet, 'p') : []);

